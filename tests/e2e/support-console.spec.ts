import { expect, test, withDb } from "./fixtures";

// Only against a server started for this test, with its own database: it locks the console.
const PASSWORD = process.env.E2E_SUPPORT_PASSWORD;
test.skip(!PASSWORD, "set E2E_SUPPORT_PASSWORD to the SUPPORT_ACCESS_PASSWORD of a throwaway server");

const unlock = () => withDb((c) => c.query(`DELETE FROM "RateLimitBucket" WHERE "key" LIKE 'support-console:%'`));
test.beforeEach(unlock);
test.afterEach(unlock);

test("a deleted account moves to Deleted, shows the days left, and can be restored", async ({ page, yard }) => {
  const { name, code } = await withDb(async (c) => (await c.query(`SELECT "name","code" FROM "Business" WHERE "id" = $1`, [yard.businessId])).rows[0]);
  await page.goto("/support");
  await page.getByLabel("Support Password").fill(PASSWORD!);
  await page.getByRole("button", { name: "Log In" }).click();
  await page.getByLabel("Search businesses").fill(code);

  const dialog = page.getByRole("dialog");
  const confirm = async (button: string) => {
    await dialog.getByLabel("Reason (recorded in the audit log)").fill("asked by the owner");
    await dialog.getByLabel(/^Type/).fill(code);
    await page.waitForTimeout(300);
    await page.screenshot({ path: test.info().outputPath(`${button}.png`) });
    await dialog.getByRole("button", { name: button }).click();
    await expect(dialog).toHaveCount(0);
  };
  await page.getByRole("button", { name: "Delete business" }).click();
  await confirm("Confirm deletion");
  await expect(page.getByText("No businesses match your search.")).toBeVisible();
  await page.getByRole("button", { name: /^Deleted/ }).click();
  await expect(page.getByText(name)).toBeVisible();
  await expect(page.getByText(/^15 days left to restore/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Access Admin" })).toHaveCount(0);
  await page.waitForTimeout(300);
  await page.screenshot({ path: test.info().outputPath("deleted.png") });

  await page.getByRole("button", { name: "Restore business" }).click();
  await confirm("Confirm restore");
  await page.getByRole("button", { name: /^Active/ }).click();
  await expect(page.getByText(name)).toBeVisible();
  await expect(page.getByRole("button", { name: "Access Admin" })).toBeVisible();
});

test("three wrong passwords lock the console, also for the right one", async ({ page }) => {
  await page.goto("/support");
  const password = page.getByLabel("Support Password");
  const go = page.getByRole("button", { name: "Log In" });
  for (const message of ["2 tries left", "1 try left", "locked after 3 wrong passwords"]) {
    await password.fill("wrong");
    await go.click();
    await expect(page.getByRole("alert").filter({ hasText: message })).toBeVisible();
  }
  await password.fill(PASSWORD!);
  await go.click();
  await expect(page.getByRole("alert").filter({ hasText: "try again in 60 minutes" })).toBeVisible();
  await page.screenshot({ path: test.info().outputPath("locked.png") });
});
