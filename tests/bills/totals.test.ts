import "./pool";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { generateSummaryBillSchema, updateBillSchema } from "@/lib/validation/bill";
import { generateDirectBillSchema } from "@/lib/validation/directBill";
import { billTotalRows, billRows } from "@/lib/bill-layout";
import { getProfitOverview } from "@/lib/services/dashboard";
import { CHECKS } from "../../scripts/lib/integrity-checks.mjs";
import {
  createBill,
  createDirectBill,
  createSummaryBill,
  getBillDetail,
  previewNextNonGstBillNumber,
  toBillPreviewData,
  updateBill,
} from "@/lib/services/bills";
import { cleanupTenant, createTenant, taxOf, type TestTenant } from "../helpers/tenant";
import { billInput, directInput, failed, makeSessions, ok, summaryInput, uniq } from "./helpers";

/**
 * Exact bill arithmetic against the real database: every figure below is
 * worked out by hand in decimal (no float ever involved) and compared as the
 * exact NUMERIC string the database stores.
 */

let t: TestTenant;

beforeAll(async () => {
  t = await createTenant("bill-totals");
});

afterAll(async () => {
  await cleanupTenant(t.businessId);
  await db.$disconnect();
});

const fresh = (id: string) => db.bill.findUniqueOrThrow({ where: { id }, include: { items: true } });
const s = (value: { toString(): string } | null) => (value === null ? null : value.toString());

describe("createBill - exact totals", () => {
  it("sums per-line amounts and charges exactly (hours x rate rounded per line)", async () => {
    // 8 x 1800.50 = 14404.00 ; 4.5 x 1800.50 = 8102.25 ; 18.8 x 1800.50 = 33849.40
    const sessions = await makeSessions(t, [8, 4.5, 18.8]);
    const { bill } = ok(
      await createBill(
        t.businessId,
        t.actor,
        billInput(t, sessions.map((x) => x.id), {
          ratePerHour: 1800.5,
          transportCharges: 100.1,
          fuelCharges: 50.05,
          discount: 10.15,
        }),
      ),
    );
    const row = await fresh(bill.id);
    expect(s(row.subtotal)).toBe("56355.65");
    // taxable = 56355.65 + 100.10 + 50.05 - 10.15 = 56495.65 (NON_GST: no tax)
    expect(s(row.totalAmount)).toBe("56495.65");
    expect(row.cgst).toBeNull();
    expect(row.sgst).toBeNull();
    expect(row.gstPercentage).toBeNull();
    expect(s(row.paidAmount)).toBe("0");
    expect(row.status).toBe("UNPAID");

    const amounts = row.items.map((i) => s(i.amount)).sort();
    expect(amounts).toEqual(["14404", "33849.4", "8102.25"]);
    for (const item of row.items) expect(s(item.ratePerHour)).toBe("1800.5");
  });

  it("bills 18.8 h x 1800.50 as exactly 33849.40 and splits 18% GST to the paisa", async () => {
    const [session] = await makeSessions(t, [18.8]);
    const { bill } = ok(
      await createBill(
        t.businessId,
        t.actor,
        billInput(t, [session.id], {
          ratePerHour: 1800.5,
          billType: "GST",
          taxId: taxOf(t, "gst-18"),
          billNumber: `GST-${uniq()}`,
        }),
      ),
    );
    const row = await fresh(bill.id);
    expect(s(row.items[0].amount)).toBe("33849.4");
    expect(s(row.subtotal)).toBe("33849.4");
    // tax = 33849.40 x 18% = 6092.892 -> 6092.89 ; cgst = 3046.445 -> 3046.45 ; sgst = 3046.44
    expect(s(row.cgst)).toBe("3046.45");
    expect(s(row.sgst)).toBe("3046.44");
    expect(s(row.totalAmount)).toBe("39942.29");
    expect(s(row.gstPercentage)).toBe("18");
  });

  it("odd-paise tax: cgst + sgst equals the tax exactly, and the total is taxable + tax", async () => {
    // 1 h x 100.50 at 5% -> tax 5.025 -> 5.03 ; cgst 2.515 -> 2.52 ; sgst 2.51
    const [session] = await makeSessions(t, [1]);
    const { bill } = ok(
      await createBill(
        t.businessId,
        t.actor,
        billInput(t, [session.id], {
          ratePerHour: 100.5,
          billType: "GST",
          taxId: taxOf(t, "gst-5"),
          billNumber: `GST-${uniq()}`,
        }),
      ),
    );
    const row = await fresh(bill.id);
    expect(s(row.cgst)).toBe("2.52");
    expect(s(row.sgst)).toBe("2.51");
    const tax = row.cgst!.plus(row.sgst!);
    expect(tax.toString()).toBe("5.03");
    expect(row.subtotal.plus(tax).equals(row.totalAmount)).toBe(true);
    expect(s(row.totalAmount)).toBe("105.53");
  });

  it("rounds a half-paisa rate HALF_UP (1.005 -> 1.01), not down like a float", async () => {
    const [session] = await makeSessions(t, [1]);
    const { bill } = ok(await createBill(t.businessId, t.actor, billInput(t, [session.id], { ratePerHour: 1.005 })));
    const row = await fresh(bill.id);
    expect(s(row.items[0].ratePerHour)).toBe("1.01");
    expect(s(row.totalAmount)).toBe("1.01");
  });

  it("is exact for fractional hours that floats cannot represent (0.1 h + 0.2 h)", async () => {
    const sessions = await makeSessions(t, [0.1, 0.2]);
    const { bill } = ok(await createBill(t.businessId, t.actor, billInput(t, sessions.map((x) => x.id), { ratePerHour: 10 })));
    const row = await fresh(bill.id);
    expect(s(row.subtotal)).toBe("3"); // 1.00 + 2.00
    expect(s(row.totalAmount)).toBe("3");
  });

  it("refuses a negative total (discount larger than the work) with a 422-style failure", async () => {
    const [session] = await makeSessions(t, [1]);
    const f = failed(await createBill(t.businessId, t.actor, billInput(t, [session.id], { ratePerHour: 100, discount: 500 })));
    expect(f.code).toBe("VALIDATION_FAILED");
    // Nothing was written and the session is still billable.
    expect(await db.billItem.count({ where: { workSessionId: session.id } })).toBe(0);
  });
});

