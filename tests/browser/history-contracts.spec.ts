import { expect, test } from "@playwright/test";

test("unsaved history retention changes protect navigation and remain editable", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/");
  await page.getByLabel("访问密码").fill("browser-regression-password");
  await page.getByRole("button", { name: "进入工作空间" }).click();
  await expect(page.getByRole("heading", { name: "提醒概览" })).toBeVisible();

  const before = await page.request.get("/api/settings").then((response) => response.json());
  const draft = String(before.settings.historyRetentionDays === 47 ? 48 : 47);

  await page.goto("/settings");
  await page.getByRole("tab", { name: "偏好与维护", exact: true }).click();
  const retention = page.getByRole("textbox", { name: /自动保留天数/ });
  await retention.fill(draft);
  await retention.press("Tab");

  await page.getByRole("treegrid", { name: "主导航" }).getByRole("row", { name: "投递记录", exact: true }).click();
  const confirmation = page.getByRole("alertdialog", { name: "放弃尚未保存的修改？", exact: true });
  await expect(confirmation).toBeVisible();
  await confirmation.getByRole("button", { name: "继续编辑", exact: true }).click();
  await expect(page).toHaveURL(/\/settings\?tab=preferences$/);
  await expect(retention).toHaveValue(draft);

  await page.getByRole("treegrid", { name: "主导航" }).getByRole("row", { name: "投递记录", exact: true }).click();
  await confirmation.getByRole("button", { name: "离开页面", exact: true }).click();
  await expect(page).toHaveURL(/\/deliveries$/);

  const settings = await page.request.get("/api/settings").then((response) => response.json());
  expect(settings.settings.historyRetentionDays).toBe(before.settings.historyRetentionDays);
});

test("browser back and forward preserve unsaved settings until confirmed", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/");
  await page.getByLabel("访问密码").fill("browser-regression-password");
  await page.getByRole("button", { name: "进入工作空间" }).click();
  await expect(page.getByRole("heading", { name: "提醒概览", exact: true })).toBeVisible();

  const sidebar = page.getByRole("treegrid", { name: "主导航" });
  await sidebar.getByRole("row", { name: "所有提醒", exact: true }).click();
  await expect(page).toHaveURL(/\/tasks$/);
  await sidebar.getByRole("row", { name: "推送设置", exact: true }).click();
  await page.getByRole("tab", { name: "偏好与维护", exact: true }).click();
  const title = page.getByLabel("默认通知标题", { exact: true });
  await title.fill("Draft protected by browser history");

  await page.evaluate(() => window.history.back());
  const confirmation = page.getByRole("alertdialog", { name: "放弃尚未保存的修改？", exact: true });
  await expect(confirmation).toBeVisible();
  await expect(page).toHaveURL(/\/settings\?tab=preferences$/);
  await expect(title).toHaveValue("Draft protected by browser history");
  await confirmation.getByRole("button", { name: "继续编辑", exact: true }).click();

  await page.evaluate(() => window.history.back());
  await expect(confirmation).toBeVisible();
  await confirmation.getByRole("button", { name: "离开页面", exact: true }).click();
  await expect(page).toHaveURL(/\/tasks$/);

  await page.evaluate(() => window.history.forward());
  await expect(page).toHaveURL(/\/settings\?tab=preferences$/);
  await title.fill("Forward draft protected");
  await page.getByRole("treegrid", { name: "主导航" }).getByRole("row", { name: "投递记录", exact: true }).click();
  await expect(confirmation).toBeVisible();
  await confirmation.getByRole("button", { name: "离开页面", exact: true }).click();
  await expect(page).toHaveURL(/\/deliveries$/);
});

test("settings tab navigation keeps the dirty draft guarded after confirmation", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/");
  await page.getByLabel("访问密码").fill("browser-regression-password");
  await page.getByRole("button", { name: "进入工作空间" }).click();
  await expect(page.getByRole("heading", { name: "提醒概览", exact: true })).toBeVisible();

  await page.goto("/settings?tab=preferences");
  const title = page.getByLabel("默认通知标题", { exact: true });
  await title.fill("Uncommitted settings tab draft");
  await page.getByRole("tab", { name: "备份与审计", exact: true }).click();
  const confirmation = page.getByRole("alertdialog", { name: "放弃尚未保存的修改？", exact: true });
  await expect(confirmation).toBeVisible();
  await confirmation.getByRole("button", { name: "离开页面", exact: true }).click();
  await expect(page).toHaveURL(/\/settings\?tab=transfer$/);

  await page.getByRole("tab", { name: "偏好与维护", exact: true }).click();
  await expect(confirmation).toBeVisible();
  await confirmation.getByRole("button", { name: "离开页面", exact: true }).click();
  await expect(title).toHaveValue("Uncommitted settings tab draft");
  await page.getByRole("treegrid", { name: "主导航" }).getByRole("row", { name: "投递记录", exact: true }).click();
  await expect(confirmation).toBeVisible();
  await confirmation.getByRole("button", { name: "继续编辑", exact: true }).click();
  await expect(title).toHaveValue("Uncommitted settings tab draft");
});
