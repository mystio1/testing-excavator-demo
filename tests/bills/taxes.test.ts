import "./pool";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import {
  createDirectBill,
  createSummaryBill,
  getBillDetail,
  toBillPreviewData,
  updateBill,
} from "@/lib/services/bills";
import { getRecordedHoursForBilling } from "@/lib/services/siteAnalysis";
import { createTax, listTaxOptions, listTaxes, seedTaxes, updateTax } from "@/lib/services/taxes";
import { billRows, billTotalRows, billWords } from "@/lib/bill-layout";
import { BUILT_IN_TAXES, legacyTax, savedTaxValue, type TaxLine } from "@/lib/tax";
import { updateBillSchema } from "@/lib/validation/bill";
import { cleanupTenant, createCompletedSession, createTenant, taxOf, type TestTenant } from "../helpers/tenant";
import { directInput, failed, ok, summaryInput, uniq } from "./helpers";

/** The GST Tax List, the tax on a bill, and extra tools on direct bills. */

let t: TestTenant;
let other: TestTenant;

beforeAll(async () => {
  t = await createTenant("taxes");
  other = await createTenant("taxes-other");
});
afterAll(async () => {
  await cleanupTenant(t.businessId);
  await cleanupTenant(other.businessId);
  await db.$disconnect();
});

const line = (over = {}) => ({
  attachment: "Bucket", excavatorId: t.excavatorId, siteName: "S", fromDate: "2026-10-01", toDate: "2026-10-01", hours: 1, ratePerHour: 1000, ...over,
});
/** A GST bill of one ₹1000 line. */
const thousand = (taxId: string | null | undefined, over = {}) =>
  createSummaryBill(t.businessId, t.actor, summaryInput(t, { billType: "GST", billNumber: `T-${uniq()}`, taxId, items: [line()], ...over }));
const detail = async (id: string) => (await getBillDetail(t.businessId, id))!;
const figures = (b: { cgst: unknown; sgst: unknown; igst: unknown; totalAmount: unknown }) =>
  [b.cgst, b.sgst, b.igst, b.totalAmount].map((v) => (v == null ? null : Number(v)));
const setActive = (key: string, isActive: boolean) => updateTax(t.businessId, t.actor, taxOf(t, key), { isActive });

describe("tax list", () => {
  it("starts with 25 rates and 8 groups, and seeding again adds nothing", async () => {
    await seedTaxes(db, t.businessId);
    const taxes = await listTaxes(t.businessId);
    expect(taxes.filter((x) => x.kind !== "GROUP")).toHaveLength(25);
    expect(taxes.filter((x) => x.kind === "GROUP").map((x) => x.name)).toEqual(
      [0, 0.25, 3, 5, 12, 18, 28, 40].map((r) => `GST@${r}%`),
    );
  });

  it("the migration seeds existing businesses with the same list, and can run twice", async () => {
    const sql = readFileSync("prisma/migrations/20261226000000_gst_tax_list/migration.sql", "utf8").split("-- SEED:")[1];
    const statements = sql.slice(sql.indexOf("\n")).split(";").filter((x) => x.trim());
    const rows = () =>
      db.taxRate.findMany({
        where: { businessId: other.businessId },
        orderBy: { id: "asc" },
        select: { id: true, name: true, kind: true, rate: true, cgstTaxId: true, sgstTaxId: true, isBuiltIn: true },
      });
    const fromCode = await rows();
    await db.taxRate.deleteMany({ where: { businessId: other.businessId } });
    for (let i = 0; i < 2; i++) for (const s of statements) await db.$executeRawUnsafe(s);
    expect(fromCode).toHaveLength(BUILT_IN_TAXES.length);
    expect(JSON.stringify(await rows())).toBe(JSON.stringify(fromCode));
  });

  it("the dropdown offers Exempted, groups and IGST, never a single CGST or SGST rate", async () => {
    const options = await listTaxOptions(t.businessId);
    expect(new Set(options.map((o) => o.kind))).toEqual(new Set(["EXEMPT", "GROUP", "IGST"]));
    expect(options).toHaveLength(17);
  });

  it("adds rates and groups, and refuses duplicates, unequal halves and another business's rates", async () => {
    const c = ok(await createTax(t.businessId, t.actor, { kind: "CGST", name: "CGST@7%", rate: 7 })).tax;
    const s = ok(await createTax(t.businessId, t.actor, { kind: "SGST", name: "SGST@7%", rate: 7 })).tax;
    const g = ok(await createTax(t.businessId, t.actor, { kind: "GROUP", name: "GST@14%", cgstTaxId: c.id, sgstTaxId: s.id })).tax;
    expect(Number(g.rate)).toBe(14);
    expect(failed(await createTax(t.businessId, t.actor, { kind: "IGST", name: "gst@14%", rate: 14 })).code).toBe("CONFLICT");
    const group = (cgstTaxId: string, sgstTaxId: string) => createTax(t.businessId, t.actor, { kind: "GROUP", name: `G-${uniq()}`, cgstTaxId, sgstTaxId });
    failed(await group(c.id, taxOf(t, "sgst-9")));
    failed(await group(taxOf(other, "cgst-9"), taxOf(other, "sgst-9")));
    // A rate inside a group can't drift away from its other half.
    expect(failed(await updateTax(t.businessId, t.actor, c.id, { rate: 8 })).code).toBe("CONFLICT");
    expect(failed(await updateTax(other.businessId, other.actor, c.id, { isActive: false })).code).toBe("NOT_FOUND");
  });
});

