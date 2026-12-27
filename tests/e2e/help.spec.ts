import { expect, signIn, test } from "./fixtures";

const EMAIL = "Trackmarg@gmail.com";

/** Customers can find support before signing in, and from the gear menu and Settings after. */
test("Help & Support shows the email, hours and address, signed in or not", async ({ page, yard }) => {
  await page.goto("/login");
  const link = page.getByRole("link", { name: /24\/7 support/ });
  await link.scrollIntoViewIfNeeded();
  await page.screenshot({ path: test.info().outputPath("login.png") });
  await link.click();
  await page.waitForURL(/\/help/);
  const main = page.getByRole("main");
  for (const text of [EMAIL, "24/7, every day", "Pune, Maharashtra"]) await expect(main).toContainText(text);
  await expect(page.getByRole("link", { name: EMAIL })).toHaveAttribute("href", /^mailto:Trackmarg@gmail\.com/);
  await page.screenshot({ path: test.info().outputPath("help.png") });
  await page.getByRole("button", { name: "Back" }).click();
  await page.waitForURL(/\/login/);

  await page.goto("/operator-login");
  await expect(page.getByRole("link", { name: /24\/7 support/ })).toBeVisible();

  await signIn(page, yard);
  await page.getByRole("button", { name: "Backup, restore and settings" }).click();
  await page.getByRole("menuitem", { name: "Help & Support" }).click();
  await page.waitForURL(/\/help/);
  await page.goto("/settings");
  await expect(page.getByRole("main").getByRole("link", { name: EMAIL })).toBeVisible();

  // A free business is told to upgrade, and how.
  await page.goto("/settings/bill-themes");
  await page.getByRole("button", { name: /Banner/ }).click();
  await expect(page.getByText("Please upgrade your plan to use this theme.")).toBeVisible();
  await page.getByRole("button", { name: "Upgrade to save" }).click();
  await expect(page.getByRole("dialog")).toContainText("Please upgrade your plan");
  await expect(page.getByRole("dialog").getByRole("link", { name: EMAIL })).toBeVisible();
  await page.waitForTimeout(400);
  await page.screenshot({ path: test.info().outputPath("upgrade.png") });
});
