import { expect, test } from "@playwright/test";

test("password changes require matching confirmation and API credentials/sessions work", async ({
  page,
}) => {
  await page.addInitScript(() => {
    let copiedText = "";
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: async (value: string) => {
          copiedText = value;
        },
        readText: async () => copiedText,
      },
    });
  });

  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/");
  await page.getByLabel("访问密码").fill("browser-regression-password");
  await page.getByRole("button", { name: "进入工作空间" }).click();
  await expect(page.getByRole("heading", { name: "提醒概览" })).toBeVisible();

  await page.goto("/settings");
  await page.getByRole("tab", { name: "访问安全", exact: true }).click();

  // Password validation
  await page.getByLabel("当前访问密码").fill("browser-regression-password");
  const nextPassword = page.getByLabel("新访问密码", { exact: true });
  await nextPassword.fill("short");
  await expect(page.getByText(/至少需要 8 个字符/)).toBeVisible();
  await expect(page.getByRole("button", { name: "修改访问密码" })).toBeDisabled();

  await nextPassword.fill("confirmed-password-2030");
  await page.getByLabel("确认新访问密码").fill("different-password-2030");
  await expect(page.getByText("两次输入的新访问密码不一致")).toBeVisible();
  await expect(page.getByRole("button", { name: "修改访问密码" })).toBeDisabled();

  await page.getByLabel("确认新访问密码").fill("confirmed-password-2030");
  await expect(page.getByRole("button", { name: "修改访问密码" })).toBeEnabled();

  // Create API credential with expiry 0 (never expires)
  const credentialName = `永久 API 凭据-${test.info().project.name}`;
  await page.getByLabel("凭据名称").fill(credentialName);
  const days = page.getByRole("textbox", { name: "有效天数" });
  await days.fill("0");
  await page.getByRole("button", { name: "创建凭据", exact: true }).click();

  const tokenText = await page.locator("code.select-all").textContent();
  expect(tokenText && tokenText.length > 20).toBe(true);
  const status = await page.evaluate(
    async (value) =>
      (await fetch("/api/tasks", { headers: { Authorization: `Bearer ${value}` } })).status,
    tokenText!,
  );
  expect(status).toBe(200);

  await page.getByRole("button", { name: "复制 API 凭据", exact: true }).click();
  await expect(page.getByText("API 凭据已复制。", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "关闭凭据提示", exact: true }).click();
  await expect(page.locator("code.select-all")).toHaveCount(0);

  const tokenRow = page
    .getByRole("grid", { name: "API 凭据" })
    .getByRole("row")
    .filter({ hasText: credentialName });
  await expect(tokenRow).toContainText("永不过期");
});

test("sessions paginate and handle revocation across pages", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/");
  await page.getByLabel("访问密码").fill("browser-regression-password");
  await page.getByRole("button", { name: "进入工作空间" }).click();

  await page.evaluate(async () => {
    const readState = async () =>
      (await fetch("/api/security?page=1").then((r) => r.json())) as {
        sessions: Array<{ id: string }>;
        sessionPagination: { total: number };
      };
    let state = await readState();
    const currentId = state.sessions[0]?.id;
    while (state.sessionPagination.total > 1) {
      const candidate = state.sessions.find((item) => item.id !== currentId);
      if (!candidate) break;
      await fetch("/api/security", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "revoke", id: candidate.id, kind: "session" }),
      });
      state = await readState();
    }
  });

  for (let index = 0; index < 11; index += 1) {
    const status = await page.evaluate(
      async () =>
        (
          await fetch("/api/session", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ password: "browser-regression-password" }),
          })
        ).status,
    );
    expect(status).toBe(200);
  }

  await page.goto("/settings");
  await page.getByRole("tab", { name: "访问安全", exact: true }).click();
  await expect(page.getByText("1–10 / 12 条", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "下一页", exact: true }).click();
  await expect(page.getByText("11–12 / 12 条", { exact: true })).toBeVisible();

  await page.getByRole("button", { name: "撤销会话", exact: true }).first().click();
  await page.getByRole("button", { name: "确认撤销", exact: true }).click();
  await expect(page.getByText("11–11 / 11 条", { exact: true })).toBeVisible();
});