describe("tax on a bill", () => {
  it.each([
    ["gst-18", [90, 90, null, 1180]],
    ["igst-18", [null, null, 180, 1180]],
    ["gst-5", [25, 25, null, 1050]],
    ["gst-0", [0, 0, null, 1000]],
    ["exempt", [null, null, null, 1000]],
  ])("1000 with %s", async (key, expected) => {
    const { bill } = ok(await thousand(taxOf(t, key)));
    expect(figures(await detail(bill.id))).toEqual(expected);
  });

  it("None is no tax, and Exempted and 0% are saved as different things", async () => {
    const none = await detail(ok(await thousand(null)).bill.id);
    expect(figures(none)).toEqual([null, null, null, 1000]);
    expect(none.taxLines).toEqual([]);
    const kind = async (key: string) => ((await detail(ok(await thousand(taxOf(t, key))).bill.id)).taxLines as TaxLine[])[0].kind;
    expect(await kind("exempt")).toBe("EXEMPT");
    expect(await kind("gst-0")).toBe("GROUP");
  });

  it("rejects no choice, unknown, foreign, single-half and mixed-state taxes", async () => {
    for (const id of [undefined, "nope", taxOf(other, "gst-18"), taxOf(t, "cgst-9"), "18", savedTaxValue(legacyTax(1))]) {
      expect(failed(await thousand(id)).code).toBe("VALIDATION_FAILED");
    }
    expect(failed(await thousand(undefined, { items: [line({ taxId: taxOf(t, "gst-18") }), line({ taxId: taxOf(t, "igst-18") })] })).error).toMatch(/not both/);
  });

  it("ignores a rate or total sent by the client", async () => {
    const { bill } = ok(await thousand(taxOf(t, "gst-18"), { gstPercentage: 1, cgst: 1, totalAmount: 1 }));
    expect(figures(await detail(bill.id))).toEqual([90, 90, null, 1180]);
  });

  it("taxes each row at its own rate, and the halves always add up", async () => {
    const { bill } = ok(
      await thousand(undefined, { items: [line({ taxId: taxOf(t, "gst-18") }), line({ ratePerHour: 333.33, taxId: taxOf(t, "gst-5") })] }),
    );
    const d = await detail(bill.id);
    // 333.33 x 5% = 16.67 -> 8.34 + 8.33
    expect(figures(d)).toEqual([98.34, 98.33, null, 1530]);
    expect(d.gstPercentage).toBeNull();
    expect(billTotalRows(toBillPreviewData(d)).filter((r) => /GST \(/.test(r.label))).toHaveLength(4);
  });

  it("the same rate picked as GST and as IGST is one tax once the states decide which it is", async () => {
    await Promise.all([
      db.business.update({ where: { id: t.businessId }, data: { state: "Maharashtra" } }),
      db.customer.update({ where: { id: t.customerId }, data: { state: "Maharashtra" } }),
    ]);
    try {
      const items = [line({ ratePerHour: 333.35, taxId: taxOf(t, "gst-18") }), line({ ratePerHour: 333.35, taxId: taxOf(t, "igst-18") })];
      const d = await detail(ok(await thousand(undefined, { items })).bill.id);
      // 666.70 x 18% = 120.01 (taxed apart it would be 60.00 twice)
      expect(figures(d)).toEqual([60.01, 60, null, 786.71]);
      expect(d.taxLines).toHaveLength(1);
    } finally {
      await Promise.all([
        db.business.update({ where: { id: t.businessId }, data: { state: null } }),
        db.customer.update({ where: { id: t.customerId }, data: { state: null } }),
      ]);
    }
  });

  it("editing or turning off a tax changes no saved bill; it leaves new bills but can stay on the old one", async () => {
    const mine = ok(await createTax(t.businessId, t.actor, { kind: "IGST", name: "IGST special", rate: 10 })).tax;
    const { bill } = ok(await thousand(mine.id));
    const before = await detail(bill.id);
    ok(await updateTax(t.businessId, t.actor, mine.id, { name: "IGST renamed", rate: 11 }));
    ok(await updateTax(t.businessId, t.actor, mine.id, { isActive: false }));

    const after = await detail(bill.id);
    expect(figures(after)).toEqual([null, null, 100, 1100]);
    expect(after.taxLines).toEqual(before.taxLines);
    expect(billTotalRows(toBillPreviewData(after))).toContainEqual({ label: "IGST (10%)", value: "100.00" });
    expect((await listTaxOptions(t.businessId)).some((o) => o.id === mine.id)).toBe(false);
    expect(failed(await thousand(mine.id)).code).toBe("VALIDATION_FAILED");

    // Editing the old bill keeps the tax as it was saved.
    const saved = savedTaxValue((before.taxLines as TaxLine[])[0]);
    ok(await updateBill(t.businessId, t.actor, bill.id, edit(before.billNumber, { items: [line({ hours: 2, taxId: saved })] })));
    expect(figures(await detail(bill.id))).toEqual([null, null, 200, 2200]);
  });

  it("a group is not offered while one of its halves is off", async () => {
    ok(await setActive("cgst-14", false));
    expect((await listTaxOptions(t.businessId)).some((o) => o.name === "GST@28%")).toBe(false);
    failed(await thousand(taxOf(t, "gst-28")));
    ok(await setActive("cgst-14", true));
    ok(await thousand(taxOf(t, "gst-28")));
  });

  it("a GST bill from before the tax list prints the same and keeps its tax when edited", async () => {
    const { bill } = ok(await thousand(taxOf(t, "gst-18")));
    // What such a bill looks like: a percentage and no saved taxes.
    await db.$executeRaw`UPDATE "Bill" SET "taxLines" = NULL WHERE id = ${bill.id}`;
    await db.$executeRaw`UPDATE "BillItem" SET "tax" = NULL WHERE "billId" = ${bill.id}`;
    const old = await detail(bill.id);
    expect(billTotalRows(toBillPreviewData(old)).slice(-2)).toEqual([
      { label: "CGST (9%)", value: "90.00" },
      { label: "SGST (9%)", value: "90.00" },
    ]);
    ok(await updateBill(t.businessId, t.actor, bill.id, edit(old.billNumber, { items: [line({ hours: 2 })], taxId: savedTaxValue(legacyTax(18)) })));
    expect(figures(await detail(bill.id))).toEqual([180, 180, null, 2360]);
  });
});

const edit = (billNumber: string, over = {}) =>
  updateBillSchema.parse({ customerId: t.customerId, billDate: "2026-10-02", billNumber, billType: "GST", ...over });

describe("other tools on a direct bill", () => {
  const sample = (over = {}) =>
    directInput(t, {
      bucketHours: 5, bucketRate: 2500, breakerHours: 10.4, breakerRate: 2300,
      otherTools: [{ name: "Chaining", hours: 2.2, rate: 2300 }],
      startMeter: 1009.2, endMeter: 1026.8,
      transportCharges: 10000, dieselLiters: 200, dieselPricePerLiter: 100,
      ...over,
    });

  it("bills and prints the owner's sample", async () => {
    const { bill } = ok(await createDirectBill(t.businessId, t.actor, sample()));
    const preview = toBillPreviewData(await detail(bill.id));
    expect(preview.totalAmount).toBe(31480);
    expect(billRows(preview).map((r) => [r.sr, r.text, r.hours, r.amount])).toEqual([
      ["*", "Hiring Of Test JCB Machine (TST-1)", undefined, undefined],
      ["1", "Bucket Hours", "5", "12,500.00"],
      ["2", "Breaker Hours", "10.4", "23,920.00"],
      ["3", "Chaining Hours", "2.2", "5,060.00"],
      [".", "(01-10-2026 To 02-10-2026)", undefined, undefined],
      ["", "(1009.2 - 1026.8)", undefined, undefined],
      ["4", "Transportation Charges", undefined, "10,000.00"],
    ]);
    expect(billTotalRows(preview).map((r) => r.value)).toEqual(["51,480.00", "- 20,000.00"]);
    expect(billWords(preview.totalAmount)).toBe("Rupees Thirty One Thousand Four Hundred Eighty Only");
  });

  it("recorded Chaining work and the hour-meter readings are offered to the direct bill", async () => {
    for (const [attachment, totalHours] of [["Bucket", 5], ["Chaining", 2], ["chaining ", 1.5]] as const) {
      const session = await createCompletedSession(t, { totalHours });
      await db.workSession.update({ where: { id: session.id }, data: { attachment } });
    }
    const recorded = await getRecordedHoursForBilling(t.businessId, {
      customerId: t.customerId, excavatorId: t.excavatorId, from: "2026-10-01", to: "2026-10-01",
    });
    expect(recorded).toMatchObject({ bucket: 5, breaker: 0, other: 3.5, startMeter: 100, endMeter: 105 });
    expect(recorded.otherTools).toHaveLength(1);
    expect(recorded.otherTools[0]).toMatchObject({ name: expect.stringMatching(/^chaining$/i), hours: 3.5 });
  });

  it("an edit replaces the tools; one that does not mention them keeps them", async () => {
    const { bill } = ok(await createDirectBill(t.businessId, t.actor, sample()));
    const base = { ...sample(), billNumber: bill.billNumber };
    const { otherTools: _tools, startMeter: _start, endMeter: _end, ...older } = base;
    void [_tools, _start, _end];
    ok(await updateBill(t.businessId, t.actor, bill.id, updateBillSchema.parse(older)));
    expect(toBillPreviewData(await detail(bill.id))).toMatchObject({ totalAmount: 31480, startMeter: 1009.2 });
    ok(await updateBill(t.businessId, t.actor, bill.id, updateBillSchema.parse({ ...base, otherTools: [], startMeter: null })));
    expect(toBillPreviewData(await detail(bill.id))).toMatchObject({ totalAmount: 26420, otherTools: [], startMeter: null });
  });

  it("diesel is deducted by default and can be left out", async () => {
    const { bill } = ok(await createDirectBill(t.businessId, t.actor, sample({ deductDiesel: false })));
    expect(toBillPreviewData(await detail(bill.id))).toMatchObject({ totalAmount: 51480, dieselAdvance: 0, dieselLiters: 200 });
  });

  it("refuses a tool without a rate, a repeated tool and readings the wrong way round", () => {
    expect(() => sample({ otherTools: [{ name: "Chaining", hours: 1, rate: 0 }] })).toThrow();
    expect(() => sample({ otherTools: [{ name: "breaker", hours: 1, rate: 5 }] })).toThrow();
    expect(() => sample({ startMeter: 5, endMeter: 4 })).toThrow();
  });
});
