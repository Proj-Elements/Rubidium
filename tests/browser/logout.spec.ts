import { expect, test } from "@playwright/test";

test("logout is accessible on desktop and mobile with explicit confirmation", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 1024, height: 700 });
  await page.goto("/");
  await page.getByLabel("访问密码").fill("browser-regression-password");
  await page.getByRole("button", { name: "进入工作空间" }).click();

  const logout = page.getByRole("button", { name: "退出登录", exact: true });
  await expect(logout).toBeVisible();

  await page.setViewportSize({ width: 568, height: 320 });
  await page.getByRole("button", { name: "打开导航" }).click();
  const mobileNavigation = page.locator(".sidebar__mobile-dialog");
  await expect(mobileNavigation).toBeVisible();
  const mobileLogout = mobileNavigation.getByRole("button", { name: "退出登录", exact: true });
  await mobileLogout.scrollIntoViewIfNeeded();
  await expect(mobileLogout).toBeVisible();
  await page.mouse.click(520, 160);
  await expect(mobileNavigation).toBeHidden();

  await page.setViewportSize({ width: 1024, height: 700 });
  await logout.click();
  await expect(page.getByRole("alertdialog")).toBeVisible();
  await page.getByRole("button", { name: "取消" }).click();
  await expect(page.getByRole("alertdialog")).toBeHidden();

  await logout.click();
  await page.getByRole("alertdialog").getByRole("button", { name: "退出登录", exact: true }).click();
  await expect(page.getByRole("heading", { name: "登录工作空间" })).toBeVisible();
});