describe("bill numbers", () => {
  it("hands out Non-GST numbers sequentially, a manual number never advances the sequence", async () => {
    const tenant = await createTenant("bill-numbers");
    try {
      expect(await previewNextNonGstBillNumber(tenant.businessId)).toBe("NG-0001");
      const a = await makeSessions(tenant, [1, 1, 1, 1]);
      const first = ok(await createBill(tenant.businessId, tenant.actor, billInput(tenant, [a[0].id])));
      const second = ok(await createBill(tenant.businessId, tenant.actor, billInput(tenant, [a[1].id])));
      expect([first.bill.billNumber, second.bill.billNumber]).toEqual(["NG-0001", "NG-0002"]);

      const manual = ok(await createBill(tenant.businessId, tenant.actor, billInput(tenant, [a[2].id], { billNumber: "NG-0003" })));
      expect(manual.bill.billNumber).toBe("NG-0003");
      // The sequence did not move, so the next auto number collides with the
      // manual one and is skipped instead of failing forever.
      const next = ok(await createBill(tenant.businessId, tenant.actor, billInput(tenant, [a[3].id])));
      expect(next.bill.billNumber).toBe("NG-0004");
    } finally {
      await cleanupTenant(tenant.businessId);
    }
  });

  it("rejects a manual bill number that is already used with BILL_NUMBER_TAKEN and writes nothing", async () => {
    const number = `MAN-${uniq()}`;
    const [a, b] = await makeSessions(t, [1, 1]);
    ok(await createBill(t.businessId, t.actor, billInput(t, [a.id], { billNumber: number })));
    const before = await db.bill.count({ where: { businessId: t.businessId } });

    const f = failed(await createBill(t.businessId, t.actor, billInput(t, [b.id], { billNumber: number })));
    expect(f.code).toBe("BILL_NUMBER_TAKEN");
    expect(await db.bill.count({ where: { businessId: t.businessId } })).toBe(before);
    expect(await db.billItem.count({ where: { workSessionId: b.id } })).toBe(0);
  });
});

