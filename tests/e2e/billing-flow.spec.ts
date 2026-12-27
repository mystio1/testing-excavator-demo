import type { Page } from "@playwright/test";
import { expect, signIn, test, withDb, type Yard } from "./fixtures";
import { makePng } from "../tenant-misc/image-fixtures";

/** Work log -> customer signs -> draft -> issue -> payment -> receipt -> cancel, and the Bill Themes
 * page, by tapping through the real screens on the narrowest phone we support. */

test.use({ viewport: { width: 360, height: 760 }, actionTimeout: 15_000 });

const call = async (page: Page, path: string, method: string, data?: unknown) => {
  const res = await page.request.fetch(path, { method, data, headers: { origin: new URL(page.url()).origin } });
  expect(res.ok(), `${method} ${path}: ${await res.text()}`).toBe(true);
  return res.json();
};
const fitsScreen = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);

/** The yard's own clean-up does not know about bills. */
const removeBilling = (yard: Yard) =>
  withDb(async (c) => {
    const id = [yard.businessId];
    await c.query(`DELETE FROM "Payment" WHERE "businessId" = $1`, id);
    await c.query(`DELETE FROM "BillItem" WHERE "billId" IN (SELECT "id" FROM "Bill" WHERE "businessId" = $1)`, id);
    for (const table of ["Quotation", "Bill", "WorkAttachment", "BillNumberSequence", "IdempotencyKey", "TaxRate"]) {
      await c.query(`DELETE FROM "${table}" WHERE "businessId" = $1`, id);
    }
  });

async function draw(page: Page, name: string) {
  const pad = page.getByRole("img", { name });
  await pad.scrollIntoViewIfNeeded();
  const box = (await pad.boundingBox())!;
  await page.mouse.move(box.x + 30, box.y + 40);
  await page.mouse.down();
  await page.mouse.move(box.x + 120, box.y + 60, { steps: 6 });
  await page.mouse.up();
}

test.afterEach(async ({ yard }) => removeBilling(yard));

