import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import {
  dashboardRangeFromDays,
  getAlerts,
  getDashboardSummary,
  getMachineHoursDetail,
  getMonthlyHoursTrend,
  getMonthlyRevenueTrend,
  getOverduePayments,
  getPaymentCollectionStatus,
  getProfitOverview,
  getRecentActivity,
  getTopCustomersByRevenue,
} from "@/lib/services/dashboard";
import { cleanupTenant, createCompletedSession, createTenant, type TestTenant } from "../helpers/tenant";
import { insertBill, insertCustomer } from "./helpers";

/**
 * Dashboard totals are summed exactly (NUMERIC → Decimal) and sent as plain
 * numbers; they never include another tenant's rows.
 */

let a: TestTenant;
let b: TestTenant;
let custA1: string;
let custA2: string;
let custA3: string;

const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000);

beforeAll(async () => {
  [a, b] = await Promise.all([createTenant("dash-a"), createTenant("dash-b")]);
  const [c1, c2, c3] = await Promise.all([
    insertCustomer(a, "Alpha Builders", { companyName: "Alpha Pvt" }),
    insertCustomer(a, "Beta Roads"),
    insertCustomer(a, "Gamma Fully Paid"),
  ]);
  custA1 = c1.id;
  custA2 = c2.id;
  custA3 = c3.id;

  // Tenant A, this month:
  //   Alpha: 0.10 + 0.20 + 100.30 = 100.60 billed, 0.10 + 0.20 + 50.05 = 50.35 paid (all three PARTIAL/UNPAID mix)
  await insertBill(a, { customerId: custA1, total: "0.10", payments: ["0.10"] }); // PAID
  await insertBill(a, { customerId: custA1, total: "0.20", payments: ["0.05"] }); // PARTIAL
  await insertBill(a, { customerId: custA1, total: "100.30", payments: ["50.05", "0.15"] }); // PARTIAL
  //   Beta: one unpaid bill, old enough to be overdue (40 days)
  await insertBill(a, { customerId: custA2, total: "33.33", billDate: daysAgo(40) });
  //   Gamma: fully paid
  await insertBill(a, { customerId: custA3, total: "10.00", payments: ["4.05", "5.95"] });

  // Tenant B has big, distinctive numbers that must never leak into A (or vice versa).
  const bCustomer = await insertCustomer(b, "B Customer");
  await insertBill(b, { customerId: bCustomer.id, total: "99999.99", payments: ["1000.01"] });
});

afterAll(async () => {
  await Promise.all([a, b].filter(Boolean).map((t) => cleanupTenant(t.businessId)));
});

describe("getDashboardSummary", () => {
  it("sums revenue, received and pending exactly", async () => {
    const { cards } = await getDashboardSummary(a.businessId);

    // All time: 0.10 + 0.20 + 100.30 + 33.33 + 10.00 = 143.93.
    expect(cards.totalRevenueAllTime).toBe(143.93);
    expect(cards.totalBillsCount).toBe(5);

    // received = every payment: 0.10 + 0.05 + 50.05 + 0.15 + 4.05 + 5.95 = 60.35
    expect(cards.amountReceived).toBe(60.35);

    // pending = UNPAID/PARTIAL bills only: (0.20 - 0.05) + (100.30 - 50.20) + 33.33 = 83.58
    expect(cards.pendingPayments).toBe(83.58);
    expect(cards.pendingBillsCount).toBe(3);

    // seed customer + 3 above
    expect(cards.totalCustomers).toBe(4);
  });

  it("this-month Total only counts bills dated this month, and bills are not revenue", async () => {
    const { cards } = await getDashboardSummary(a.businessId);
    const now = new Date();
    const old = daysAgo(40);
    const oldInThisMonth = old.getFullYear() === now.getFullYear() && old.getMonth() === now.getMonth();
    // 40 days ago is never in the current calendar month.
    expect(oldInThisMonth).toBe(false);
    expect(cards.totalAmountInRange).toBe(110.6);
    expect(cards.revenueThisMonth).toBe(0);
  });

  it("returns every money figure as a JSON number with the existing card keys", async () => {
    const summary = JSON.parse(JSON.stringify(await getDashboardSummary(a.businessId)));
    for (const key of [
      "revenueThisMonth",
      "amountReceived",
      "pendingPayments",
      "totalRevenueAllTime",
      "operatorSalaryDue",
    ]) {
      expect(typeof summary.cards[key]).toBe("number");
    }
    expect(Object.keys(summary.cards)).toEqual(
      expect.arrayContaining([
        "totalExcavators",
        "working",
        "idle",
        "underService",
        "hoursThisMonth",
        "hoursTrendPct",
        "revenueThisMonth",
        "revenueTrendPct",
        "amountReceived",
        "pendingPayments",
        "pendingBillsCount",
        "totalCustomers",
        "totalRevenueAllTime",
        "totalBillsCount",
        "upcomingServices",
        "operatorSalaryDue",
        "pendingApprovalsCount",
      ]),
    );
  });

  it("never includes another tenant's rows (both directions)", async () => {
    const [aCards, bCards] = await Promise.all([
      getDashboardSummary(a.businessId).then((s) => s.cards),
      getDashboardSummary(b.businessId).then((s) => s.cards),
    ]);
    expect(bCards.totalRevenueAllTime).toBe(99999.99);
    expect(bCards.amountReceived).toBe(1000.01);
    expect(bCards.pendingPayments).toBe(98999.98);
    expect(bCards.totalBillsCount).toBe(1);
    expect(bCards.totalCustomers).toBe(2); // seed + B Customer

    expect(aCards.totalRevenueAllTime).toBe(143.93);
    expect(aCards.totalBillsCount).toBe(5);
  });
});

