import { expect, test } from "@playwright/test";

test("delivery status filter selects and filters deliveries cleanly", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/");
  await page.getByLabel("访问密码").fill("browser-regression-password");
  await page.getByRole("button", { name: "进入工作空间" }).click();
  await page.goto("/deliveries");

  const search = page.getByRole("searchbox", { name: "搜索记录" });
  const filter = page.getByRole("button", { name: /全部记录/ });
  await expect(search).toBeVisible();
  await expect(filter).toBeVisible();

  await filter.click();
  const popover = page.locator(".select__popover:visible");
  await expect(popover).toBeVisible();
  await page.getByRole("option", { name: "待投递", exact: true }).click();
  await expect(page.getByRole("button", { name: /待投递/ })).toBeVisible();
  await expect(page).toHaveURL(/status=pending/);
});