test("a day's work becomes a signed slip, a bill, a payment with a receipt, and can be cancelled", async ({ page, yard }) => {
  test.setTimeout(180_000);
  await signIn(page, yard);
  await call(page, `/api/excavators/${yard.machineId}/start-work`, "POST", {
    customerId: yard.customerId, siteName: "Ring Road", startDate: "2026-10-05", startHourMeter: 1200, attachment: "Bucket", meterCorrected: true,
  });
  const session = await withDb(async (c) => (await c.query(`SELECT "id" FROM "WorkSession" WHERE "businessId" = $1`, [yard.businessId])).rows[0].id as string);
  await call(page, `/api/excavators/${yard.machineId}/stop-work`, "POST", { workSessionId: session, endDate: "2026-10-05", endHourMeter: 1208 });

  await page.goto(`/excavators/detail/slip?id=${session}`);
  await page.getByLabel("Name of the person signing").fill("Site engineer");
  await draw(page, "The customer signs here");
  await page.getByRole("button", { name: "Save signature" }).click();
  await expect(page.getByText(/Site engineer/).first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Save signature" })).toBeHidden();
  await fitsScreen(page);

  await page.goto("/bills/new");
  await page.getByLabel("Customer", { exact: true }).selectOption(yard.customerId);
  await page.getByRole("button", { name: "Next" }).click();
  await page.getByRole("checkbox").first().check();
  await page.getByLabel(/Rate per hour/).fill("1500");
  await fitsScreen(page);
  await page.getByRole("button", { name: "Save as Draft" }).click();

  await page.waitForURL(/\/bills\/detail/);
  await page.getByRole("button", { name: "Issue bill" }).click();
  await expect(page.getByRole("heading", { name: "NG-0001" })).toBeVisible();
  await expect(page.getByText("₹12,000").first()).toBeVisible(); // 8 h x 1500

  await page.getByRole("button", { name: "Mark as Paid" }).click();
  await page.getByLabel("Amount").fill("5000");
  await page.getByRole("button", { name: "Save Payment" }).click();
  await expect(page.getByText("₹7,000").first()).toBeVisible();
  await fitsScreen(page);

  const billUrl = page.url();
  await page.getByRole("button", { name: /Receipt for payment/ }).or(page.getByRole("link", { name: /Receipt for payment/ })).first().click();
  await page.waitForURL(/\/bills\/receipt/);
  await expect(page.locator("[data-bill-doc]").first()).toContainText("5,000");
  await fitsScreen(page);

  await page.goto(billUrl);
  const cancel = async () => {
    await page.getByRole("button", { name: "Cancel bill" }).click();
    await page.getByLabel("Reason").fill("Wrong rate");
    await page.getByRole("dialog").getByRole("button", { name: "Cancel bill" }).click();
  };
  await cancel();
  await expect(page.getByText(/has payments/)).toBeVisible();
  const { id } = await withDb(async (c) => (await c.query(`SELECT "id", "billId" FROM "Payment" WHERE "businessId" = $1`, [yard.businessId])).rows[0]);
  await call(page, `/api/bills/${new URL(billUrl).searchParams.get("id")}/payments/${id}`, "DELETE");
  await page.goto(billUrl);
  await cancel();
  await expect(page.getByText(/^Cancelled on/).first()).toBeVisible();

  // The work is free again.
  await page.goto("/bills/new");
  await page.getByLabel("Customer", { exact: true }).selectOption(yard.customerId);
  await page.getByRole("button", { name: "Next" }).click();
  await expect(page.getByText(/8 hrs/).first()).toBeVisible();
});

test("a quotation becomes a draft bill", async ({ page, yard }) => {
  test.setTimeout(120_000);
  await signIn(page, yard);
  await page.goto("/bills/quotations/edit");
  await page.getByLabel("Customer", { exact: true }).selectOption(yard.customerId);
  await page.getByLabel("Description").first().fill("Trenching");
  await page.getByLabel("Quantity").first().fill("2");
  await page.getByLabel("Rate", { exact: true }).first().fill("9000");
  await page.getByRole("button", { name: "Save Quotation" }).click();
  await page.waitForURL(/\/bills\/quotations\/detail/);
  await expect(page.locator("[data-bill-doc]").first()).toContainText("QT-0001");
  await fitsScreen(page);
  await page.getByRole("button", { name: /bill/i }).last().click();
  await page.waitForURL(/\/bills\/detail/);
  await expect(page.getByRole("button", { name: "Issue bill" })).toBeVisible();
  await expect(page.getByText("₹18,000").first()).toBeVisible();
});

test("Bill Themes: try premium, save a free look with a drawn signature, undo, reset, and the bill keeps its own", async ({ page, yard }) => {
  test.setTimeout(120_000);
  await signIn(page, yard);
  await page.goto("/settings/bill-themes");
  await page.getByRole("button", { name: /Banner/ }).click();
  await expect(page.getByText("Preview", { exact: true }).last()).toBeAttached();
  await page.getByRole("button", { name: "Upgrade to save" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");

  await page.getByRole("button", { name: "Undo changes" }).click();
  await page.getByRole("button", { name: /Ledger/ }).click();
  await page.getByRole("button", { name: /^Draw/ }).click();
  await draw(page, "Draw the signature here");
  await expect(page.getByText("You have unsaved changes.")).toBeVisible();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Saved. New bills will use this look.")).toBeVisible();
  const saved = await withDb(async (c) => (await c.query(`SELECT "billBranding", "signatureUrl" FROM "Business" WHERE "id" = $1`, [yard.businessId])).rows[0]);
  expect(saved.billBranding).toMatchObject({ themeId: "ledger", signatureType: "draw" });
  expect(saved.signatureUrl).toMatch(/^data:image\/png/);

  // Leaving with unsaved changes asks first.
  await page.getByRole("button", { name: /Compact/ }).click();
  let asked = "";
  page.once("dialog", (d) => { asked = d.type(); void d.dismiss(); });
  await page.getByRole("link", { name: "Home" }).click();
  await expect.poll(() => asked).toBe("confirm");
  expect(page.url()).toContain("/settings/bill-themes");
  await page.getByRole("button", { name: "Undo changes" }).click();

  // A new bill uses the saved look, and Change theme changes this bill only.
  const { bill } = await call(page, "/api/bills/summary", "POST", {
    customerId: yard.customerId, billDate: "2026-10-08", billType: "NON_GST",
    items: [{ excavatorId: yard.machineId, siteName: "Site", attachment: "Bucket", fromDate: "2026-10-01", toDate: "2026-10-01", hours: 8, ratePerHour: 1500 }],
  });
  await page.goto(`/bills/detail?id=${bill.id}`);
  await expect(page.locator(".bt-ledger").first()).toBeVisible();
  await page.getByRole("button", { name: "Change theme" }).click();
  await page.getByRole("dialog").getByRole("button", { name: /Clean/ }).click();
  await page.getByRole("button", { name: "This bill only" }).click();
  await expect(page.locator(".bt-clean").first()).toBeVisible();
  await fitsScreen(page);
  const after = await withDb(async (c) => (await c.query(`SELECT "billBranding" FROM "Business" WHERE "id" = $1`, [yard.businessId])).rows[0]);
  expect(after.billBranding.themeId).toBe("ledger");
});

test("the payment QR goes on the bills chosen in Settings, and one tick marks a bill fully paid with a note", async ({ page, yard }) => {
  test.setTimeout(180_000);
  await signIn(page, yard);
  await page.goto("/settings");
  await expect(page.getByRole("checkbox", { name: "Non-GST bills", exact: true })).toBeDisabled();
  await page.getByRole("group", { name: "QR code picture" }).locator("input[type=file]").setInputFiles({ name: "qr.png", mimeType: "image/png", buffer: makePng(200, 200) });
  await page.getByRole("checkbox", { name: "Non-GST bills", exact: true }).check();
  await page.getByRole("button", { name: "Save QR Code" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Saved." })).toBeVisible();
  await fitsScreen(page);

  await page.goto(`/bills/new/direct?customerId=${yard.customerId}`);
  const tick = page.getByRole("checkbox", { name: "Add my QR code" });
  await expect(tick).toBeChecked();
  await page.getByRole("button", { name: "GST Bill", exact: true }).click();
  await expect(tick).not.toBeChecked();
  await page.getByRole("button", { name: "Non-GST", exact: true }).click();
  await expect(tick).toBeChecked();
  await fitsScreen(page);

  const { bill } = await call(page, "/api/bills/direct", "POST", {
    customerId: yard.customerId, excavatorId: yard.machineId, billDate: "2026-10-05", fromDate: "2026-10-05", toDate: "2026-10-05",
    bucketHours: 8, bucketRate: 1000, breakerHours: 0, breakerRate: 0, billType: "NON_GST",
  });
  await page.goto(`/bills/detail?id=${bill.id}`);
  await expect(page.getByRole("img", { name: "Payment QR code" }).first()).toBeAttached();
  await page.getByRole("button", { name: "Mark as Paid" }).click();
  const full = page.getByRole("checkbox", { name: /Full payment/ });
  await expect(full).toBeChecked();
  await page.getByLabel("Amount").fill("3000");
  await expect(full).not.toBeChecked();
  await expect(page.getByText("₹5,000 will still be pending.")).toBeVisible();
  await full.check();
  await expect(page.getByLabel("Amount")).toHaveValue("8000");
  await page.getByLabel("Note (Optional)").fill("Received in HDFC Bank A/c");
  await page.getByRole("button", { name: "Save Payment" }).click();
  await expect(page.getByText("Paid in full")).toBeVisible();
  await expect(page.getByText("Received in HDFC Bank A/c")).toBeVisible();
  await expect(page.getByRole("button", { name: "Mark as Paid" })).toBeHidden();
});

test("a finished site can still be picked, and a service and a replacement can be corrected", async ({ page, yard }) => {
  test.setTimeout(180_000);
  await signIn(page, yard);
  await withDb(async (c) => {
    for (const [name, status] of [["Ramwadi", "ACTIVE"], ["Samrat Gore Bjs", "ACTIVE"], ["Lohegaon", "ON_HOLD"], ["Pradip Kand Crusher", "COMPLETED"]]) {
      await c.query(`INSERT INTO "Site" ("id", "businessId", "name", "status") VALUES (gen_random_uuid()::text, $1, $2, $3)`, [yard.businessId, name, status]);
    }
  });
  await page.goto(`/excavators/detail?id=${yard.machineId}`);
  await page.getByRole("button", { name: "Set", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Set Site Location" });
  await expect(dialog.getByRole("button", { name: "Save Site" })).toBeDisabled();
  await dialog.getByRole("combobox").click();
  const done = page.getByRole("option", { name: "Pradip Kand Crusher" });
  await expect(done.getByText("Pradip Kand Crusher")).toHaveCSS("text-decoration-line", "line-through");
  await expect(page.getByRole("option", { name: "Ramwadi" }).getByText("Ramwadi")).toHaveCSS("text-decoration-line", "none");
  await done.click();
  await dialog.getByRole("button", { name: "Save Site" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("paragraph").filter({ hasText: /^Pradip Kand Crusher$/ })).toBeVisible();

  const items = await withDb(async (c) => {
    const add = async (name: string) =>
      (await c.query(`INSERT INTO "ServiceItem" ("id", "businessId", "name", "category") VALUES (gen_random_uuid()::text, $1, $2, 'Engine') RETURNING "id"`, [yard.businessId, name])).rows[0].id;
    return [await add("E2E Oil"), await add("E2E Belt")];
  });
  await call(page, `/api/excavators/${yard.machineId}/service-records`, "POST", {
    serviceDate: "2026-10-05", hourMeterAtService: 1200,
    items: [{ serviceItemId: items[0], action: "Serviced", cost: 100 }, { serviceItemId: items[1], action: "Replaced", cost: 50, brand: "Gates" }],
  });
  await page.goto(`/excavators/detail?id=${yard.machineId}`);
  await page.getByRole("tab", { name: "Service", exact: true }).click();
  await page.getByRole("tab", { name: "Replacement (1)" }).click();
  await fitsScreen(page);
  await page.getByRole("button", { name: /^Edit E2E Belt/ }).click();
  await page.getByLabel("Cost").fill("80");
  await page.getByLabel("Brand (Optional)").fill("Bosch");
  await page.getByRole("button", { name: "Save Changes" }).click();
  await expect(page.getByRole("dialog")).toBeHidden();
  await expect(page.getByText("Bosch")).toBeVisible();

  await page.getByRole("tab", { name: "Service (1)" }).click();
  await expect(page.getByText("₹180").first()).toBeVisible();
  await page.getByRole("button", { name: /^Edit General Maintenance/ }).click();
  await page.getByLabel("Service notes (Optional)").fill("Done at yard");
  await fitsScreen(page);
  await page.getByRole("button", { name: "Save Changes" }).click();
  await expect(page.getByRole("dialog")).toBeHidden();
  await page.getByText("General Maintenance / Part Replacement").last().click();
  await expect(page.getByText("Done at yard")).toBeVisible();

  // A later service that skips the belt must not hide when it was last replaced.
  await call(page, `/api/excavators/${yard.machineId}/service-records`, "POST", {
    serviceDate: "2026-11-05", hourMeterAtService: 1300,
    items: [{ serviceItemId: items[0], action: "Changed", cost: 0 }, { serviceItemId: items[1], action: "Not Done", cost: 0 }],
  });
  await page.goto(`/excavators/detail?id=${yard.machineId}`);
  await page.getByRole("tab", { name: "Service", exact: true }).click();
  await expect(page.getByRole("link", { name: "E2E Belt" })).toContainText("Replaced · 5 Oct 2026");
  await page.getByRole("button", { name: "Search Part Service" }).click();
  const search = page.getByRole("search", { name: "Search part service" });
  await search.getByLabel("Part name or brand").fill("e2e");
  await expect(search.getByRole("listitem")).toHaveCount(2);
  await expect(search.getByRole("listitem").first()).toContainText("Changed on 5 Nov 2026 at 1,300 hrs");
  await search.getByLabel("Part name or brand").fill("bosch");
  await expect(search.getByRole("listitem")).toHaveCount(1);
  await expect(search.getByRole("listitem")).toContainText("Replaced on 5 Oct 2026 at 1,200 hrs");
  await expect(search.getByRole("listitem")).toContainText("100 hrs run since then");
  await search.getByRole("button", { name: "Clear" }).click();
  await search.getByLabel("Work Done").selectOption("Serviced");
  await expect(search.getByRole("listitem")).toContainText("E2E Oil");
  await search.getByLabel("From Date").fill("2026-11-01");
  await expect(search.getByRole("status")).toHaveText("No part matches this search.");
  await fitsScreen(page);
});
