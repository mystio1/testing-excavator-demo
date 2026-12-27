import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db";
import { businessDay, dueMonth } from "@/lib/monthly";
import {
  changeHire, decideExtra, getDueReading, getMonthlyAlerts, getMonthlyReadings, hiresFor, hireTotal, monthlySchema,
  recordReading, removeReading,
} from "@/lib/services/monthly";
import { POST as operatorPOST } from "@/app/api/operator/monthly-reading/route";
import { GET as operatorHomeGET } from "@/app/api/operator/home/route";
import { cleanupTenant, createTenant, fakeRequest, type TestTenant } from "../helpers/tenant";
import { auditRows, failed, newMachine, ok } from "./helpers";

const operatorSession = vi.hoisted(() => ({ current: null as null | Record<string, unknown> }));
vi.mock("@/lib/session", () => ({
  getValidBusinessSession: async () => null,
  getValidOperatorSession: async () => operatorSession.current,
}));

const D = (s: string) => new Date(s);
const iso = (d: Date) => d.toISOString().slice(0, 10);
const month = (m: ReturnType<typeof dueMonth>) => m && [iso(m.start), iso(m.end)];

describe("dueMonth", () => {
  const hire = { start: D("2026-01-10"), end: null, startMeter: 100 };
  it("asks the day after the hire month ends, not before", () => {
    expect(dueMonth(hire, null, "2026-02-09")).toBeNull();
    expect(month(dueMonth(hire, null, "2026-02-10"))).toEqual(["2026-01-10", "2026-02-09"]);
  });
  it("asks for missed months one at a time, oldest first", () => {
    expect(month(dueMonth(hire, null, "2026-04-20"))).toEqual(["2026-01-10", "2026-02-09"]);
    expect(month(dueMonth(hire, D("2026-02-09"), "2026-04-20"))).toEqual(["2026-02-10", "2026-03-09"]);
    expect(dueMonth(hire, D("2026-04-09"), "2026-04-20")).toBeNull();
  });
  it("keeps the day for a hire that starts on the 31st, with no gap or overlap", () => {
    const h = { ...hire, start: D("2026-01-31") };
    expect(month(dueMonth(h, null, "2026-06-01"))).toEqual(["2026-01-31", "2026-02-27"]);
    expect(month(dueMonth(h, D("2026-02-27"), "2026-06-01"))).toEqual(["2026-02-28", "2026-03-30"]);
    expect(month(dueMonth(h, D("2026-03-30"), "2026-06-01"))).toEqual(["2026-03-31", "2026-04-29"]);
  });
  it("asks for the last, shorter month as soon as the hire is ended", () => {
    const h = { ...hire, end: D("2026-02-20") };
    expect(month(dueMonth(h, D("2026-02-09"), "2026-02-20"))).toEqual(["2026-02-10", "2026-02-20"]);
    expect(dueMonth(h, D("2026-02-20"), "2026-08-01")).toBeNull();
  });
  it("asks an older hire only for its latest finished month, and an ended one for nothing", () => {
    const h = { ...hire, startMeter: null };
    expect(month(dueMonth(h, null, "2026-04-20"))).toEqual(["2026-03-10", "2026-04-09"]);
    expect(dueMonth({ ...h, end: D("2026-04-01") }, null, "2026-04-20")).toBeNull();
  });
});

