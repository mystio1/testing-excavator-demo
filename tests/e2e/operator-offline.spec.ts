import bcrypt from "bcryptjs";
import type { Page } from "@playwright/test";
import { expect, test, withDb, type Yard } from "./fixtures";

/** An operator with no network can still record work. It waits on the phone, and is sent when the network is back. */
const PIN = "4826";

async function operatorSignIn(page: Page, yard: Yard) {
  const mobile = `9${String(Date.now()).slice(-9)}`;
  const pinHash = await bcrypt.hash(PIN, 10);
  await withDb((c) =>
    c.query(`UPDATE "Operator" SET "mobile" = $2, "pinHash" = $3, "canLogin" = true WHERE "id" = $1`, [yard.operatorId, mobile, pinHash]),
  );
  await page.goto("/operator-login");
  await page.getByLabel("Mobile Number").fill(mobile);
  await page.getByLabel("PIN").fill(PIN);
  await page.getByRole("button", { name: "Log In" }).click();
  await expect(page.getByRole("heading", { name: yard.machineName })).toBeVisible({ timeout: 30_000 });
}
const requests = (yard: Yard) =>
  withDb(async (c) =>
    (await c.query(`SELECT "status","startHourMeter","endHourMeter" FROM "OperatorWorkRequest" WHERE "businessId" = $1 ORDER BY "startHourMeter"`, [yard.businessId])).rows,
  );
const clearWork = (yard: Yard) =>
  withDb(async (c) => {
    await c.query(`DELETE FROM "OperatorWorkRequest" WHERE "businessId" = $1`, [yard.businessId]);
    await c.query(`UPDATE "Excavator" SET "currentHourMeter" = 1200, "status" = 'IDLE' WHERE "id" = $1`, [yard.machineId]);
  });

const dialog = (page: Page) => page.getByRole("dialog");
async function startWork(page: Page) {
  await page.getByRole("button", { name: "Start Work" }).click();
  await dialog(page).getByRole("button", { name: "Bucket", exact: true }).click();
  await dialog(page).getByRole("button", { name: "Start Work" }).click();
  await expect(dialog(page)).toHaveCount(0);
}
async function endWork(page: Page, reading: string) {
  await page.getByRole("button", { name: "End Work" }).click();
  await dialog(page).getByLabel("Ending Hour Meter").fill(reading);
  await dialog(page).getByRole("button", { name: "Submit for Approval" }).click();
}
const shot = async (page: Page, name: string) => {
  await page.waitForTimeout(400);
  await page.screenshot({ path: test.info().outputPath(`${name}.png`), fullPage: true });
};

test.beforeEach(async ({ page, yard }) => {
  await clearWork(yard);
  await operatorSignIn(page, yard);
});

test("work done without a network is saved, then sent for approval by itself", async ({ page, context, yard }) => {
  await context.setOffline(true);
  await startWork(page);
  await expect(page.getByRole("heading", { name: "Work saved on this phone" })).toBeVisible();
  await expect(page.getByText("You started this job")).toBeVisible();
  await expect(page.getByText("Waiting for network", { exact: true })).toBeVisible();

  // A wrong reading is stopped here, not hours later.
  await endWork(page, "1190");
  await expect(dialog(page).getByText("Ending reading must be more than the starting reading.")).toBeVisible();
  await dialog(page).getByLabel("Ending Hour Meter").fill("1208.5");
  await dialog(page).getByRole("button", { name: "Submit for Approval" }).click();
  await expect(dialog(page)).toHaveCount(0);
  await expect(page.getByText("Work ended. Saved on this phone")).toBeVisible();

  // The next job goes on from the reading that has not been sent yet.
  await page.getByRole("button", { name: "Start Work" }).click();
  await expect(dialog(page).getByLabel("Starting Hour Meter")).toHaveValue("1208.5");
  await page.keyboard.press("Escape");
  await shot(page, "1-waiting");
  expect(await requests(yard)).toEqual([]);

  await context.setOffline(false);
  await expect(page.getByText("Work sent for approval")).toBeVisible({ timeout: 25_000 });
  await expect(page.getByText("Pending Approval")).toBeVisible();
  await expect(page.getByText("Waiting for network", { exact: true })).toHaveCount(0);
  await shot(page, "2-sent");
  expect(await requests(yard)).toEqual([{ status: "PENDING", startHourMeter: 1200, endHourMeter: 1208.5 }]);
});

