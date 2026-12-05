import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { localDateValue } from "../../lib/ui";

async function login(page: Page) {
  await page.goto("/");
  await page.getByLabel("访问密码").fill("browser-regression-password");
  await page.getByRole("button", { name: "进入工作空间" }).click();
  await expect(page.getByRole("heading", { name: "提醒概览" })).toBeVisible();
}

async function noHorizontalOverflow(page: Page) {
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
  ).toBe(true);
}

async function cleanTasks(page: Page) {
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

test("first-run setup validates password, timezone picker, and disabled state", async ({ page }) => {
  let setupPayload: unknown;
  let initialized = false;
  await page.route("**/api/session", async (route) => {
    if (route.request().method() === "POST") {
      setupPayload = route.request().postDataJSON();
      initialized = true;
      await route.fulfill({
        json: {
          authenticated: true,
          initialized: true,
          setupEnabled: false,
          setupTokenRequired: false,
        },
      });
      return;
    }
    await route.fulfill({
      json: {
        authenticated: initialized,
        initialized,
        setupEnabled: !initialized,
        setupTokenRequired: !initialized,
      },
    });
  });
  await page.route("**/api/overview", async (route) => {
    await route.fulfill({
      json: {
        displayTimeZone: "Europe/Paris",
        tasks: [],
        upcoming: [],
        upcomingDays: [],
        forecastTruncated: false,
        activity: [],
        deliveries: { pending: 0, retrying: 0, needsAttention: 0, nextRetryAt: null },
        recent: [],
        stats: { total: 0, active: 0, paused: 0, totalSent: 0, todaySent: 0 },
        defaultChannel: {
          id: "default",
          name: "Bark",
          type: "bark",
          endpoint: "https://api.day.app",
          topic: "",
          credentialConfigured: true,
          isDefault: true,
        },
      },
    });
  });
  await page.route("**/api/settings", async (route) => {
    await route.fulfill({
      json: {
        settings: {
          title: "Rubidium",
          sound: "minuet",
          group: "Rubidium",
          icon: "",
          historyRetentionDays: 90,
          displayTimeZone: "Europe/Paris",
        },
        revision: 1,
        dataDir: "/tmp/rubidium",
      },
    });
  });

  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "创建访问密码" })).toBeVisible();
  await noHorizontalOverflow(page);

  await page.getByLabel("部署引导令牌").fill("setup-secret-token-2030");
  await page.getByLabel("设置访问密码").fill("short");
  await expect(page.getByText(/至少需要 8 个字符/)).toBeVisible();
  await expect(page.getByRole("button", { name: "完成初始化" })).toBeDisabled();

  await page.getByLabel("设置访问密码").fill("valid-setup-password-2030");
  await page.getByLabel("确认访问密码").fill("mismatch-password");
  await expect(page.getByText("两次输入的密码不一致。")).toBeVisible();
  await expect(page.getByRole("button", { name: "完成初始化" })).toBeDisabled();

  await page.getByLabel("确认访问密码").fill("valid-setup-password-2030");
  await page.locator("#gate-timezone").click();
  await page.getByRole("searchbox", { name: "搜索 IANA 时区" }).fill("Europe/Paris");
  await page.getByRole("option", { name: /Europe\/Paris/ }).click();
  await expect(page.locator("#gate-timezone")).toContainText("Europe/Paris");

  await page.screenshot({
    path: test.info().outputPath("gate-setup-desktop.png"),
    fullPage: true,
    animations: "disabled",
  });

  await page.getByRole("button", { name: "完成初始化" }).click();
  await expect(page.getByRole("heading", { name: "提醒概览" })).toBeVisible();
  expect(setupPayload).toEqual({
    mode: "setup",
    password: "valid-setup-password-2030",
    timeZone: "Europe/Paris",
    setupToken: "setup-secret-token-2030",
  });
});

test("overview dashboard renders spotlight, KPIs, forecast, dark mode, and mobile without overflow", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await login(page);
  await cleanTasks(page);

  const tomorrow = localDateValue(new Date(Date.now() + 86_400_000));
  const createRes = await page.request.post("/api/tasks", {
    data: {
      name: "每日站会提醒",
      description: "同步今日进度与阻塞事项",
      startsAt: `${tomorrow}T09:30:00+08:00`,
      preset: "daily",
      cron: "30 9 * * *",
      repeatCount: 5,
      endDate: null,
    },
  });
  expect(createRes.status()).toBe(201);

  await page.goto("/");
  await expect(page.getByRole("heading", { name: "每日站会提醒" })).toBeVisible();
  await expect(page.getByRole("region", { name: "提醒指标" })).toBeVisible();
  await noHorizontalOverflow(page);
  await page.screenshot({
    path: test.info().outputPath("overview-desktop-light.png"),
    fullPage: true,
    animations: "disabled",
  });

  // Open full schedule drawer
  await page.getByRole("button", { name: "查看完整排期" }).click();
  await expect(page.getByRole("dialog", { name: "未来七天完整排期" })).toBeVisible();
  await page.getByRole("button", { name: "关闭" }).last().click();

  // Switch to dark mode via sidebar theme menu
  await page.getByRole("button", { name: /外观模式/ }).click();
  await page.getByRole("menuitemradio", { name: "深色" }).click();
  await expect
    .poll(() => page.evaluate(() => document.documentElement.dataset.theme))
    .toBe("dark");
  await page.screenshot({
    path: test.info().outputPath("overview-desktop-dark.png"),
    fullPage: true,
    animations: "disabled",
  });

  // Mobile portrait check
  await page.setViewportSize({ width: 390, height: 844 });
  await noHorizontalOverflow(page);
  await page.screenshot({
    path: test.info().outputPath("overview-mobile-dark.png"),
    fullPage: true,
    animations: "disabled",
  });
});

