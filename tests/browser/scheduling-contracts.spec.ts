import { expect, test, type Page } from "@playwright/test";

async function login(page: Page) {
  await page.goto("/");
  await page.getByLabel("访问密码").fill("browser-regression-password");
  await page.getByRole("button", { name: "进入工作空间" }).click();
  await expect(page.getByRole("heading", { name: "提醒概览" })).toBeVisible();
}

test("reminder channel picker renders the default channel once after loading", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await login(page);
  await page.goto("/tasks");
  await page.getByRole("button", { name: "新建提醒", exact: true }).first().click();
  const editor = page.getByRole("dialog", { name: "新建提醒", exact: true });
  await editor.getByRole("button", { name: /通知渠道/ }).click();
  await expect(page.getByRole("option", { name: /主要通知/ })).toHaveCount(1);
});

test("opening channel settings and cancelling navigation preserves the reminder draft", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await login(page);
  await page.goto("/tasks");
  await page.getByRole("button", { name: "新建提醒", exact: true }).first().click();
  const editor = page.getByRole("dialog", { name: "新建提醒", exact: true });
  await editor.getByLabel("提醒名称", { exact: true }).fill("Draft retained through channel settings");

  const openSettings = editor.getByRole("button", { name: "前往设置", exact: true });
  await expect(openSettings).toBeVisible();
  await openSettings.click();
  const confirmation = page.getByRole("alertdialog", { name: "放弃尚未保存的修改？", exact: true });
  await expect(confirmation).toBeVisible();
  await confirmation.getByRole("button", { name: "继续编辑", exact: true }).click();
  await expect(editor.getByLabel("提醒名称", { exact: true })).toHaveValue("Draft retained through channel settings");

  await openSettings.click();
  await expect(confirmation).toBeVisible();
  await confirmation.getByRole("button", { name: "离开页面", exact: true }).click();
  await expect(page).toHaveURL(/\/settings\?tab=channels$/);
  await expect(editor).toBeHidden();
});

test("editing and duplicating a reminder preserve its notification icon", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await login(page);
  const name = `Preserve icon ${test.info().project.name}`;
  const updatedName = `${name} updated`;

  const created = await page.request.post("/api/tasks", {
    data: {
      name,
      description: "Original",
      startsAt: "2030-11-04T09:30:00+08:00",
      timeZone: "Asia/Shanghai",
      preset: "weekly",
      cron: "30 9 * * 1",
      repeatCount: 4,
      notification: {
        sound: "alarm",
        group: "Original group",
        icon: "https://example.test/reminder.png",
      },
    },
  });
  expect(created.status()).toBe(201);
  const { task } = await created.json();

  await page.goto("/tasks");
  await page.getByRole("button", { name: `更多操作 ${name}`, exact: true }).click();
  await page.getByRole("menuitem", { name: "编辑提醒", exact: true }).click();
  await page.getByLabel("提醒名称", { exact: true }).fill(updatedName);
  await page.getByRole("button", { name: "保存修改", exact: true }).click();
  await expect(page.getByRole("heading", { name: "编辑提醒", exact: true })).toBeHidden();

  const listing = await page.request.get("/api/tasks").then((response) => response.json());
  expect(listing.tasks.find((item: { id: string }) => item.id === task.id).notification).toEqual(
    task.notification,
  );

  await page.getByRole("button", { name: `更多操作 ${updatedName}`, exact: true }).click();
  await page.getByRole("menuitem", { name: "复制为新提醒", exact: true }).click();
  await page
    .getByRole("dialog", { name: "复制提醒", exact: true })
    .getByRole("button", { name: "新建提醒", exact: true })
    .click();
  await expect(page.getByRole("heading", { name: "复制提醒", exact: true })).toBeHidden();

  const duplicated = await page.request.get("/api/tasks").then((response) => response.json());
  expect(
    duplicated.tasks.find((item: { name: string }) => item.name === `${updatedName}（副本）`)
      .notification,
  ).toEqual(task.notification);

  await page.getByRole("button", { name: `更多操作 ${updatedName}`, exact: true }).click();
  await page.getByRole("menuitem", { name: "编辑提醒", exact: true }).click();
  await page.getByRole("button", { name: "时区、节假日与通知策略", exact: true }).click();
  await page.getByLabel("任务通知分组", { exact: true }).fill("");
  await page.getByLabel("任务提示音", { exact: true }).fill("");
  await page.getByRole("button", { name: "保存修改", exact: true }).click();
  await expect(page.getByRole("heading", { name: "编辑提醒", exact: true })).toBeHidden();

  const cleared = await page.request.get("/api/tasks").then((response) => response.json());
  expect(cleared.tasks.find((item: { id: string }) => item.id === task.id).notification).toEqual({
    icon: task.notification.icon,
  });
});

