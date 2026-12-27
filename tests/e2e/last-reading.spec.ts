import bcrypt from "bcryptjs";
import type { Page } from "@playwright/test";
import { expect, signIn, test, withDb } from "./fixtures";

/** Entering readings one after another without leaving the page: each start is the last ending. */

test.use({ viewport: { width: 360, height: 760 }, actionTimeout: 15_000 });

const headers = (page: Page) => ({ origin: new URL(page.url()).origin });
const pickBucket = async (page: Page) => {
  await page.getByRole("dialog").getByRole("button", { name: "Bucket", exact: true }).click();
};
const shot = (page: Page, name: string) =>
  process.env.SHOTS ? page.screenshot({ path: `${process.env.SHOTS}/${name}.png` }) : undefined;

// The yard is shared with the tests before this one, which may have moved its meter or left a job.
test.beforeEach(({ yard }) =>
  withDb(async (c) => {
    await c.query(`UPDATE "WorkSession" SET "status" = 'COMPLETED' WHERE "businessId" = $1 AND "status" = 'ACTIVE'`, [yard.businessId]);
    await c.query(`UPDATE "Excavator" SET "currentHourMeter" = 1200, "status" = 'IDLE' WHERE "id" = $1`, [yard.machineId]);
  }),
);

test("the owner's next entry starts at the last ending reading, unless the meter really differs", async ({ page, yard }) => {
  await signIn(page, yard);
  const started = await page.request.post(`/api/excavators/${yard.machineId}/start-work`, {
    headers: headers(page),
    data: { customerId: yard.customerId, siteName: "Ring Road", startDate: "2026-10-01", startHourMeter: 1200, attachment: "Bucket" },
  });
  expect(started.ok(), await started.text()).toBe(true);
  await page.goto(`/excavators/detail?id=${yard.machineId}`);

  const start = page.locator('[data-agent-id="reading-startHourMeter"]');
  const open = () => page.locator('[data-agent-id="add-reading-trigger"]').click();
  const save = async (date: string, end: string) => {
    await page.locator('[data-agent-id="date"]').fill(date);
    await page.locator('[data-agent-id="endHourMeter"]').fill(end);
    await pickBucket(page);
    await page.locator('[data-agent-id="add-reading-submit"]').click();
    await expect(page.getByRole("dialog")).toBeHidden();
  };
  await open();
  await expect(start).toHaveValue("1200");
  await expect(start).not.toBeEditable();
  await save("2026-10-02", "1208.55");

  await open();
  await expect(start).toHaveValue("1208.55");
  await expect(page.locator('[data-agent-id="endHourMeter"]')).toHaveValue("");
  await shot(page, "owner-add");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  await save("2026-10-05", "1215");

  // A missed day goes on from the day before it, not from the newest one.
  await open();
  await expect(start).toHaveValue("1215");
  await page.locator('[data-agent-id="date"]').fill("2026-10-03");
  await expect(start).toHaveValue("1208.55");
  await page.locator('[data-agent-id="date"]').fill("2026-10-06");
  await page.getByRole("checkbox", { name: "The meter shows a different start reading" }).check();
  await start.fill("1217");
  // Scrolling over the box must not change the number.
  await start.hover();
  await page.mouse.wheel(0, 200);
  await expect(start).toHaveValue("1217");
  await save("2026-10-06", "1220");
  await open();
  await expect(start).toHaveValue("1220");
  await expect(start).not.toBeEditable();
});

test("the operator's next job starts where the one waiting for approval ended", async ({ page, yard }) => {
  await withDb(async (c) => {
    await c.query(`UPDATE "Operator" SET "canLogin" = true, "pinHash" = $1, "mobile" = $2 WHERE "id" = $3`, [await bcrypt.hash("4826", 10), `9${String(Date.now()).slice(-9)}`, yard.operatorId]);
  });
  const mobile = await withDb(async (c) => (await c.query(`SELECT "mobile" FROM "Operator" WHERE "id" = $1`, [yard.operatorId])).rows[0].mobile as string);
  await page.goto("/login");
  const login = await page.request.post("/api/auth/operator-login", { headers: headers(page), data: { mobile, pin: "4826" } });
  expect(login.ok(), await login.text()).toBe(true);
  await page.goto("/operator");

  const start = page.getByRole("dialog").locator("#startHourMeter");
  await page.getByRole("button", { name: "Start Work" }).click();
  await expect(start).toHaveValue("1200");
  await expect(start).not.toBeEditable();
  await pickBucket(page);
  await page.getByRole("dialog").locator("#dieselLiters").fill("40");
  await page.getByRole("dialog").getByRole("button", { name: "Start Work" }).click();
  await expect(page.getByRole("dialog")).toBeHidden();

  // Ending shows the tool without letting it change, and the diesel from the start, to correct.
  await page.getByRole("button", { name: "End Work" }).click();
  const ending = page.getByRole("dialog");
  await expect(ending.getByText("Bucket", { exact: true })).toBeVisible();
  await expect(ending.getByRole("button", { name: /Bucket|Breaker|Chaining/ })).toHaveCount(0);
  await expect(ending.locator('[name="dieselLiters"]')).toHaveValue("40");
  await ending.locator('[name="dieselLiters"]').fill("45.5");
  await ending.locator('[name="notes"]').fill("Two cans");
  await shot(page, "operator-end");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  await page.getByRole("dialog").locator('[name="endHourMeter"]').fill("1207.5");
  await page.getByRole("button", { name: "Submit for Approval" }).click();
  await expect(page.getByRole("dialog")).toBeHidden();

  await expect(page.getByText(/45\.5 L/)).toBeVisible();
  await expect(page.getByText("Two cans")).toBeVisible();

  await page.getByRole("button", { name: "Diesel Only" }).click();
  await expect(page.getByRole("dialog").getByRole("button", { name: /Bucket|Breaker|Chaining/ })).toHaveCount(0);
  await page.keyboard.press("Escape");

  await page.getByRole("button", { name: "Start Work" }).click();
  await expect(start).toHaveValue("1207.5");
  await shot(page, "operator-start");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
});