describe("getPaymentCollectionStatus", () => {
  it("buckets customers and totals exactly", async () => {
    const status = await getPaymentCollectionStatus(a.businessId);
    expect(status).toMatchObject({
      paidCount: 1, // Gamma
      partialCount: 1, // Alpha: paid something, still owes
      overdueCount: 1, // Beta: owes and paid nothing
      totalBilled: 143.93,
      totalReceived: 60.35,
      totalPending: 83.58,
    });
    expect(status.paidCustomers[0]).toMatchObject({ name: "Gamma Fully Paid", billed: 10, paid: 10, pending: 0 });
    expect(status.partialCustomers[0]).toMatchObject({ name: "Alpha Builders — Alpha Pvt", billed: 100.6, paid: 50.35, pending: 50.25 });
    expect(status.overdueCustomers[0]).toMatchObject({ name: "Beta Roads", billed: 33.33, paid: 0, pending: 33.33 });
  });

  it("does not see another tenant's customers", async () => {
    const status = await getPaymentCollectionStatus(b.businessId);
    expect(status.totalBilled).toBe(99999.99);
    expect([...status.paidCustomers, ...status.partialCustomers, ...status.overdueCustomers].map((c) => c.name)).toEqual([
      "B Customer",
    ]);
  });
});

describe("getTopCustomersByRevenue", () => {
  it("ranks by exact revenue with received and pending", async () => {
    const top = await getTopCustomersByRevenue(a.businessId);
    expect(top.map((t) => t.name)).toEqual(["Alpha Builders", "Beta Roads", "Gamma Fully Paid"]);
    expect(top[0]).toMatchObject({ revenue: 100.6, received: 50.35, pending: 50.25 });
    expect(top[1]).toMatchObject({ revenue: 33.33, received: 0, pending: 33.33 });
    expect(top[2]).toMatchObject({ revenue: 10, received: 10, pending: 0 });
  });

  it("is scoped to the tenant", async () => {
    const top = await getTopCustomersByRevenue(b.businessId);
    expect(top.map((t) => t.name)).toEqual(["B Customer"]);
  });
});

describe("getOverduePayments", () => {
  it("lists only unpaid / partial bills past the grace period, with an exact pending", async () => {
    const overdue = await getOverduePayments(a.businessId);
    expect(overdue).toHaveLength(1);
    expect(overdue[0]).toMatchObject({ customerName: "Beta Roads", pending: 33.33 });
    expect(overdue[0].daysOverdue).toBeGreaterThanOrEqual(24); // 40 days - 15 grace, floor
  });

  it("is scoped to the tenant", async () => {
    expect(await getOverduePayments(b.businessId)).toHaveLength(0);
  });
});