describe("month-end readings", () => {
  let t: TestTenant;
  beforeAll(async () => { t = await createTenant("monthly-reading"); });
  afterAll(() => cleanupTenant(t.businessId));
  beforeEach(() => { operatorSession.current = null; });

  /** Two finished months and part of a third, whatever day the test runs. */
  const start = new Date(businessDay());
  start.setUTCDate(1);
  start.setUTCMonth(start.getUTCMonth() - 2);

  async function hired(terms: Record<string, unknown> = {}) {
    const m = await newMachine(t, { currentHourMeter: 1000 });
    const input = monthlySchema.parse({ mode: "start", date: iso(start), rate: 90000, startMeter: 1000, ...terms });
    ok(await changeHire(t.businessId, m.id, input, t.actor));
    return m.id;
  }
  const enter = async (id: string, endMeter: number, over: Record<string, unknown> = {}) => {
    const due = (await getDueReading(t.businessId, id))!;
    return recordReading(t.businessId, id, { hireId: due.hireId, periodStart: due.periodStart, endMeter, ...over }, t.actor);
  };
  const revenue = async (id: string) =>
    hireTotal(await hiresFor(t.businessId, id), D("1900-01-01"), D("9999-12-31"));

  it("records each month from the previous reading and leaves the machine's own meter alone", async () => {
    const id = await hired();
    expect(await getDueReading(t.businessId, id)).toMatchObject({ periodStart: iso(start), previousMeter: 1000 });
    ok(await enter(id, 1180.5));
    expect(await getDueReading(t.businessId, id)).toMatchObject({ previousMeter: 1180.5 });
    ok(await enter(id, 1300));
    const { due, readings } = await getMonthlyReadings(t.businessId, id);
    expect(due).toBeNull();
    expect(readings.map((r) => [r.hours, r.extraDecision, r.canRemove])).toEqual([[119.5, null, true], [180.5, null, false]]);
    expect((await db.excavator.findUniqueOrThrow({ where: { id } })).currentHourMeter).toBe(1000);
  });

  it("refuses a second entry for the same month, also when both arrive together", async () => {
    const id = await hired();
    const due = (await getDueReading(t.businessId, id))!;
    const body = { hireId: due.hireId, periodStart: due.periodStart, endMeter: 1100 };
    const both = await Promise.all([1, 2].map(() => recordReading(t.businessId, id, body, t.actor)));
    expect(both.filter((r) => "error" in r)).toHaveLength(1);
    expect(await db.monthlyReading.count({ where: { hireId: due.hireId } })).toBe(1);
  });

  it("refuses a reading below the previous one or with more hours than the month has", async () => {
    const id = await hired();
    expect(failed(await enter(id, 999)).code).toBe("VALIDATION_FAILED");
    expect(failed(await enter(id, 5000)).code).toBe("VALIDATION_FAILED");
    ok(await enter(id, 60, { startMeter: 10 })); // the owner corrects the previous reading (a replaced meter)
    expect((await getMonthlyReadings(t.businessId, id)).readings[0]).toMatchObject({ startMeter: 10, hours: 50 });
  });

  it("asks about extra only above the limit, and counts it as revenue only when charged", async () => {
    const id = await hired({ hourLimit: 200, extraRate: 1500 });
    const rent = await revenue(id);
    expect(ok(await enter(id, 1200)).extraHours).toBe(0); // exactly at the limit
    expect(ok(await enter(id, 1412.5)).extraHours).toBe(12.5);
    const [r] = (await getMonthlyReadings(t.businessId, id)).readings;
    expect(r).toMatchObject({ extraDecision: "PENDING", suggestedAmount: 18750 });
    const about = async () => (await getMonthlyAlerts(t.businessId)).some((a) => a.href.endsWith(id) && a.message.includes("12.5 hrs over"));
    expect(await about()).toBe(true);
    expect(await revenue(id)).toBe(rent);

    ok(await decideExtra(t.businessId, id, { readingId: r.id, charge: true, amount: 18000.55 }, t.actor));
    expect(await revenue(id)).toBeCloseTo(rent + 18000.55, 2);
    expect(await about()).toBe(false);
    const inMonth = hireTotal(await hiresFor(t.businessId, id), D(r.periodEnd), D(r.periodEnd));
    expect(inMonth).toBeGreaterThan(18000.55); // on the day the month ended, beside that day's rent
    ok(await decideExtra(t.businessId, id, { readingId: r.id, charge: false }, t.actor));
    expect(await revenue(id)).toBe(rent);
    expect((await auditRows(t.businessId, "MonthlyReading", r.id)).length).toBe(3);
  });

  it("removes only the newest reading, and asks for that month again", async () => {
    const id = await hired();
    ok(await enter(id, 1100));
    ok(await enter(id, 1200));
    const [second, first] = (await getMonthlyReadings(t.businessId, id)).readings;
    expect(failed(await removeReading(t.businessId, id, first.id, t.actor)).code).toBe("CONFLICT");
    ok(await removeReading(t.businessId, id, second.id, t.actor));
    expect((await getDueReading(t.businessId, id))?.periodStart).toBe(second.periodStart);
  });

  it("does not ask for a reading at the start: it takes the machine's meter as it stood then", async () => {
    const id = await hired({ startMeter: undefined });
    await db.excavator.update({ where: { id }, data: { currentHourMeter: 1090 } }); // work recorded since
    expect((await getDueReading(t.businessId, id))?.previousMeter).toBe(1000);
  });

  it("asks for the reading in the first month only once Monthly Mode is ended, for an older hire too", async () => {
    for (const older of [false, true]) {
      const id = await hired({ startMeter: undefined, date: businessDay() });
      const hire = await db.monthlyHire.findFirstOrThrow({ where: { excavatorId: id } });
      if (older) await db.monthlyHire.update({ where: { id: hire.id }, data: { startMeter: null } });
      expect(await getDueReading(t.businessId, id)).toBeNull();
      ok(await changeHire(t.businessId, id, { mode: "end", hireId: hire.id, date: businessDay() }, t.actor));
      expect(await getDueReading(t.businessId, id)).toMatchObject({ periodEnd: businessDay(), previousMeter: 1000 });
      ok(await enter(id, 1008));
      expect(await getDueReading(t.businessId, id)).toBeNull();
    }
  });

  it("continues from the machine's last known meter when an older hire has no opening reading", async () => {
    const id = await hired();
    await db.monthlyHire.updateMany({ where: { excavatorId: id }, data: { startMeter: null } });
    await db.excavator.update({ where: { id }, data: { currentHourMeter: 14042 } });
    expect((await getDueReading(t.businessId, id))?.previousMeter).toBe(14042);
    expect(failed(await enter(id, 14000)).code).toBe("VALIDATION_FAILED");
    ok(await enter(id, 14200));
    expect((await getMonthlyReadings(t.businessId, id)).readings[0]).toMatchObject({ startMeter: 14042, endMeter: 14200, hours: 158 });
  });

  it("lets the owner correct the monthly rate; it counts from the first day and is audited", async () => {
    const id = await hired();
    const hire = await db.monthlyHire.findFirstOrThrow({ where: { excavatorId: id } });
    const update = (extra: object) => changeHire(t.businessId, id, { mode: "update", hireId: hire.id, ...extra }, t.actor);
    ok(await update({ rate: 123456.5 }));
    expect((await hiresFor(t.businessId, id))[0].rate).toBe(123456.5);
    const [log] = await db.auditLog.findMany({ where: { businessId: t.businessId, entityId: hire.id, action: "monthlyHire.update" } });
    expect(Number((log.after as { rate: string }).rate)).toBe(123456.5);
    // An app that does not send a rate leaves it alone; nonsense is refused.
    ok(await update({ hourLimit: 200 }));
    expect((await hiresFor(t.businessId, id))[0].rate).toBe(123456.5);
    for (const rate of [0, -5, "abc", null]) expect(monthlySchema.safeParse({ mode: "update", hireId: hire.id, rate }).success).toBe(false);
  });

  it("lets a running hire get a limit later, and refuses to end before a saved month", async () => {
    const id = await hired({ startMeter: undefined });
    const hire = await db.monthlyHire.findFirstOrThrow({ where: { excavatorId: id } });
    ok(await changeHire(t.businessId, id, { mode: "update", hireId: hire.id, startMeter: 900, hourLimit: 50, extraRate: null }, t.actor));
    expect(ok(await enter(id, 1000)).extraHours).toBe(50);
    expect(failed(await changeHire(t.businessId, id, { mode: "end", hireId: hire.id, date: iso(start) }, t.actor)).code).toBe("CONFLICT");
  });

  it("asks the assigned operator, without showing limits or money, and only for their machine", async () => {
    const id = await hired({ hourLimit: 100, extraRate: 1500 });
    const elsewhere = await hired();
    await db.excavator.updateMany({ where: { businessId: t.businessId }, data: { currentOperatorId: null } });
    await db.excavator.update({ where: { id }, data: { currentOperatorId: t.operatorId } });
    operatorSession.current = { operatorId: t.operatorId, businessId: t.businessId, businessFrozen: false, operatorLang: "en" };

    const home = await (await operatorHomeGET(fakeRequest("http://x/api/operator/home", { method: "GET" }), undefined)).json();
    expect(Object.keys(home.monthlyReading).sort()).toEqual(["hireId", "periodEnd", "periodStart", "previousMeter"]);
    const post = (body: object) => operatorPOST(fakeRequest("http://x/api/operator/monthly-reading", { body }), undefined);
    const other = (await getDueReading(t.businessId, elsewhere))!;
    expect((await post({ hireId: other.hireId, periodStart: other.periodStart, endMeter: 1100 })).status).toBe(404);

    const res = await post({ hireId: home.monthlyReading.hireId, periodStart: home.monthlyReading.periodStart, endMeter: 1150, startMeter: 5 });
    expect([res.status, await res.json()]).toEqual([200, { ok: true }]);
    expect((await getMonthlyReadings(t.businessId, id)).readings[0]).toMatchObject({
      startMeter: 1000, hours: 150, extraHours: 50, extraDecision: "PENDING", enteredBy: "Test Operator (operator)",
    });
  });
});
