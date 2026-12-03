import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";

test("encrypted data export and confirmed import preserve data after a wrong password", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/");
  await page.getByLabel("访问密码").fill("browser-regression-password");
  await page.getByRole("button", { name: "进入工作空间" }).click();
  await expect(page.getByRole("heading", { name: "提醒概览" })).toBeVisible();

  const initialTask = await page.request.post("/api/tasks", {
    data: {
      name: "加密备份中的提醒",
      startsAt: "2035-04-01T09:00:00+00:00",
      preset: "once",
      cron: "0 9 * * *",
      repeatCount: 1,
      endDate: null,
      timeZone: "UTC",
    },
  });
  expect(initialTask.status()).toBe(201);

  await page.goto("/settings");
  await page.getByRole("tab", { name: "备份与审计" }).click();

  await page.getByRole("button", { name: "导出数据" }).click();
  const exportDialog = page.getByRole("dialog", { name: "导出加密数据" });
  await expect(exportDialog).toBeVisible();

  await exportDialog.getByLabel("加密密码").fill("short");
  await expect(exportDialog.getByText(/至少需要 12 个字符/)).toBeVisible();

  await exportDialog.getByLabel("加密密码").fill("secure-export-password-2035");
  const downloadPromise = page.waitForEvent("download");
  await exportDialog.getByRole("button", { name: "导出加密文件" }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(
    /^rubidium-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z\.rubidium$/,
  );
  const encryptedFile = readFileSync((await download.path())!);
  const envelope = JSON.parse(encryptedFile.toString("utf8")) as {
    format: string;
    version: number;
    schemaVersion: number;
  };
  expect(envelope.format).toBe("rubidium-encrypted-export");
  expect(envelope.version).toBe(2);
  expect(envelope.schemaVersion).toBe(6);
  expect(encryptedFile.toString("utf8")).not.toContain("加密备份中的提醒");
  await expect(exportDialog).toBeHidden();

  const temporaryTask = await page.request.post("/api/tasks", {
    data: {
      name: "密码错误后保留",
      startsAt: "2035-05-01T09:00:00+00:00",
      preset: "once",
      cron: "0 9 * * *",
      repeatCount: 1,
      endDate: null,
      timeZone: "UTC",
    },
  });
  expect(temporaryTask.status()).toBe(201);

  await page.getByRole("button", { name: "导入数据" }).click();
  const importDialog = page.getByRole("dialog", { name: "导入加密数据" });
  await expect(importDialog).toBeVisible();
  await importDialog
    .locator('input[type="file"]')
    .setInputFiles({
      name: download.suggestedFilename(),
      mimeType: "application/vnd.rubidium.encrypted+json",
      buffer: encryptedFile,
    });
  await expect(importDialog.getByText(download.suggestedFilename(), { exact: true })).toBeVisible();

  await importDialog.getByLabel("解密密码").fill("incorrect-export-password-2035");
  await importDialog.getByRole("button", { name: "继续导入" }).click();
  const confirmDialog = page.getByRole("alertdialog", { name: "确认替换数据" });
  await expect(confirmDialog).toBeVisible();
  await confirmDialog.getByRole("button", { name: "导入并替换数据" }).click();
  await expect(importDialog.getByText(/密码错误或导出文件损坏/)).toBeVisible();

  let tasks = await (await page.request.get("/api/tasks")).json();
  expect(tasks.tasks.map((task: { name: string }) => task.name)).toContain("密码错误后保留");

  await importDialog.getByLabel("解密密码").fill("secure-export-password-2035");
  await importDialog.getByRole("button", { name: "继续导入" }).click();
  await confirmDialog.getByRole("button", { name: "导入并替换数据" }).click();
  await expect(page).toHaveURL(/\/$/);

  tasks = await (await page.request.get("/api/tasks")).json();
  expect(tasks.tasks.map((task: { name: string }) => task.name)).toContain("加密备份中的提醒");
  expect(tasks.tasks.map((task: { name: string }) => task.name)).not.toContain("密码错误后保留");
});