describe("createSummaryBill", () => {
  it("builds a bill from typed-in lines (no work sessions) with exact totals and GST", async () => {
    // line 1: 7.25 x 1234.56 = 8950.56 ; line 2: 3 x 999.99 = 2999.97 ; subtotal 11950.53
    // + transport 250 - discount 0.53 = 12200.00 ; 12% GST = 1464.00 ; total 13664.00
    const input = summaryInput(t, {
      billType: "GST",
      taxId: taxOf(t, "gst-12"),
      billNumber: `GST-${uniq()}`,
      transportCharges: 250,
      discount: 0.53,
      items: [
        { attachment: "Bucket", excavatorId: t.excavatorId, siteName: "Site A", fromDate: "2026-10-01", toDate: "2026-10-02", hours: 7.25, ratePerHour: 1234.56 },
        { excavatorId: t.excavatorId, siteName: "Site B", attachment: "Breaker", fromDate: "2026-10-03", toDate: "2026-10-03", hours: 3, ratePerHour: 999.99 },
      ],
    });
    const { bill } = ok(await createSummaryBill(t.businessId, t.actor, input));
    const row = await fresh(bill.id);
    expect(row.isDirect).toBe(false);
    expect(row.items).toHaveLength(2);
    expect(row.items.every((i) => i.workSessionId === null)).toBe(true);
    expect(row.items.map((i) => s(i.amount)).sort()).toEqual(["2999.97", "8950.56"]);
    expect(s(row.subtotal)).toBe("11950.53");
    expect(s(row.cgst)).toBe("732");
    expect(s(row.sgst)).toBe("732");
    expect(s(row.totalAmount)).toBe("13664");
  });

  it("nets diesel the customer supplied off the total, after tax", async () => {
    // 10 x 1000 = 10000 subtotal, 18% GST = 1800, less 40 L x 95 = 3800 diesel
    const input = summaryInput(t, {
      billType: "GST",
      taxId: taxOf(t, "gst-18"),
      billNumber: `GST-${uniq()}`,
      dieselLiters: 40,
      dieselPricePerLiter: 95,
      items: [
        { attachment: "Bucket", excavatorId: t.excavatorId, siteName: "Site A", fromDate: "2026-10-01", toDate: "2026-10-01", hours: 10, ratePerHour: 1000 },
      ],
    });
    const row = await fresh(ok(await createSummaryBill(t.businessId, t.actor, input)).bill.id);
    expect(s(row.subtotal)).toBe("10000");
    expect(s(row.dieselLiters)).toBe("40");
    expect(s(row.dieselAdvance)).toBe("3800");
    expect(s(row.totalAmount)).toBe("8000"); // 10000 + 1800 - 3800
  });

  it("records the diesel but deducts nothing when the deduction is turned off", async () => {
    const input = summaryInput(t, {
      billNumber: `NG-${uniq()}`,
      dieselLiters: 40,
      dieselPricePerLiter: 95,
      deductDiesel: false,
      items: [
        { attachment: "Bucket", excavatorId: t.excavatorId, siteName: "Site A", fromDate: "2026-10-01", toDate: "2026-10-01", hours: 10, ratePerHour: 1000 },
      ],
    });
    const row = await fresh(ok(await createSummaryBill(t.businessId, t.actor, input)).bill.id);
    expect(s(row.dieselLiters)).toBe("40");
    expect(s(row.dieselAdvance)).toBe("0");
    expect(s(row.totalAmount)).toBe("10000");
  });

  it("does not touch logged work and rejects another tenant's machine or customer", async () => {
    const other = await createTenant("bill-summary-other");
    try {
      const f1 = failed(
        await createSummaryBill(
          t.businessId,
          t.actor,
          summaryInput(t, {
            items: [{ attachment: "Bucket", excavatorId: other.excavatorId, siteName: "X", fromDate: "2026-10-01", toDate: "2026-10-01", hours: 1, ratePerHour: 1 }],
          }),
        ),
      );
      expect(f1.code).toBe("NOT_FOUND");
      const f2 = failed(await createSummaryBill(t.businessId, t.actor, summaryInput(t, { customerId: other.customerId })));
      expect(f2.code).toBe("NOT_FOUND");
    } finally {
      await cleanupTenant(other.businessId);
    }
  });

  it("two summary bills may reuse the same machine and dates (no work-session link, so no double-billing guard)", async () => {
    ok(await createSummaryBill(t.businessId, t.actor, summaryInput(t)));
    ok(await createSummaryBill(t.businessId, t.actor, summaryInput(t)));
  });
});

