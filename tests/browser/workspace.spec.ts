import { expect, test, type Page } from "@playwright/test";
import { localDateValue } from "../../lib/ui";

async function login(page: Page) {
  await page.goto("/");
  await page.getByLabel("访问密码").fill("browser-regression-password");
  await page.getByRole("button", { name: "进入工作空间" }).click();
  await expect(page.getByRole("heading", { name: "提醒概览" })).toBeVisible();
  const listing = await (await page.request.get("/api/tasks")).json();
  for (const task of listing.tasks) {
    if (task.status !== "archived") {
      await page.request.delete(`/api/tasks/${task.id}`, {
        headers: { "if-match": String(task.revision) },
      });
    }
    const current = (
      await (await page.request.get("/api/tasks?status=archived&page=1&pageSize=50")).json()
    ).tasks.find((item: { id: string }) => item.id === task.id);
    if (current) {
      await page.request.delete(`/api/tasks/${task.id}?permanent=1`, {
        headers: { "if-match": String(current.revision) },
      });
    }
  }
}

test("production HTML uses a fresh nonce for its inline scripts", async ({ page }) => {
  const readNonce = async () => {
    const response = await page.goto("/");
    expect(response?.status()).toBe(200);
    const policy = await response?.headerValue("content-security-policy");
    const scripts =
      policy?.split("; ").find((directive) => directive.startsWith("script-src ")) ?? "";
    const nonce = scripts.match(/'nonce-([^']+)'/)?.[1];
    expect(nonce).toBeTruthy();
    expect(scripts).not.toContain("'unsafe-inline'");
    expect(scripts).not.toContain("'unsafe-eval'");
    const inlineNonces = await page
      .locator("script:not([src])")
      .evaluateAll((elements) => elements.map((element) => (element as HTMLScriptElement).nonce));
    expect(inlineNonces.length).toBeGreaterThan(0);
    expect([...new Set(inlineNonces)]).toEqual([nonce]);
    return nonce;
  };
  const first = await readNonce();
  expect(await readNonce()).not.toBe(first);

  await login(page);
  await page.getByRole("treegrid", { name: "主导航" }).getByRole("row", { name: "所有提醒", exact: true }).click();
  await expect(page.getByRole("heading", { name: /所有提醒/ })).toBeVisible();
});

test("long reminder URLs wrap inside the mobile details drawer", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page);
  const name = `Long URL ${test.info().project.name}`;
  const description = `Reference: https://example.test/${"segment-".repeat(180)}`;
  const created = await page.request.post("/api/tasks", {
    data: {
      name,
      description,
      startsAt: "2035-04-01T09:00:00+08:00",
      preset: "once",
      cron: "0 9 * * *",
      repeatCount: 1,
      endDate: null,
    },
  });
  expect(created.status()).toBe(201);

  await page.goto("/tasks");
  await page.getByRole("button", { name, exact: true }).click();
  const details = page.getByRole("dialog", { name, exact: true });
  await expect(details).toBeVisible();
  const descriptionBlock = details.getByText(description, { exact: true });
  await expect(descriptionBlock).toBeVisible();
  expect(await descriptionBlock.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
  expect(await details.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
});

test("mobile overview prioritizes next reminder and unsaved settings protect navigation", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page);

  const date = localDateValue(new Date(Date.now() + 2 * 86_400_000));
  expect(
    (
      await page.request.post("/api/tasks", {
        data: {
          name: "喝杯水，休息一下",
          description: "起身活动，让眼睛离开屏幕。",
          startsAt: `${date}T09:00:00+08:00`,
          preset: "daily",
          cron: "0 9 * * *",
          repeatCount: 2,
          endDate: null,
        },
      })
    ).status(),
  ).toBe(201);

  await page.goto("/");
  await expect(page.getByText("下一条提醒", { exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "喝杯水，休息一下", exact: true })).toBeVisible();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
  ).toBe(true);

  await page.goto("/settings");
  await page.getByRole("tab", { name: "偏好与维护" }).click();
  const titleInput = page.getByLabel("默认通知标题");
  await titleInput.fill("临时未保存标题");
  await page.getByRole("button", { name: "打开导航" }).click();
  await page
    .locator(".sidebar__mobile-dialog")
    .getByRole("row", { name: "所有提醒", exact: true })
    .click();

  const guardDialog = page.getByRole("alertdialog", { name: "放弃尚未保存的修改？" });
  await expect(guardDialog).toBeVisible();
  await guardDialog.getByRole("button", { name: "继续编辑" }).click();
  await expect(page).toHaveURL(/\/settings/);
  await expect(titleInput).toHaveValue("临时未保存标题");
});