describe("getMonthlyRevenueTrend / getRecentActivity", () => {
  it("without a range is six months of work, this month last; bills alone make no revenue", async () => {
    const trend = await getMonthlyRevenueTrend(a.businessId);
    expect(trend.map((m) => m.revenue)).toEqual([0, 0, 0, 0, 0, 0]);
    expect(trend[5].month).toBe(new Date().toLocaleString("en-IN", { month: "short" }));
  });

  it("activity amounts are formatted from the exact values and scoped to the tenant", async () => {
    const activity = await getRecentActivity(a.businessId, 20);
    expect(activity.some((e) => e.kind === "bill" && e.detail === "₹33.33")).toBe(true);
    expect(activity.some((e) => e.kind === "payment" && e.message.startsWith("₹50.05 received from Alpha Builders"))).toBe(true);
    expect(activity.every((e) => !e.message.includes("B Customer"))).toBe(true);
  });
});

describe("getMonthlyHoursTrend", () => {
  const thisMonthLabel = () => new Date().toLocaleString("en-IN", { month: "short" });

  /** Work recorded straight off the hour meter has no daily log, which used to
   * make the chart read flat for owners who never enter one. */
  it("counts jobs that have no daily log, so the chart matches the Hours This Month card", async () => {
    const t = await createTenant("hours-trend");
    try {
      const start = new Date();
      await db.workSession.create({
        data: {
          businessId: t.businessId,
          excavatorId: t.excavatorId,
          customerId: t.customerId,
          siteId: t.siteId,
          operatorId: t.operatorId,
          startDate: start,
          endDate: start,
          startHourMeter: 100,
          endHourMeter: 112.5,
          totalHours: 12.5,
          status: "COMPLETED",
        },
      });

      const trend = await getMonthlyHoursTrend(t.businessId);
      const thisMonth = trend.find((m) => m.month === thisMonthLabel())!;
      expect(thisMonth.hours).toBe(12.5);
      expect((await getDashboardSummary(t.businessId)).cards.hoursThisMonth).toBe(12.5);
    } finally {
      await cleanupTenant(t.businessId);
    }
  });

  it("spreads a job across the months it ran instead of counting it whole in each", async () => {
    const t = await createTenant("hours-trend-span");
    try {
      // 10 days at the turn of the month, 5 on each side, 10 hours total.
      // Day 0 is the last day of the previous month, so -4..0 is 5 days there.
      const now = new Date();
      const start = new Date(now.getFullYear(), now.getMonth(), -4);
      const end = new Date(now.getFullYear(), now.getMonth(), 5);
      await db.workSession.create({
        data: {
          businessId: t.businessId,
          excavatorId: t.excavatorId,
          customerId: t.customerId,
          siteId: t.siteId,
          operatorId: t.operatorId,
          startDate: start,
          endDate: end,
          startHourMeter: 0,
          endHourMeter: 10,
          totalHours: 10,
          status: "COMPLETED",
        },
      });

      const trend = await getMonthlyHoursTrend(t.businessId);
      const total = trend.reduce((s, m) => s + m.hours, 0);
      expect(total).toBeCloseTo(10, 1); // counted once across the series, not twice
      expect(trend.find((m) => m.month === thisMonthLabel())!.hours).toBeCloseTo(5, 1);
    } finally {
      await cleanupTenant(t.businessId);
    }
  });
});

describe("getProfitOverview", () => {
  it("subtracts exact service costs from exact revenue", async () => {
    await db.serviceRecord.create({
      data: { businessId: a.businessId, excavatorId: a.excavatorId, serviceDate: new Date(), hourMeterAtService: 10, cost: "0.10" },
    });
    await db.serviceRecord.create({
      data: { businessId: a.businessId, excavatorId: a.excavatorId, serviceDate: new Date(), hourMeterAtService: 11, cost: "0.20" },
    });

    const profit = await getProfitOverview(a.businessId);
    expect(profit.revenue).toBe(0); // bills without work
    expect(profit.expenses).toBe(0.3); // 0.10 + 0.20, not 0.30000000000000004
    expect(profit.netProfit).toBe(-0.3);
    expect(profit.breakdown).toEqual([{ label: "Maintenance", amount: 0.3 }]);

    // Tenant B has no service records.
    const other = await getProfitOverview(b.businessId);
    expect(other.expenses).toBe(0);
  });
});

