import "./pool";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type ExcelJS from "exceljs";
import { MAX_REMINDER_BILLS, paymentReminderMessage } from "@/lib/payment-reminder";
import { buildBillsRegisterWorkbook } from "@/lib/services/billExcel";
import { addPayment, cancelBill, createSummaryBill, issueBill, listAllBills } from "@/lib/services/bills";
import { listCustomers } from "@/lib/services/customers";
import { formatCurrency } from "@/lib/utils/currency";
import { cleanupTenant, createTenant, type TestTenant } from "../helpers/tenant";
import { buildScenario } from "../sites/fixture";
import { ok, summaryInput } from "./helpers";

/**
 * A draft or cancelled bill is not money owed: not in the Customers cards, not in the register's
 * totals. A payment reminder asks only for issued bills, never for work not billed yet.
 */

let t: TestTenant;
beforeEach(async () => {
  t = await createTenant("issued-only");
});
afterEach(async () => {
  await cleanupTenant(t.businessId);
});

/** hours x 1,000 */
const billOf = async (hours: number, over = {}) =>
  ok(
    await createSummaryBill(
      t.businessId,
      t.actor,
      summaryInput(t, {
        items: [{ attachment: "Bucket", excavatorId: t.excavatorId, siteName: "S1", fromDate: "2026-10-01", toDate: "2026-10-01", hours, ratePerHour: 1000 }],
        ...over,
      }),
    ),
  ).bill;
const cancel = async (id: string) => ok(await cancelBill(t.businessId, t.actor, id, { reason: "Wrong bill" }));

const customers = async () => {
  const { customers: rows, summary } = await listCustomers(t.businessId);
  return { row: rows.find((c) => c.id === t.customerId)!, rows, summary: summary! };
};

/** Row label (column 1) -> its cells, as Excel shows them. */
function register(sheet: ExcelJS.Worksheet) {
  const rows = new Map<string, string[]>();
  sheet.eachRow((r) => rows.set(String(r.getCell(1).value), [6, 7, 8, 9].map((c) => String(r.getCell(c).value ?? ""))));
  return rows;
}

describe("Customers cards", () => {
  it("leave out draft and cancelled bills, and always equal the rows below them", async () => {
    await billOf(10);
    const draft = await billOf(3, { draft: true });
    const agrees = async (total: number) => {
      const { rows, summary } = await customers();
      expect(summary).toMatchObject({ totalRevenue: total, pendingPayments: total, withPendingDues: 1 });
      expect(rows.reduce((n, c) => n + c.totalRevenue, 0)).toBe(total);
      expect(rows.reduce((n, c) => n + c.pending, 0)).toBe(total);
    };
    await agrees(10_000);

    const issued = ok(await issueBill(t.businessId, t.actor, draft.id, {}));
    expect(issued).toBeTruthy();
    await agrees(13_000);
    await cancel(draft.id);
    await agrees(10_000);
  });
});

describe("Bills register", () => {
  it("shows cancelled and draft bills as such and totals issued bills only", async () => {
    const paid = await billOf(10);
    ok(await addPayment(t.businessId, t.actor, { billId: paid.id, amount: 4000, date: "2026-10-03" }));
    const cancelled = await billOf(7);
    await cancel(cancelled.id);
    const draft = await billOf(3, { draft: true });

    const book = buildBillsRegisterWorkbook(await listAllBills(t.businessId), { businessName: "Test" });
    const rows = register(book.worksheets[0]);
    expect(rows.get(paid.billNumber)).toEqual([formatCurrency(10_000), formatCurrency(4000), formatCurrency(6000), "PARTIAL"]);
    expect(rows.get(cancelled.billNumber)).toEqual([formatCurrency(7000), formatCurrency(0), "—", "CANCELLED"]);
    expect(rows.get(draft.billNumber)).toEqual([formatCurrency(3000), formatCurrency(0), "—", "DRAFT"]);
    expect(rows.get("Total Bills: 1 (not counted: 1 cancelled, 1 draft)")?.slice(0, 3)).toEqual([
      formatCurrency(10_000),
      formatCurrency(4000),
      formatCurrency(6000),
    ]);
  });
});

describe("payment reminder", () => {
  it("asks only for the unpaid part of issued bills, not for unbilled work, drafts or cancelled bills", async () => {
    const sc = await buildScenario(t); // recorded work that is not on any bill
    const mine = { customerId: sc.customerId };
    const first = async () => (await listCustomers(t.businessId)).customers.find((c) => c.id === sc.customerId)!;

    let row = await first();
    expect(row.pending).toBeGreaterThan(0);
    expect(row.unpaidBills).toEqual({ amount: 0, billNumbers: [], count: 0 });
    expect(paymentReminderMessage("Ravi", row.unpaidBills)).toBe("Hi Ravi!");

    const a = await billOf(6, { ...mine, billDate: "2026-10-02" });
    ok(await addPayment(t.businessId, t.actor, { billId: a.id, amount: 2000.5, date: "2026-10-03" }));
    const b = await billOf(1, { ...mine, billDate: "2026-10-04" });
    const paid = await billOf(2, mine);
    ok(await addPayment(t.businessId, t.actor, { billId: paid.id, amount: 2000, date: "2026-10-05" }));
    await billOf(9, { ...mine, draft: true });
    await cancel((await billOf(8, mine)).id);

    row = await first();
    expect(row.unpaidBills).toEqual({ amount: 4999.5, billNumbers: [a.billNumber, b.billNumber], count: 2 });
    expect(row.pending).toBeGreaterThan(row.unpaidBills.amount);
    expect(paymentReminderMessage("Ravi", row.unpaidBills)).toBe(
      `Hi Ravi, this is a reminder that you have a pending payment of ₹4,999.5 for bills ${a.billNumber}, ${b.billNumber}. Thank you!`,
    );
  });

  it("lists the oldest few bills and counts the rest", async () => {
    for (let i = 0; i < MAX_REMINDER_BILLS + 2; i++) await billOf(1);
    const { unpaidBills } = (await customers()).row;
    expect(unpaidBills).toMatchObject({ amount: 7000, count: 7 });
    expect(unpaidBills.billNumbers).toHaveLength(MAX_REMINDER_BILLS);
    expect(paymentReminderMessage("Ravi", unpaidBills)).toContain(" and 2 more. Thank you!");
  });

  it("one bill reads naturally", () => {
    expect(paymentReminderMessage("Ravi", { amount: 125000, billNumbers: ["NG-0007"], count: 1 })).toBe(
      "Hi Ravi, this is a reminder that you have a pending payment of ₹1,25,000 for bill NG-0007. Thank you!",
    );
  });
});