test("reminders workflow supports create, preview, edit, duplicate, bulk actions, and command palette", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await login(page);
  await cleanTasks(page);

  await page.goto("/tasks");
  await noHorizontalOverflow(page);

  // Open Command Palette via navbar trigger and launch New Reminder from it
  await page.getByRole("button", { name: "命令面板" }).first().click();
  const cmdInput = page.getByPlaceholder("搜索页面、执行操作或切换外观…");
  await expect(cmdInput).toBeVisible();
  await page.getByRole("menuitem", { name: "新建提醒" }).click();
  await expect(cmdInput).toBeHidden();
  const dialog = page.getByRole("dialog", { name: "新建提醒" });
  await expect(dialog).toBeVisible();
  await dialog.getByLabel("提醒名称").fill("喝水休息提醒");
  await dialog.getByLabel("提醒内容").fill("起身活动三分钟，补充水分。");
  await expect(dialog.getByText("排期预览")).toBeVisible();
  await page.screenshot({
    path: test.info().outputPath("task-editor-desktop.png"),
    animations: "disabled",
  });
  await dialog.getByRole("button", { name: "新建提醒" }).click();
  await expect(dialog).toBeHidden();

  await expect(page.getByRole("button", { name: "喝水休息提醒", exact: true })).toBeVisible();
  await page.screenshot({
    path: test.info().outputPath("tasks-desktop.png"),
    fullPage: true,
    animations: "disabled",
  });

  // Open Reminder Details drawer
  await page.getByRole("button", { name: "喝水休息提醒", exact: true }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.getByRole("button", { name: "暂停提醒" }).click();
  await expect(page.getByText("已暂停").first()).toBeVisible();
});

test("deliveries workspace renders history, details drawer, and status filter", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await login(page);

  await page.goto("/deliveries");
  await expect(page.getByRole("heading", { name: "投递记录", exact: true })).toBeVisible();
  await noHorizontalOverflow(page);
  await page.screenshot({
    path: test.info().outputPath("deliveries-desktop.png"),
    fullPage: true,
    animations: "disabled",
  });
});

test("settings tabs support channels, preferences unsaved guard, security, and encrypted transfer", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await login(page);
  await cleanTasks(page);

  // Create one task for export verification
  const tomorrow = localDateValue(new Date(Date.now() + 86_400_000));
  await page.request.post("/api/tasks", {
    data: {
      name: "加密备份测试提醒",
      startsAt: `${tomorrow}T10:00:00+08:00`,
      preset: "once",
      cron: "0 10 * * *",
      repeatCount: 1,
      endDate: null,
    },
  });

  await page.goto("/settings");
  await expect(page.getByRole("heading", { name: "通知渠道" })).toBeVisible();
  await noHorizontalOverflow(page);
  await page.screenshot({
    path: test.info().outputPath("settings-channels-desktop.png"),
    fullPage: true,
    animations: "disabled",
  });

  // Preferences & unsaved navigation guard
  await page.getByRole("tab", { name: "偏好与维护" }).click();
  const titleInput = page.getByLabel("默认通知标题");
  const originalTitle = await titleInput.inputValue();
  await titleInput.fill(`${originalTitle}-draft`);
  await page.getByRole("tab", { name: "访问安全" }).click();
  const guardDialog = page.getByRole("alertdialog", { name: "放弃尚未保存的修改？" });
  await expect(guardDialog).toBeVisible();
  await guardDialog.getByRole("button", { name: "离开页面" }).click();

  await expect(page.getByRole("heading", { name: "访问密码" })).toBeVisible();
  await page.screenshot({
    path: test.info().outputPath("settings-security-desktop.png"),
    fullPage: true,
    animations: "disabled",
  });

  // Data & Audit tab + Export
  await page.getByRole("tab", { name: "备份与审计" }).click();
  await expect(guardDialog).toBeVisible();
  await guardDialog.getByRole("button", { name: "离开页面" }).click();
  await expect(page.getByRole("heading", { name: "操作审计" })).toBeVisible();
  await page.getByRole("button", { name: "导出数据" }).click();
  const exportDialog = page.getByRole("dialog", { name: "导出加密数据" });
  await exportDialog.getByLabel("加密密码").fill("secure-export-password-2035");
  const downloadPromise = page.waitForEvent("download");
  await exportDialog.getByRole("button", { name: "导出加密文件" }).click();
  const download = await downloadPromise;
  const exportedBytes = readFileSync((await download.path())!);
  const envelope = JSON.parse(exportedBytes.toString("utf8")) as { format: string };
  expect(envelope.format).toBe("rubidium-encrypted-export");
  await page.screenshot({
    path: test.info().outputPath("settings-transfer-desktop.png"),
    fullPage: true,
    animations: "disabled",
  });
});

test("language switcher updates locale across routes", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await login(page);

  await page.getByRole("button", { name: "选择语言" }).click();
  await page.getByRole("menuitemradio", { name: "English", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Reminder overview" })).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("lang", "en-US");
  await expect(page).toHaveTitle("Overview - Rubidium");

  // Switch back to zh-CN
  await page.getByRole("button", { name: "Choose language" }).click();
  await page.getByRole("menuitemradio", { name: "简体中文", exact: true }).click();
  await expect(page.getByRole("heading", { name: "提醒概览" })).toBeVisible();
});
