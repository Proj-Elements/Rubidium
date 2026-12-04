import { expect, test } from "@playwright/test";

test("first-visit setup stays usable in touch landscape and confirms the password", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  let setupPayload: unknown;
  let initialized = false;

  await page.route("**/api/session", async (route) => {
    if (route.request().method() === "POST") {
      setupPayload = route.request().postDataJSON();
      initialized = true;
      await route.fulfill({
        json: { authenticated: true, initialized: true, setupEnabled: false, setupTokenRequired: false },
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
  await page.route("**/api/overview", (route) =>
    route.fulfill({
      json: {
        displayTimeZone: "Europe/Paris",
        tasks: [],
        upcoming: [],
        upcomingDays: [],
        defaultChannel: { type: "bark", credentialConfigured: false },
        deliveries: { pending: 0, retrying: 0, needsAttention: 0, nextRetryAt: null },
        stats: { active: 0, paused: 0, todaySent: 0, totalSent: 0 },
        activity: [],
        recent: [],
        serverTime: new Date().toISOString(),
      },
    }),
  );
  await page.route("**/api/settings", (route) =>
    route.fulfill({
      json: {
        settings: {
          title: "Rubidium",
          sound: "minuet",
          group: "Rubidium",
          icon: "",
          historyRetentionDays: 0,
          displayTimeZone: "Europe/Paris",
        },
        revision: 1,
        dataDir: "/tmp/rubidium",
      },
    }),
  );

  for (const viewport of [
    { width: 844, height: 390 },
    { width: 568, height: 320 },
  ]) {
    await page.setViewportSize(viewport);
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "创建访问密码" })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await expect(page.locator('a[href="https://github.com/Proj-Elements/Rubidium"]')).toHaveCount(0);
  }

  await page.setViewportSize({ width: 844, height: 390 });
  await page.getByLabel("部署引导令牌").fill("browser-bootstrap-token-secret-2030");
  await page.getByLabel("设置访问密码").fill("landscape-setup-password-2030");
  await page.getByLabel("确认访问密码").fill("different-password-value");
  await expect(page.getByText("两次输入的密码不一致。")).toBeVisible();
  await expect(page.getByRole("button", { name: "完成初始化" })).toBeDisabled();

  await page.getByLabel("确认访问密码").fill("landscape-setup-password-2030");
  await page.locator("#gate-timezone").click();
  await page.getByRole("searchbox", { name: "搜索 IANA 时区" }).fill("Europe/Paris");
  await page.getByRole("option", { name: /Europe\/Paris/ }).click();
  await expect(page.locator("#gate-timezone")).toContainText("Europe/Paris");

  await page.getByRole("button", { name: "完成初始化" }).click();
  await expect(page.getByRole("heading", { name: "提醒概览" })).toBeVisible();
  expect(setupPayload).toEqual({
    mode: "setup",
    password: "landscape-setup-password-2030",
    timeZone: "Europe/Paris",
    setupToken: "browser-bootstrap-token-secret-2030",
  });
});

test("first-run setup stays closed without deployment authorization", async ({ page }) => {
  await page.route("**/api/session", (route) =>
    route.fulfill({
      json: {
        authenticated: false,
        initialized: false,
        setupEnabled: false,
        setupTokenRequired: false,
      },
    }),
  );
  await page.goto("/");
  await expect(page.getByText(/首次初始化未启用/)).toBeVisible();
  await expect(page.getByLabel("设置访问密码")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "完成初始化" })).toHaveCount(0);
});
