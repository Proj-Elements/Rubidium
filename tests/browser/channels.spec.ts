import { expect, test, type Page } from "@playwright/test";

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

test("v2 rejects v1 session cookies and removes the device and settings-test routes", async ({
  page,
  context,
}) => {
  await login(page);
  const cookies = await context.cookies();
  const session = cookies.find((cookie) => cookie.name === "rubidium_session");
  expect(session?.httpOnly).toBe(true);
  expect(cookies.some((cookie) => cookie.name === "barker_session")).toBe(false);
  const oldSession = await page.request.get("/api/overview", {
    headers: { cookie: `barker_session=${session!.value}` },
  });
  expect(oldSession.status()).toBe(401);
  expect((await page.request.get("/api/devices")).status()).toBe(404);
  expect((await page.request.post("/api/settings/test", { data: {} })).status()).toBe(404);
});

test("Bark and Ntfy channels are manageable and selectable in touch landscape", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 844, height: 390 });
  await login(page);

  const existing = await (await page.request.get("/api/channels")).json();
  for (const channel of existing.channels.filter((item: { isDefault: boolean }) => !item.isDefault)) {
    await page.request.delete(`/api/channels?id=${encodeURIComponent(channel.id)}`, {
      headers: { "if-match": String(channel.revision) },
    });
  }

  let testStatus = 200;
  await page.route("**/api/channels/**/test", async (route) => {
    await route.fulfill({
      status: testStatus,
      contentType: "application/json",
      body: JSON.stringify(
        testStatus === 200 ? { delivered: true } : { error: "Mock Ntfy refusal" },
      ),
    });
  });

  await page.goto("/settings");
  await expect(page.getByRole("heading", { name: "通知渠道", exact: true })).toBeVisible();
  await noHorizontalOverflow(page);

  // Add Ntfy channel
  await page.getByRole("button", { name: "添加渠道", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "添加渠道", exact: true });
  await expect(dialog).toBeVisible();

  await dialog.getByRole("radio", { name: "Ntfy", exact: true }).click();
  await dialog.getByLabel("渠道名称", { exact: true }).fill("QA Ntfy");
  await dialog.getByLabel("服务地址", { exact: true }).fill("https://ntfy.example");
  await dialog.getByLabel("Ntfy 主题", { exact: true }).fill("rubidium-qa");
  await dialog.getByLabel(/访问令牌/).fill("browser-ntfy-token");
  await dialog.getByRole("button", { name: "保存渠道", exact: true }).click();
  await expect(dialog).toBeHidden();

  const card = page.locator(".card").filter({ hasText: "QA Ntfy" });
  await expect(card).toContainText("https://ntfy.example");
  await expect(card).toContainText("rubidium-qa");

  await card.getByRole("button", { name: "发送测试", exact: true }).click();
  await expect(page.getByText("已向「QA Ntfy」发送测试通知。", { exact: true })).toBeVisible();

  testStatus = 502;
  await card.getByRole("button", { name: "发送测试", exact: true }).click();
  await expect(page.getByText("Mock Ntfy refusal", { exact: true })).toBeVisible();

  // Edit channel
  await card.getByRole("button", { name: "编辑", exact: true }).click();
  const editDialog = page.getByRole("dialog", { name: "编辑通知渠道", exact: true });
  await expect(editDialog).toBeVisible();
  await editDialog.getByLabel("渠道名称", { exact: true }).fill("QA Ntfy Updated");
  await editDialog.getByLabel("Ntfy 主题", { exact: true }).fill("rubidium-updated");
  await editDialog.getByRole("button", { name: "保存渠道", exact: true }).click();
  await expect(editDialog).toBeHidden();

  await expect(page.locator(".card").filter({ hasText: "QA Ntfy Updated" })).toContainText(
    "rubidium-updated",
  );

  // Select channel inside TaskEditor
  await page.goto("/tasks");
  await page.getByRole("button", { name: "新建提醒", exact: true }).first().click();
  const editor = page.getByRole("dialog", { name: "新建提醒", exact: true });
  await editor.getByRole("button", { name: /通知渠道/ }).click();
  await page.getByRole("option", { name: /QA Ntfy Updated/ }).click();
  await editor.getByRole("button", { name: "关闭编辑器", exact: true }).click();
  await page.getByRole("alertdialog", { name: "放弃尚未保存的修改？" }).getByRole("button", { name: "取消修改" }).click();

  // Delete Ntfy channel
  await page.goto("/settings");
  const finalCard = page.locator(".card").filter({ hasText: "QA Ntfy Updated" });
  await finalCard.getByRole("button", { name: "删除 QA Ntfy Updated", exact: true }).click();
  await expect(page.getByRole("alertdialog")).toBeVisible();
  await page.getByRole("alertdialog").getByRole("button", { name: "删除渠道", exact: true }).click();
  await expect(page.locator(".card").filter({ hasText: "QA Ntfy Updated" })).toHaveCount(0);
  await noHorizontalOverflow(page);
});