test("archived reminders can be selected and permanently deleted in bulk", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await login(page);

  for (const name of ["待清理归档一", "待清理归档二"]) {
    const created = await (
      await page.request.post("/api/tasks", {
        data: {
          name,
          startsAt: "2035-04-01T09:00:00+08:00",
          preset: "once",
          cron: "0 9 * * *",
          repeatCount: 1,
          endDate: null,
        },
      })
    ).json();
    await page.request.delete(`/api/tasks/${created.task.id}`, {
      headers: { "if-match": String(created.task.revision) },
    });
  }

  await page.goto("/tasks?status=archived");
  await expect(page.getByRole("button", { name: "待清理归档一", exact: true })).toBeVisible();
  await page.getByRole("grid", { name: "提醒列表" }).locator("label").first().click();
  await expect(page.getByRole("button", { name: "删除所选项", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "删除所选项", exact: true }).click();
  const confirm = page.getByRole("alertdialog");
  await expect(confirm).toBeVisible();
  await confirm.getByRole("button", { name: "永久删除", exact: true }).click();
  await expect(page.getByRole("heading", { name: "没有匹配的提醒" })).toBeVisible();
});

test("bulk task status reports stale rows and preserves failed selections", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await login(page);

  const names = ["Bulk stale row succeeds", "Bulk current row conflicts"];
  const created = [];
  for (const name of names) {
    const response = await page.request.post("/api/tasks", {
      data: {
        name,
        startsAt: "2035-04-01T09:00:00+08:00",
        preset: "once",
        cron: "0 9 * * *",
        repeatCount: 1,
        endDate: null,
      },
    });
    expect(response.status()).toBe(201);
    created.push((await response.json()).task);
  }

  await page.goto("/tasks");
  const grid = page.getByRole("grid", { name: "提醒列表" });
  for (const name of names) {
    const row = grid.getByRole("row").filter({ hasText: name });
    await expect(row).toBeVisible();
    await row.locator("label").first().click();
  }

  const staleTask = created[1];
  const concurrentUpdate = await page.request.patch(`/api/tasks/${staleTask.id}`, {
    data: { status: "paused", revision: staleTask.revision },
  });
  expect(concurrentUpdate.status()).toBe(200);

  await page.getByRole("button", { name: "暂停提醒", exact: true }).last().click();
  await expect(page.getByText("已更新 1 条，1 条未能更改。请检查仍选中的项目。", { exact: true })).toBeVisible();

  const listing = await page.request.get("/api/tasks?page=1&pageSize=50").then((response) => response.json());
  for (const name of names) expect(listing.tasks.find((task: { name: string }) => task.name === name).status).toBe("paused");
  await expect(page.getByRole("button", { name: "恢复提醒", exact: true })).toBeVisible();
  await expect(page.getByRole("toolbar", { name: "批量操作" }).getByText("1", { exact: true })).toBeVisible();
});

test("overview flags manual-only deliveries instead of calling the queue healthy", async ({ page }) => {
  await page.route("**/api/overview", async (route) => {
    const response = await route.fetch();
    const payload = await response.json();
    payload.deliveries.pending = 1;
    payload.deliveries.retrying = 0;
    payload.deliveries.needsAttention = 1;
    await route.fulfill({ response, json: payload });
  });

  await page.setViewportSize({ width: 1280, height: 800 });
  await login(page);
  await expect(page.getByText("需处理：1 条", { exact: true })).toBeVisible();
  await expect(page.getByText("投递队列正常", { exact: true })).toHaveCount(0);
});