describe("standard bill layout", () => {
  it("prints each tool's total hours once, with the whole period, however many days were billed", async () => {
    const day = (date: string, attachment: string, hours: number, ratePerHour: number) =>
      ({ attachment, excavatorId: t.excavatorId, siteName: "Site A", fromDate: date, toDate: date, hours, ratePerHour });
    const input = summaryInput(t, {
      items: [
        day("2026-10-03", "Bucket", 4.1, 1000.33),
        day("2026-10-01", "Bucket", 4.2, 1000.33),
        day("2026-10-02", "bucket", 3.7, 1000.33),
        day("2026-10-04", "Breaker", 4, 1800),
        day("2026-10-04", "Bucket", 1, 1100),
      ],
    });
    const { bill } = ok(await createSummaryBill(t.businessId, t.actor, input));
    const print = toBillPreviewData((await getBillDetail(t.businessId, bill.id))!);
    const rows = billRows(print);
    expect(rows.slice(1).map((r) => [r.sr, r.text, r.hours, r.rate])).toEqual([
      ["1", "Bucket Hours", "12", "1,000.33"],
      ["2", "Breaker Hours", "4", "1,800.00"],
      ["3", "Bucket Hours", "1", "1,100.00"],
      [".", "(01-10-2026 To 04-10-2026)", undefined, undefined],
    ]);
    const printed = rows.reduce((sum, r) => sum + Math.round(Number((r.amount ?? "0").replace(/,/g, "")) * 100), 0);
    expect(printed).toBe(Math.round(print.subtotal * 100));
  });
});

describe("charges deducted from the total", () => {
  const items = [
    { attachment: "Bucket", excavatorId: "", siteName: "Site A", fromDate: "2026-10-01", toDate: "2026-10-01", hours: 10, ratePerHour: 1000 },
  ];
  const line = () => items.map((i) => ({ ...i, excavatorId: t.excavatorId }));
  const flagged = async (id: string) => {
    for (const check of CHECKS.filter((c: { id: string }) => ["bill-total-formula", "bill-gst-amount"].includes(c.id))) {
      const rows = await db.$queryRawUnsafe<{ id: string }[]>(check.sql, t.businessId);
      expect(rows.map((r) => r.id), check.id).not.toContain(id);
    }
  };

  it("takes a ticked charge off after tax, prints it as a deduction, and keeps it on an edit from an older app", async () => {
    const input = summaryInput(t, {
      billType: "GST",
      taxId: taxOf(t, "gst-18"),
      billNumber: `GST-${uniq()}`,
      transportCharges: 1000,
      fuelCharges: 500,
      deductFuel: true,
      dieselLiters: 10,
      dieselPricePerLiter: 100,
      items: line(),
    });
    const { bill } = ok(await createSummaryBill(t.businessId, t.actor, input));
    const row = await fresh(bill.id);
    expect(row).toMatchObject({ deductTransport: false, deductFuel: true, deductExtra: false });
    // (10000 + 1000) + 1980 tax - 1000 diesel - 500 fuel
    expect(s(row.totalAmount)).toBe("11480");
    await flagged(bill.id);

    const print = toBillPreviewData((await getBillDetail(t.businessId, bill.id))!);
    expect(billRows(print).map((r) => r.text)).toContain("Transportation Charges");
    expect(billRows(print).map((r) => r.text)).not.toContain("Fuel Charges");
    expect(billTotalRows(print).at(-1)).toEqual({ label: "Less: Fuel Charges", value: "- 500.00" });
    expect(billTotalRows(print)[0].value).toBe("11,000.00");

    const edit = (over: object) =>
      updateBillSchema.parse({
        customerId: t.customerId, billDate: "2026-10-03", billNumber: input.billNumber, billType: "GST", taxId: input.taxId,
        transportCharges: 1000, fuelCharges: 600, dieselLiters: 10, dieselPricePerLiter: 100, items: line(), ...over,
      });
    ok(await updateBill(t.businessId, t.actor, bill.id, edit({})));
    expect(s((await fresh(bill.id)).totalAmount)).toBe("11380");
    ok(await updateBill(t.businessId, t.actor, bill.id, edit({ deductFuel: false })));
    // Added and taxed again: 11600 + 2088 - 1000
    expect(s((await fresh(bill.id)).totalAmount)).toBe("12688");
    await flagged(bill.id);
  });

  it("adds every charge when the app does not say, and never marks a charge that is not there", async () => {
    const old = generateSummaryBillSchema.parse({ customerId: t.customerId, billDate: "2026-10-03", billType: "NON_GST", items: line(), fuelCharges: 500 });
    const added = await fresh(ok(await createSummaryBill(t.businessId, t.actor, old)).bill.id);
    expect([s(added.totalAmount), added.deductFuel]).toEqual(["10500", false]);
    const none = await fresh(ok(await createSummaryBill(t.businessId, t.actor, { ...old, fuelCharges: 0, deductFuel: true })).bill.id);
    expect([s(none.totalAmount), none.deductFuel]).toEqual(["10000", false]);
  });

  it("refuses deductions larger than the bill", async () => {
    const f = failed(await createSummaryBill(t.businessId, t.actor, summaryInput(t, { items: line(), extraCharges: 10001, deductExtra: true })));
    expect(f).toMatchObject({ code: "VALIDATION_FAILED", error: expect.stringContaining("can't be negative") });
  });

  it("deducts transport on a direct bill, which then still needs hours", async () => {
    const before = await getProfitOverview(t.businessId, { from: new Date("2031-05-01"), to: new Date("2031-05-31") });
    const input = { ...directInput(t), billDate: "2031-05-10", billNumber: `NG-${uniq()}`, bucketHours: 10, bucketRate: 100, breakerHours: 0, breakerRate: 0, dieselLiters: 0, dieselPricePerLiter: 0, transportCharges: 300, deductTransport: true };
    const row = await fresh(ok(await createDirectBill(t.businessId, t.actor, { ...input, billType: "NON_GST" })).bill.id);
    expect([s(row.totalAmount), row.deductTransport]).toEqual(["700", true]);
    await flagged(row.id);
    // The work is worth 1000; the deducted transport is not income. A bill is not revenue by itself.
    const after = await getProfitOverview(t.businessId, { from: new Date("2031-05-01"), to: new Date("2031-05-31") });
    expect(after.details.notCounted.billLines - before.details.notCounted.billLines).toBe(1000);
    expect(after.details.notCounted.charges).toBe(before.details.notCounted.charges);
    expect(after.revenue).toBe(before.revenue);
    expect(generateDirectBillSchema.safeParse({ ...input, bucketHours: 0 }).success).toBe(false);
    expect(generateDirectBillSchema.safeParse({ ...input, bucketHours: 0, deductTransport: false }).success).toBe(true);
  });
});

