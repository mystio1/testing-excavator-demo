import fs from "node:fs";
import { expect, signIn, test, withDb } from "./fixtures";

/** The gear in the header: make a backup, change something, restore the file. */

const customers = (businessId: string) =>
  withDb(async (c) => (await c.query(`SELECT "name" FROM "Customer" WHERE "businessId" = $1 ORDER BY 1`, [businessId])).rows.map((r) => r.name as string));

test("a backup bigger than 10 MB can be saved and restored from the gear menu", async ({ page, yard }) => {
  test.setTimeout(120_000);
  // Next.js cuts bodies short at 10 MB unless next.config.ts raises the limit.
  await withDb((c) =>
    c.query(`UPDATE "Business" SET "logoLeftUrl" = 'data:image/png;base64,' || repeat('A', 12 * 1024 * 1024) WHERE "id" = $1`, [yard.businessId]),
  );
  await signIn(page, yard);
  const gear = page.getByRole("button", { name: "Backup, restore and settings" });

  await gear.click();
  await expect(page.getByRole("menuitem", { name: "Settings" })).toBeVisible();
  await page.screenshot({ path: test.info().outputPath("menu.png") });
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("menuitem", { name: "Backup Data" }).click()]);
  expect(download.suggestedFilename()).toMatch(/^trackmarg-backup-.+\.json$/);
  const file = test.info().outputPath("backup.json");
  await download.saveAs(file);
  expect(fs.statSync(file).size).toBeGreaterThan(11 * 1024 * 1024);

  await withDb((c) => c.query(`UPDATE "Customer" SET "name" = 'Changed by mistake' WHERE "id" = $1`, [yard.customerId]));

  await gear.click();
  await page.getByRole("menuitem", { name: "Restore Data" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Backup file").setInputFiles({ name: "notes.json", mimeType: "application/json", buffer: Buffer.from("{}") });
  await expect(dialog.getByRole("alert")).toHaveText("This is not a TrackMarg backup file.");

  await dialog.getByLabel("Backup file").setInputFiles(file);
  const restore = dialog.getByRole("button", { name: "Restore", exact: true });
  await expect(restore).toBeDisabled();
  await dialog.getByRole("checkbox").check();
  await page.screenshot({ path: test.info().outputPath("restore.png") });
  await restore.click();
  await expect(dialog.getByRole("status")).toBeVisible({ timeout: 60_000 });
  expect(await customers(yard.businessId)).toEqual([yard.customerName]);

  await dialog.getByRole("button", { name: "OK" }).click();
  await expect(gear).toBeVisible();
  await gear.click();
  await page.getByRole("menuitem", { name: "Settings" }).click();
  await page.waitForURL("**/settings");

  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/dashboard");
  await expect(page.getByText("Collection Summary")).toBeVisible();
  await gear.click();
  await page.screenshot({ path: test.info().outputPath("desktop.png"), fullPage: true });
});
