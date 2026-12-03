import { expect, test } from "@playwright/test";

test("appearance switches through system, light, and dark while tracking OS changes", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/");
  await page.getByLabel("访问密码").fill("browser-regression-password");
  await page.getByRole("button", { name: "进入工作空间" }).click();

  await expect
    .poll(() => page.evaluate(() => getComputedStyle(document.documentElement).colorScheme))
    .toBe("dark");

  await page.getByRole("button", { name: /外观模式/ }).click();
  await page.getByRole("menuitemradio", { name: "浅色" }).click();
  await expect
    .poll(() => page.evaluate(() => localStorage.getItem("rubidium_theme")))
    .toBe("light");
  await expect
    .poll(() => page.evaluate(() => getComputedStyle(document.documentElement).colorScheme))
    .toBe("light");

  await page.getByRole("button", { name: /外观模式/ }).click();
  await page.getByRole("menuitemradio", { name: "深色" }).click();
  await expect
    .poll(() => page.evaluate(() => getComputedStyle(document.documentElement).colorScheme))
    .toBe("dark");

  await page.getByRole("button", { name: /外观模式/ }).click();
  await page.getByRole("menuitemradio", { name: "跟随系统" }).click();
  await page.reload();
  await expect(page.getByRole("button", { name: "外观模式: 跟随系统" })).toBeVisible();

  await page.emulateMedia({ colorScheme: "light" });
  await expect
    .poll(() => page.evaluate(() => getComputedStyle(document.documentElement).colorScheme))
    .toBe("light");
  await page.emulateMedia({ colorScheme: "dark" });
  await expect
    .poll(() => page.evaluate(() => getComputedStyle(document.documentElement).colorScheme))
    .toBe("dark");
});