describe("createDirectBill", () => {
  it("computes bucket/breaker lines, GST on (lines + transport) and nets the diesel advance", async () => {
    // bucket 5.5 x 1200.25 = 6601.375 -> 6601.38 ; breaker 2 x 900 = 1800.00 ; subtotal 8401.38
    // taxable = 8401.38 + 250 = 8651.38 ; GST 18% = 1557.2484 -> 1557.25 ; cgst 778.625 -> 778.63 ; sgst 778.62
    // diesel advance = 20 x 91.35 = 1827.00 ; total = 8651.38 + 1557.25 - 1827.00 = 8381.63
    const { bill } = ok(
      await createDirectBill(
        t.businessId,
        t.actor,
        directInput(t, {
          bucketHours: 5.5,
          bucketRate: 1200.25,
          breakerHours: 2,
          breakerRate: 900,
          transportCharges: 250,
          dieselLiters: 20,
          dieselPricePerLiter: 91.35,
          billType: "GST",
          taxId: taxOf(t, "gst-18"),
          billNumber: `GST-${uniq()}`,
        }),
      ),
    );
    const row = await fresh(bill.id);
    expect(row.isDirect).toBe(true);
    expect(s(row.subtotal)).toBe("8401.38");
    expect(s(row.transportCharges)).toBe("250");
    expect(s(row.dieselAdvance)).toBe("1827");
    expect(s(row.cgst)).toBe("778.63");
    expect(s(row.sgst)).toBe("778.62");
    expect(s(row.totalAmount)).toBe("8381.63");
    expect(row.cgst!.plus(row.sgst!).toString()).toBe("1557.25");
  });

  it("fails with VALIDATION_FAILED when the diesel advance exceeds everything billed", async () => {
    const f = failed(
      await createDirectBill(
        t.businessId,
        t.actor,
        directInput(t, { bucketHours: 1, bucketRate: 100, dieselLiters: 10, dieselPricePerLiter: 100 }),
      ),
    );
    expect(f.code).toBe("VALIDATION_FAILED");
  });

  it("rejects another tenant's customer or machine", async () => {
    const other = await createTenant("bill-direct-other");
    try {
      expect(failed(await createDirectBill(t.businessId, t.actor, directInput(t, { customerId: other.customerId }))).code).toBe("NOT_FOUND");
      expect(failed(await createDirectBill(t.businessId, t.actor, directInput(t, { excavatorId: other.excavatorId }))).code).toBe("NOT_FOUND");
    } finally {
      await cleanupTenant(other.businessId);
    }
  });
});