test("an unchanged start in the second DST overlap keeps its saved instant and preview", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await login(page);
  const name = `Second overlap ${test.info().project.name}`;
  const created = await page.request.post("/api/tasks", {
    data: {
      name,
      startsAt: "2030-11-03T06:30:00.000Z",
      timeZone: "America/New_York",
      preset: "once",
      cron: "30 1 * * *",
      repeatCount: 1,
    },
  });
  expect(created.status()).toBe(201);
  const { task } = await created.json();

  await page.goto("/tasks");
  const previewRequest = page.waitForRequest(
    (request) => request.url().endsWith("/api/tasks/preview") && request.method() === "POST",
  );
  await page.getByRole("button", { name: `更多操作 ${name}`, exact: true }).click();
  await page.getByRole("menuitem", { name: "编辑提醒", exact: true }).click();
  expect((await previewRequest).postDataJSON().startsAt).toBe(task.startsAt);

  await page.getByLabel("提醒名称", { exact: true }).fill(`${name} saved`);
  await page.getByRole("button", { name: "保存修改", exact: true }).click();
  await expect(page.getByRole("heading", { name: "编辑提醒", exact: true })).toBeHidden();

  const listing = await page.request.get("/api/tasks").then((response) => response.json());
  expect(listing.tasks.find((item: { id: string }) => item.id === task.id).startsAt).toBe(
    task.startsAt,
  );
});

test("a task response missing notification defaults shows an error and recovers before opening details", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await login(page);
  const name = `Response defaults ${test.info().project.name}`;
  const start = new Date(Date.now() + 300_000);
  start.setUTCSeconds(0, 0);
  const created = await page.request.post("/api/tasks", {
    data: {
      name,
      startsAt: start.toISOString(),
      timeZone: "UTC",
      preset: "once",
      cron: `${start.getUTCMinutes()} ${start.getUTCHours()} * * *`,
      repeatCount: 1,
    },
  });
  expect(created.status()).toBe(201);
  const { task } = await created.json();

  let incomplete = true;
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));

  await page.route("**/api/overview", async (route) => {
    const response = await route.fetch();
    const payload = await response.json();
    if (incomplete) {
      const target = payload.tasks.find((item: { id: string }) => item.id === task.id);
      if (target) delete target.notification;
    }
    await route.fulfill({ response, json: payload });
  });

  await page.goto("/");
  await expect(page.getByText("服务响应格式无效，请重新同步")).toBeVisible();
  incomplete = false;
  await page.getByRole("button", { name: "重试", exact: true }).click();
  await expect(page.getByRole("heading", { name: name, exact: true })).toBeVisible();
  await page.getByRole("button", { name: "查看详情", exact: true }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  expect(errors).toEqual([]);
});