test("an answer lost on the way back does not record the work twice", async ({ page, yard }) => {
  let lost = 0;
  await page.route("**/api/operator/work/start", async (route) => {
    if (lost++ > 0) return route.continue();
    await route.fetch(); // the server has it, the phone never hears back
    await route.abort("connectionreset");
  });
  await startWork(page);
  await expect(page.getByText("Work sent to your admin")).toBeVisible({ timeout: 25_000 });
  await expect(page.getByText("In Progress")).toBeVisible();
  expect(lost).toBeGreaterThan(1);
  expect(await requests(yard)).toEqual([{ status: "ACTIVE", startHourMeter: 1200, endHourMeter: null }]);
});

test("work the server refuses stays on the phone with the reason, and can be removed", async ({ page, context, yard }) => {
  await context.setOffline(true);
  await startWork(page);
  await expect(page.getByRole("heading", { name: "Work saved on this phone" })).toBeVisible();
  await withDb((c) => c.query(`UPDATE "Excavator" SET "currentHourMeter" = 1300 WHERE "id" = $1`, [yard.machineId]));
  await context.setOffline(false);
  await expect(page.getByRole("heading", { name: "This work was not accepted" })).toBeVisible({ timeout: 25_000 });
  await expect(page.getByText(/must be 1300/)).toBeVisible();
  await shot(page, "refused");
  page.once("dialog", (d) => void d.accept());
  await page.getByRole("button", { name: "Remove" }).click();
  await expect(page.getByRole("heading", { name: "This work was not accepted" })).toHaveCount(0);
  expect(await requests(yard)).toEqual([]);
});

test("the app opens without the server and keeps the waiting work, in the operator's language", async ({ page, yard }) => {
  await withDb((c) => c.query(`UPDATE "Operator" SET "language" = 'mr' WHERE "id" = $1`, [yard.operatorId]));
  try {
    await page.reload();
    await page.getByRole("button", { name: "काम सुरू करा" }).waitFor();
    // Pages come from the phone (as in the Android app), the server does not answer.
    await page.route("**/api/**", (route) => route.abort("internetdisconnected"));
    await page.reload();
    await page.getByRole("button", { name: "काम सुरू करा" }).click({ timeout: 30_000 });
    await dialog(page).getByRole("button", { name: "बकेट" }).click();
    await dialog(page).getByRole("button", { name: "काम सुरू करा" }).click();
    await expect(page.getByRole("heading", { name: "काम या फोनमध्ये सेव्ह झाले आहे" })).toBeVisible({ timeout: 25_000 });
    await page.goto("/");
    await expect(page).toHaveURL(/\/operator$/, { timeout: 30_000 });
    await expect(page.getByRole("heading", { name: "काम या फोनमध्ये सेव्ह झाले आहे" })).toBeVisible();
    await shot(page, "marathi");
    await page.unroute("**/api/**");
    await expect(page.getByText("काम ऍडमिनला पाठवले")).toBeVisible({ timeout: 25_000 });
    expect(await requests(yard)).toHaveLength(1);
  } finally {
    await withDb((c) => c.query(`UPDATE "Operator" SET "language" = NULL WHERE "id" = $1`, [yard.operatorId]));
  }
});

test("the page itself opens in a browser with no network", async ({ page, context }) => {
  test.skip(!process.env.E2E_BASE_URL, "the saved page is only used by a production build");
  await page.evaluate(() => navigator.serviceWorker.ready);
  await context.setOffline(true);
  await page.reload();
  await expect(page.getByRole("button", { name: "Start Work" })).toBeVisible({ timeout: 30_000 });
  await startWork(page);
  await expect(page.getByRole("heading", { name: "Work saved on this phone" })).toBeVisible();
  await shot(page, "no-network-browser");
});
