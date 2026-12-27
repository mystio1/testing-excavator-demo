import "../bills/pool";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { dashboardRangeFromDays, getDashboardSummary, getMachineHoursDetail, getMonthlyHoursTrend, salaryCostForRange } from "@/lib/services/dashboard";
import { createSite } from "@/lib/services/sites";
import { getSiteAnalysis, listDailyReadings } from "@/lib/services/siteAnalysis";
import { cleanupTenant, createTenant, type TestTenant } from "../helpers/tenant";

/** Jobs whose hours or diesel are on the job itself rather than on a daily reading must reach Site
 * Analysis and Home, and the two must show the same hours. */

let t: TestTenant;
let siteId: string;
const day = (n: number) => new Date(`2026-10-0${n}T00:00:00.000Z`);
const october = dashboardRangeFromDays("2026-10-01", "2026-10-31");

type Log = { kind?: string; status?: string; hours?: number; diesel?: number; closing?: number };
async function job(n: number, totalHours: number, data: { dieselLiters?: number; remainingDieselLiters?: number }, logs: Log[]) {
  await db.workSession.create({
    data: {
      businessId: t.businessId, excavatorId: t.excavatorId, customerId: t.customerId, operatorId: t.operatorId, siteId,
      startDate: day(n), endDate: day(n), dieselDate: day(n), startHourMeter: 100 * n, endHourMeter: 100 * n + totalHours,
      totalHours, attachment: "Bucket", status: "COMPLETED", ...data,
      dailyLogs: { create: logs.map((l) => ({ date: day(n), kind: l.kind ?? "WORK", status: l.status ?? "APPROVED", hoursWorked: l.hours ?? 0, attachment: "Bucket", dieselLiters: l.diesel, remainingDieselLiters: l.closing })) },
    },
  });
}

beforeAll(async () => {
  t = await createTenant("job-entries");
  const site = await createSite(t.businessId, t.actor, { name: "Job Site", type: "SELF_SITE", status: "ACTIVE", bucketRate: 1000, breakerRate: 2000 });
  if ("error" in site) throw new Error(site.error);
  siteId = site.site.id;
  // Diesel taken on a day (approved), then the owner stopped the job on the meter: 8 h.
  await job(1, 8, { dieselLiters: 40, remainingDieselLiters: 15 }, [{ kind: "DIESEL_ONLY", diesel: 40, closing: 15 }]);
  // The only reading was rejected; stopped on the meter with diesel: 9 h, 12.5 L.
  await job(2, 9, { dieselLiters: 12.5 }, [{ status: "REJECTED", hours: 19, diesel: 15 }]);
  // A reading of 5 h with 10 L, and 20 L more typed on Stop Work.
  await job(3, 5, { dieselLiters: 30, remainingDieselLiters: 7 }, [{ hours: 5, diesel: 10 }]);
  // Still waiting for approval: nothing yet.
  await job(4, 50, {}, [{ status: "PENDING", hours: 50 }]);
});

afterAll(async () => {
  if (t) await cleanupTenant(t.businessId);
});

describe("hours and diesel entered on the job itself", () => {
  it("reach Site Analysis once each", async () => {
    const { summary } = (await getSiteAnalysis(t.businessId, siteId))!;
    expect(summary).toMatchObject({ hours: 22, bucketHours: 22, diesel: 82.5, revenue: 22000, unbilledRevenue: 22000 });
    const { rows } = (await listDailyReadings(t.businessId, siteId, { pageSize: 50 }))!;
    expect(rows.map((r) => [r.date, r.totalHours, r.diesel, r.closingDiesel])).toEqual([
      ["2026-10-03", 5, 30, 7],
      ["2026-10-02", 9, 12.5, null],
      ["2026-10-01", 8, 40, 15],
    ]);
  });

  it("Home shows the same hours: no waiting or rejected reading, no lost job", async () => {
    const [summary, machines, chart] = await Promise.all([
      getDashboardSummary(t.businessId, october),
      getMachineHoursDetail(t.businessId, october),
      getMonthlyHoursTrend(t.businessId, october),
    ]);
    expect(summary.cards.hoursThisMonth).toBe(22);
    expect(summary.siteTotals.totalWorkHours).toBe(22);
    expect(machines.reduce((n, m) => n + m.hours, 0)).toBe(22);
    expect(chart.reduce((n, p) => n + p.hours, 0)).toBe(22);
  });
});

it("salary cost starts on the day an operator joined", async () => {
  await db.operator.updateMany({ where: { businessId: t.businessId }, data: { isArchived: true } });
  await db.operator.create({ data: { businessId: t.businessId, name: "New", mobile: `97${Date.now()}`.slice(0, 12), defaultMonthlySalary: 31000, joiningDate: new Date("2026-10-22T00:00:00.000Z") } });
  const cost = async (from: string, to: string) => (await salaryCostForRange(t.businessId, dashboardRangeFromDays(from, to), new Date("2026-12-31T12:00:00Z"))).toNumber();
  expect(await cost("2026-01-01", "2026-09-30")).toBe(0);
  expect(await cost("2026-10-01", "2026-10-31")).toBe(10000); // 22-31 Oct: 10 of 31 days
  expect(await cost("2026-10-01", "2026-11-30")).toBe(41000);
});
