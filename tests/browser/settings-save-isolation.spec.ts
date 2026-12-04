import { expect, test } from "@playwright/test";

test("notification and retention saves preserve each other's drafts and revisions", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/");
  await page.getByLabel("访问密码").fill("browser-regression-password");
  await page.getByRole("button", { name: "进入工作空间" }).click();
  await expect(page.getByRole("heading", { name: "提醒概览" })).toBeVisible();

  const initialResponse = await page.request.get("/api/settings");
  expect(initialResponse.ok()).toBe(true);
  const initial = await initialResponse.json();
  const retentionDraft = initial.settings.historyRetentionDays === 0 ? 1 : 0;
  const laterRetentionDraft = retentionDraft === 0 ? 2 : 1;
  const savedTitle = `  Saved notification ${Date.now()}  `;
  const unsavedTitle = `Unsaved notification ${Date.now()}`;
  const writes: Array<Record<string, unknown>> = [];
  let releaseFirstWrite!: () => void;
  const firstWriteGate = new Promise<void>((resolve) => {
    releaseFirstWrite = resolve;
  });

  try {
    await page.goto("/settings?tab=preferences");
    await page.getByRole("tab", { name: "偏好与维护", exact: true }).click();

    const title = page.getByRole("textbox", { name: "默认通知标题" });
    const retention = page.getByRole("textbox", { name: /自动保留天数/ });
    const savePreferences = page.getByRole("button", { name: "保存偏好", exact: true });
    const saveRetention = page.getByRole("button", { name: "保存保留策略", exact: true });

    await title.fill(savedTitle);
    await retention.fill(String(retentionDraft));
    await retention.press("Tab");

    await page.route("**/api/settings", async (route) => {
      if (route.request().method() === "PUT") {
        writes.push(route.request().postDataJSON());
        if (writes.length === 1) await firstWriteGate;
      }
      await route.continue();
    });

    const firstResponse = page.waitForResponse(
      (response) => response.url().endsWith("/api/settings") && response.request().method() === "PUT",
    );
    const firstRequest = page.waitForRequest(
      (request) => request.url().endsWith("/api/settings") && request.method() === "PUT",
    );
    await savePreferences.click();
    const firstPayload = (await firstRequest).postDataJSON();

    expect(firstPayload).toEqual({
      ...initial.settings,
      title: savedTitle.trim(),
      revision: initial.revision,
    });
    await expect(savePreferences).toBeDisabled();
    await expect(saveRetention).toBeDisabled();
    expect(writes).toHaveLength(1);

    await retention.fill(String(laterRetentionDraft));
    await retention.press("Tab");
    releaseFirstWrite();
    const firstWriteResponse = await firstResponse;
    expect(firstWriteResponse.ok()).toBe(true);
    const firstWriteResult = await firstWriteResponse.json();
    expect(firstWriteResult.revision).toBe(initial.revision + 1);

    const afterPreferences = await page.request.get("/api/settings").then((response) => response.json());
    expect(afterPreferences.settings.title).toBe(savedTitle.trim());
    expect(afterPreferences.settings.historyRetentionDays).toBe(initial.settings.historyRetentionDays);
    await expect(title).toHaveValue(savedTitle.trim());
    await expect(retention).toHaveValue(String(laterRetentionDraft));

    await title.fill(unsavedTitle);
    const secondResponse = page.waitForResponse(
      (response) => response.url().endsWith("/api/settings") && response.request().method() === "PUT",
    );
    const secondRequest = page.waitForRequest(
      (request) => request.url().endsWith("/api/settings") && request.method() === "PUT",
    );
    await saveRetention.click();
    const secondPayload = (await secondRequest).postDataJSON();

    expect(secondPayload).toEqual({
      ...initial.settings,
      title: savedTitle.trim(),
      historyRetentionDays: laterRetentionDraft,
      revision: firstWriteResult.revision,
    });
    const secondWriteResponse = await secondResponse;
    expect(secondWriteResponse.ok()).toBe(true);
    const secondWriteResult = await secondWriteResponse.json();
    expect(secondWriteResult.revision).toBe(firstWriteResult.revision + 1);

    const afterRetention = await page.request.get("/api/settings").then((response) => response.json());
    expect(afterRetention.settings.title).toBe(savedTitle.trim());
    expect(afterRetention.settings.historyRetentionDays).toBe(laterRetentionDraft);
    await expect(title).toHaveValue(unsavedTitle);

    await page.getByRole("treegrid", { name: "主導航" }).getByRole("row", { name: "投遞記錄", exact: true }).click();
    const confirmation = page.getByRole("alertdialog", { name: "放棄尚未保存的修改？", exact: true });
    await expect(confirmation).toBeVisible();
    await confirmation.getByRole("button", { name: "繼續編輯", exact: true }).click();
  } finally {
    releaseFirstWrite();
    await page.unroute("**/api/settings");
    const latest = await page.request.get("/api/settings").then((response) => response.json());
    const restored = await page.request.put("/api/settings", {
      data: { ...initial.settings, revision: latest.revision },
    });
    expect(restored.ok()).toBe(true);
  }
});