describe("getAlerts", () => {
  it("only reports the tenant's own pending approvals", async () => {
    // A pending operator reading in tenant B only.
    const session = await createCompletedSession(b);
    await db.dailyWorkLog.create({
      data: { workSessionId: session.id, date: new Date(), hoursWorked: 4, source: "OPERATOR", status: "PENDING" },
    });

    const bAlerts = await getAlerts(b.businessId);
    expect(bAlerts.some((alert) => alert.message === "1 operator reading waiting for approval")).toBe(true);

    const aAlerts = await getAlerts(a.businessId);
    expect(aAlerts.some((alert) => /waiting for approval/.test(alert.message))).toBe(false);

    // The dashboard card counts agree with the alert list.
    expect((await getDashboardSummary(b.businessId)).cards.pendingApprovalsCount).toBe(1);
    expect((await getDashboardSummary(a.businessId)).cards.pendingApprovalsCount).toBe(0);
  });
});

describe("the date filter reaches every figure", () => {
  let t: TestTenant;
  const range = dashboardRangeFromDays;
  const day = (d: string) => new Date(`${d}T00:00:00.000Z`);
  const all = range("2025-01-01", "2026-12-31");

  beforeAll(async () => {
    t = await createTenant("dash-range");
    const { businessId, excavatorId, customerId, siteId, operatorId } = t;
    await db.site.update({ where: { id: siteId }, data: { bucketRate: 1000 } });
    const august = await insertBill(t, { customerId, total: "1000.00", billDate: day("2025-08-31") });
    await insertBill(t, { customerId, total: "500.50", billDate: day("2025-09-01") });
    // August's bill is paid in September.
    await db.payment.create({ data: { businessId, billId: august.id, amount: 1000, date: day("2025-09-10") } });
    await db.bill.update({ where: { id: august.id }, data: { paidAmount: 1000, status: "PAID" } });
    const job = { businessId, excavatorId, customerId, siteId, operatorId, startHourMeter: 0, status: "COMPLETED", attachment: "Bucket" };
    // 10 hours over 10 days, 4 of them in September; never had a daily log.
    await db.workSession.create({ data: { ...job, startDate: day("2025-08-26"), endDate: day("2025-09-04"), totalHours: 10 } });
    // 3 + 5 hours by daily log.
    await db.workSession.create({
      data: {
        ...job, startDate: day("2025-08-30"), endDate: day("2025-09-02"), totalHours: 8,
        dailyLogs: { create: [{ date: day("2025-08-30"), hoursWorked: 3, attachment: "Breaker" }, { date: day("2025-09-02"), hoursWorked: 5, attachment: "Bucket" }] },
      },
    });
  });
  afterAll(async () => {
    if (t) await cleanupTenant(t.businessId);
  });

  const cards = async (from: string, to: string) => (await getDashboardSummary(t.businessId, range(from, to))).cards;

  it("Total and Pending are for the range, and equal the all-time figures over all time", async () => {
    // September: its bill, plus 5 logged hours not billed yet at 1000. The payment was for August's bill.
    // Revenue is only those 5 hours x 1000.
    expect(await cards("2025-09-01", "2025-09-30")).toMatchObject({
      revenueThisMonth: 5000, amountReceivedInRange: 1000, totalAmountInRange: 5500.5, pendingAmountInRange: 5500.5,
    });
    expect((await cards("2025-09-01", "2025-09-30")).totalAmountDetail).toMatchObject({
      billsCount: 1, billed: 500.5, rental: 0, unbilled: 5000, unbilledHours: 5, paid: 0,
    });
    expect(await cards("2025-07-01", "2025-07-31")).toMatchObject({
      revenueThisMonth: 0, amountReceivedInRange: 0, totalAmountInRange: 0, pendingAmountInRange: 0, hoursThisMonth: 0,
    });
    const every = (await getDashboardSummary(t.businessId, all)).cards;
    expect(every.totalAmountInRange).toBe(every.totalRevenueAllTime);
    expect(every.pendingAmountInRange).toBe(every.pendingAmount);
  });

  it("the Total Amount detail splits out GST and monthly hire, and adds up to the card", async () => {
    const g = await createTenant("dash-detail");
    try {
      const bill = { businessId: g.businessId, customerId: g.customerId, billType: "GST", billDate: day("2025-09-05"), letterhead: {} };
      await db.bill.create({ data: { ...bill, billNumber: "G-1", subtotal: 1000, cgst: 90, sgst: 90, totalAmount: 1180, paidAmount: 180, status: "PARTIAL" } });
      await db.bill.create({ data: { ...bill, billNumber: "G-2", subtotal: 100, igst: 18, totalAmount: 118 } });
      const c = (await getDashboardSummary(g.businessId, range("2025-09-01", "2025-09-30"))).cards;
      const d = c.totalAmountDetail;
      expect(d).toMatchObject({ billsCount: 2, billed: 1298, billedBeforeGst: 1100, gst: 198, paid: 180 });
      expect(d.billed + d.rental + d.unbilled).toBe(c.totalAmountInRange);
      expect(c.totalAmountInRange - d.paid).toBe(c.pendingAmountInRange);
      // Pending's Detail: what the customers listed owe is the unpaid part of the bills.
      expect(c.revenueThisMonth).toBe(0); // bills without work
      const owed = await getPaymentCollectionStatus(g.businessId, range("2025-09-01", "2025-09-30"));
      const listed = [...owed.partialCustomers, ...owed.overdueCustomers].reduce((n, x) => n + x.pending, 0);
      expect(listed).toBe(d.billed - d.paid);
      expect(listed + d.rental + d.unbilled).toBe(c.pendingAmountInRange);
    } finally {
      await cleanupTenant(g.businessId);
    }
  });

  it("revenue is hours x set rate + hire, diesel is only an expense, and billing the work changes nothing", async () => {
    const g = await createTenant("dash-revenue");
    try {
      const { businessId, excavatorId, customerId, siteId, operatorId } = g;
      await db.site.update({ where: { id: siteId }, data: { bucketRate: 1000, breakerRate: 1500 } });
      const job = await db.workSession.create({
        data: {
          businessId, excavatorId, customerId, siteId, operatorId, startHourMeter: 0, status: "COMPLETED", attachment: "Bucket",
          startDate: day("2025-09-02"), endDate: day("2025-09-04"), totalHours: 9,
          dailyLogs: {
            create: [
              { date: day("2025-09-02"), hoursWorked: 4, attachment: "Bucket", dieselLiters: 10 },
              { date: day("2025-09-03"), hoursWorked: 2, attachment: "Breaker", dieselLiters: 5.5 },
              { date: day("2025-09-04"), hoursWorked: 3, attachment: "Chaining" },
            ],
          },
        },
      });
      const september = range("2025-09-01", "2025-09-30");
      const get = async () => (await getDashboardSummary(businessId, september)).cards;
      const chart = async () => (await getMonthlyRevenueTrend(businessId, september)).filter((p) => p.revenue).map((p) => p.revenue);

      // No diesel price yet: it costs nothing, and the screen is told so.
      expect((await get()).revenueDetail).toMatchObject({ revenue: 7000, hours: 9, unpricedHours: 3, workValue: 7000, diesel: 0, uncostedLitres: 15.5 });
      // The hours without a rate are named: sites have none for Chaining, so Total does not warn about them.
      const site = (await db.site.findUniqueOrThrow({ where: { id: siteId } })).name;
      expect((await get()).revenueDetail.unpricedWork).toEqual([
        expect.objectContaining({ date: day("2025-09-04"), hours: 3, tool: "Chaining", workType: "OTHER", siteId, site, machine: expect.any(String) }),
      ]);
      expect((await get()).totalAmountDetail.unpricedWork).toEqual([]);
      await db.site.update({ where: { id: siteId }, data: { breakerRate: null } });
      const missing = [expect.objectContaining({ date: day("2025-09-03"), hours: 2, tool: "Breaker", workType: "BREAKER" })];
      expect((await get()).totalAmountDetail).toMatchObject({ unpricedHours: 2, unpricedWork: missing });
      expect((await getProfitOverview(businessId, september)).details.revenue).toMatchObject({
        unpricedHours: 5, unpricedWork: [expect.objectContaining({ tool: "Chaining" }), ...missing],
      });
      expect((await get()).revenueDetail.unpricedWork.map((w) => w.tool)).toEqual(["Chaining", "Breaker"]);
      await db.site.update({ where: { id: siteId }, data: { breakerRate: 1500 } });
      await db.business.update({ where: { id: businessId }, data: { dieselPricePerLitre: 90 } });
      expect((await get()).revenueThisMonth).toBe(7000); // 4 x 1000 + 2 x 1500, diesel not taken off
      expect(await chart()).toEqual([4000, 3000]);
      expect(await getProfitOverview(businessId, september)).toMatchObject({ revenue: 7000, expenses: 1395, netProfit: 5605 }); // 15.5 x 90

      // Billed at another amount, issued or not: still the same.
      const bill = await db.bill.create({
        data: { businessId, customerId, billNumber: "R-1", billType: "NON_GST", billDate: day("2025-09-05"), subtotal: 99, totalAmount: 99, letterhead: {},
          items: { create: { workSessionId: job.id, excavatorId, siteName: "S", fromDate: day("2025-09-02"), toDate: day("2025-09-03"), hours: 9, ratePerHour: 11, amount: 99 } } },
      });
      expect((await get()).revenueThisMonth).toBe(7000);
      expect((await get()).totalAmountInRange).toBe(99);
      await db.bill.delete({ where: { id: bill.id } });

      // A Direct bill and a Summary bill are for work never logged: both count, before GST, less discount.
      // Drafts and cancelled bills do not.
      const own = { businessId, customerId, billType: "GST", billDate: day("2025-09-06"), letterhead: {} };
      await db.bill.create({ data: { ...own, billNumber: "D-1", isDirect: true, subtotal: 2000, transportCharges: 300, cgst: 207, sgst: 207, totalAmount: 2714 } });
      await db.bill.create({
        data: { ...own, billNumber: "S-1", subtotal: 500, discount: 50, totalAmount: 450,
          items: { create: { excavatorId, siteName: "S", fromDate: day("2025-09-06"), toDate: day("2025-09-06"), hours: 1, ratePerHour: 500, amount: 500 } } },
      });
      await db.bill.create({ data: { ...own, billNumber: "D-2", isDirect: true, subtotal: 9000, totalAmount: 9000, lifecycle: "CANCELLED" } });
      await db.bill.create({ data: { ...own, billNumber: "D-3", isDirect: true, subtotal: 9000, totalAmount: 9000, lifecycle: "DRAFT" } });
      expect((await get()).revenueDetail).toMatchObject({ revenue: 9750, workValue: 7000, billLines: 2500, billCharges: 250 });
      expect(await getProfitOverview(businessId, september)).toMatchObject({ revenue: 9750, details: { revenue: { otherBillLines: 2500, charges: 250 } } });
      expect(await chart()).toEqual([4000, 3000, 2750]);
      await db.bill.deleteMany({ where: { businessId } });

      // Recorded purchases replace litres x price, on the card and across the chart.
      await db.excavatorExpense.create({ data: { businessId, excavatorId, type: "DIESEL", amount: 1200, date: day("2025-09-10") } });
      expect((await get()).revenueThisMonth).toBe(7000);
      // Business Profit uses this same revenue, and takes the diesel off once, as an expense.
      const profit = await getProfitOverview(businessId, september);
      expect(profit).toMatchObject({ revenue: 7000, expenses: 1200, netProfit: 5800, breakdown: [{ label: "Diesel", amount: 1200 }], details: { revenue: { workValue: 7000, rental: 0 }, expenses: { diesel: 1200 } } });
      expect(await chart()).toEqual([4000, 3000]);

      // On monthly hire the machine earns its rent, not hours x rate.
      await db.monthlyHire.create({ data: { businessId, excavatorId, rate: 30000, start: day("2025-09-01"), end: day("2025-09-30") } });
      const hired = (await get()).revenueDetail;
      expect(hired).toMatchObject({ hours: 0, hireHours: 9, unpricedHours: 0, workValue: 0, diesel: 1200 });
      expect(hired.rental).toBeGreaterThan(0);
      expect(hired.revenue).toBe(hired.rental);
      expect(hired.hires).toEqual([{ id: excavatorId, name: expect.any(String), rent: hired.rental }]);
    } finally {
      await db.bill.deleteMany({ where: { businessId: g.businessId } });
      await cleanupTenant(g.businessId);
    }
  });

  it("top customers count work that is not billed yet, so nobody is missing before their first bill", async () => {
    // September: a 500.50 bill, and 5 logged hours at 1000 without one.
    const top = await getTopCustomersByRevenue(t.businessId, 5, range("2025-09-01", "2025-09-30"));
    expect(top).toEqual([{ customerId: t.customerId, name: expect.any(String), revenue: 5500.5, received: 0, pending: 5500.5, unbilledHours: 5 }]);
    // Hours only, on work without a rate: still listed.
    await db.site.update({ where: { id: t.siteId }, data: { bucketRate: null } });
    const unpriced = await getTopCustomersByRevenue(t.businessId, 5, range("2025-09-02", "2025-09-30"));
    expect(unpriced).toMatchObject([{ revenue: 0, pending: 0, unbilledHours: 5 }]);
    await db.site.update({ where: { id: t.siteId }, data: { bucketRate: 1000 } });
    expect(await getTopCustomersByRevenue(t.businessId, 5, range("2025-07-01", "2025-07-31"))).toEqual([]);
  });

  it("the charts end today instead of dropping to zero on days that have not come", async () => {
    const today = new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
    const plus = (n: number) => new Date(Date.parse(today) + n * 86_400_000).toISOString().slice(0, 10);
    for (const chart of [getMonthlyHoursTrend, getMonthlyRevenueTrend]) {
      const points = await chart(t.businessId, range(plus(-2), plus(3)));
      expect(points).toHaveLength(3);
      expect(points[2].month).toBe(new Date(today).toLocaleDateString("en-IN", { timeZone: "UTC", day: "numeric", month: "short" }));
      expect(await chart(t.businessId, range(plus(1), plus(3)))).toEqual([]);
    }
  });

  it("hours count only the days inside the range, also in the middle of a long job", async () => {
    expect((await cards("2025-09-01", "2025-09-30")).hoursThisMonth).toBe(9); // 4 of the 10 + 5 logged
    expect((await cards("2025-08-28", "2025-08-28")).hoursThisMonth).toBe(1); // neither start nor end day
    expect((await getDashboardSummary(t.businessId, all)).cards.hoursThisMonth).toBe(18);
  });

  it("the charts and the hours Detail add up to the cards", async () => {
    for (const [from, to, points] of [["2025-08-20", "2025-09-10", 22], ["2025-08-28", "2026-01-15", 6], ["2025-09-02", "2025-09-02", 1]] as const) {
      const r = range(from, to);
      const [c, hours, revenue, machines] = await Promise.all([
        cards(from, to), getMonthlyHoursTrend(t.businessId, r), getMonthlyRevenueTrend(t.businessId, r), getMachineHoursDetail(t.businessId, r),
      ]);
      expect(hours).toHaveLength(points);
      expect(new Set(hours.map((h) => h.month)).size).toBe(points);
      expect(hours.reduce((n, h) => n + h.hours, 0)).toBeCloseTo(c.hoursThisMonth, 2);
      expect(revenue.reduce((n, h) => n + h.revenue, 0)).toBeCloseTo(c.revenueThisMonth, 2);
      expect(machines[0].hours).toBe(c.hoursThisMonth);
    }
  });

  it("recent activity is what happened in the range, by its own date", async () => {
    const september = await getRecentActivity(t.businessId, 20, range("2025-09-01", "2025-09-30"));
    expect(september.map((e) => [e.kind, e.at.toISOString().slice(0, 10)])).toEqual([
      ["payment", "2025-09-10"], ["work-stopped", "2025-09-04"], ["work-stopped", "2025-09-02"], ["bill", "2025-09-01"],
    ]);
    expect(await getRecentActivity(t.businessId, 20, range("2025-07-01", "2025-07-31"))).toEqual([]);
  });
});