test("date termination requires an end date before saving", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await login(page);
  const name = `Required end date ${test.info().project.name}`;
  const created = await page.request.post("/api/tasks", {
    data: {
      name,
      startsAt: "2035-04-01T09:00:00+08:00",
      preset: "daily",
      cron: "0 9 * * *",
      repeatCount: 5,
      endDate: null,
    },
  });
  expect(created.status()).toBe(201);
  const { task } = await created.json();

  await page.goto("/tasks");
  await page.getByRole("button", { name: `更多操作 ${name}`, exact: true }).click();
  await page.getByRole("menuitem", { name: "编辑提醒", exact: true }).click();
  const editor = page.getByRole("dialog", { name: "编辑提醒", exact: true });
  await expect(editor.getByRole("radiogroup", { name: "结束条件" })).toBeVisible();
  await editor.getByRole("radio", { name: "按日期", exact: true }).click();
  await expect(editor.locator('[data-slot="field-error"]').filter({ hasText: "请选择重复提醒的截止日期。" })).toBeVisible();

  let updateRequests = 0;
  page.on("request", (request) => {
    if (request.method() === "PUT" && request.url().includes("/api/tasks/")) updateRequests += 1;
  });
  await editor.getByRole("button", { name: "保存修改", exact: true }).click();
  await expect(editor).toBeVisible();
  expect(updateRequests).toBe(0);
  const saved = await page.request.get(`/api/tasks/${task.id}`).then((response) => response.json());
  expect(saved.task.repeatCount).toBe(5);
  expect(saved.task.endDate).toBeNull();
});

test("command palette confirms replacing an unsaved reminder editor", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await login(page);
  const name = `Editor replacement ${test.info().project.name}`;
  const created = await page.request.post("/api/tasks", {
    data: {
      name,
      startsAt: "2035-04-01T09:00:00+08:00",
      preset: "once",
      cron: "0 9 * * *",
      repeatCount: 1,
      endDate: null,
    },
  });
  expect(created.status()).toBe(201);

  await page.goto("/tasks");
  await page.getByRole("button", { name: `更多操作 ${name}`, exact: true }).click();
  await page.getByRole("menuitem", { name: "编辑提醒", exact: true }).click();
  const editEditor = page.getByRole("dialog", { name: "编辑提醒", exact: true });
  const nameField = editEditor.getByLabel("提醒名称", { exact: true });
  await nameField.fill("Unsaved replacement draft");

  const guard = page.getByRole("alertdialog", { name: "放弃尚未保存的修改？", exact: true });
  await page.keyboard.press("Control+k");
  await page.getByRole("menuitem", { name: "新建提醒", exact: true }).click();
  await expect(guard).toBeVisible();
  await guard.getByRole("button", { name: "继续编辑", exact: true }).click();
  await expect(nameField).toHaveValue("Unsaved replacement draft");

  await page.keyboard.press("Control+k");
  await page.getByRole("menuitem", { name: "新建提醒", exact: true }).click();
  await expect(guard).toBeVisible();
  await guard.getByRole("button", { name: "离开页面", exact: true }).click();

  const createEditor = page.getByRole("dialog", { name: "新建提醒", exact: true });
  await expect(createEditor).toBeVisible();
  await expect(createEditor.getByLabel("提醒名称", { exact: true })).toHaveValue("");
  await createEditor.getByRole("button", { name: "取消", exact: true }).click();

  await page.getByRole("button", { name: `更多操作 ${name}`, exact: true }).click();
  await page.getByRole("menuitem", { name: "编辑提醒", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "编辑提醒", exact: true }).getByLabel("提醒名称", { exact: true })).toHaveValue(name);
});

test("long notification overrides wrap inside the mobile editor preview", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page);
  await page.goto("/tasks");
  await page.getByRole("button", { name: "新建提醒", exact: true }).first().click();
  const editor = page.getByRole("dialog", { name: "新建提醒", exact: true });
  await editor.getByRole("button", { name: "时区、节假日与通知策略", exact: true }).click();
  await editor.getByLabel("任务通知分组", { exact: true }).fill("G".repeat(100));
  await editor.getByLabel("任务提示音", { exact: true }).fill("S".repeat(80));

  const drawerBody = editor.locator(".drawer__body");
  const dimensions = await drawerBody.evaluate((element) => ({
    clientWidth: element.clientWidth,
    scrollWidth: element.scrollWidth,
  }));
  expect(dimensions.scrollWidth).toBeLessThanOrEqual(dimensions.clientWidth);
});
