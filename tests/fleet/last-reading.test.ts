import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AuditActor } from "@/lib/audit";
import { db } from "@/lib/db";
import { lastReadingFor } from "@/lib/last-reading";
import { otMsg } from "@/lib/i18n/operator";
import { approveWorkRequest, editOperatorWorkRequest, endOperatorWork, startOperatorWork } from "@/lib/services/operatorWorkRequests";
import { createCustomComponent, createServiceRecord } from "@/lib/services/serviceRecords";
import { addDailyLog, deleteWorkSession, getOperatorPortalState, rejectDailyLog, startWork, stopWork, submitDailyLog } from "@/lib/services/workSessions";
import { startOperatorWorkSchema } from "@/lib/validation/operatorWorkRequest";
import { operatorDailyLogSchema } from "@/lib/validation/workSession";
import { cleanupTenant, createTenant, type TestTenant } from "../helpers/tenant";
import { auditRows, failed, newMachine, ok } from "./helpers";

/** Every start reading follows the last ending reading, whoever enters it. */

let t: TestTenant;
let operator: AuditActor;

beforeAll(async () => {
  t = await createTenant("last-reading");
  operator = { type: "OPERATOR", id: t.operatorId, name: "Op" };
});
afterAll(async () => {
  await cleanupTenant(t.businessId);
});

/** The operator drives one machine at a time, so a new one takes them off the last. */
async function machineAt(reading = 100) {
  await db.excavator.updateMany({ where: { businessId: t.businessId }, data: { currentOperatorId: null } });
  return newMachine(t, { currentHourMeter: reading });
}
const meter = async (id: string) => (await db.excavator.findUniqueOrThrow({ where: { id } })).currentHourMeter;
const start = (excavatorId: string, startHourMeter: number, over: { startDate?: string; meterCorrected?: boolean } = {}) =>
  startWork(t.businessId, t.actor, { excavatorId, customerId: t.customerId, siteName: "S", startDate: "2026-10-01", startHourMeter, ...over });
const log = (workSessionId: string, day: number, startHourMeter: number, endHourMeter: number, meterCorrected?: boolean) =>
  addDailyLog(t.businessId, t.actor, { workSessionId, date: `2026-10-0${day}`, startHourMeter, endHourMeter, meterCorrected });
const opStart = (startHourMeter: number, startDate = "2026-10-01") =>
  startOperatorWork(t.businessId, t.operatorId, operator, { startDate, startHourMeter, attachment: "Bucket" });
const opEnd = (requestId: string, endHourMeter: number) => endOperatorWork(t.businessId, t.operatorId, operator, { requestId, endHourMeter });
const approve = (requestId: string, startHourMeter: number, endHourMeter: number) =>
  approveWorkRequest(t.businessId, t.actor, { requestId, customerId: t.customerId, siteName: "S", startHourMeter, endHourMeter, attachment: "Bucket" });

describe("lastReadingFor", () => {
  const row = (date: string, startHourMeter: number | null, endHourMeter: number | null, over = {}) => ({ date, startHourMeter, endHourMeter, status: "APPROVED", kind: "WORK", ...over });

  it("is the job's start, then each day's ending; rejected and diesel-only entries do not count", () => {
    const job = { startHourMeter: 100 };
    expect(lastReadingFor(job, [], "2026-10-02")).toEqual({ reading: 100, exact: true, next: null });
    const rows = [row("2026-10-04T00:00:00.000Z", 108, 115, { status: "PENDING" }), row("2026-10-02T00:00:00.000Z", 100, 108)];
    expect(lastReadingFor(job, rows, "2026-10-05").reading).toBe(115);
    expect(lastReadingFor(job, rows, "2026-10-03")).toEqual({ reading: 108, exact: true, next: { date: "2026-10-04", reading: 108 } });
    const ignored = [row("2026-10-05", 115, 999, { status: "REJECTED" }), row("2026-10-05", 90, 90, { kind: "DIESEL_ONLY" })];
    expect(lastReadingFor(job, [...rows, ...ignored], "2026-10-06").reading).toBe(115);
  });

  it("only sets a floor after a day entered by clock time", () => {
    expect(lastReadingFor({ startHourMeter: 100 }, [row("2026-10-02", 100, 108), row("2026-10-03", null, null)], "2026-10-04")).toMatchObject({ reading: 108, exact: false });
  });
});

describe("the owner's entries", () => {
  it("each day must start at the last ending reading", async () => {
    const m = await machineAt();
    const { session } = ok(await start(m.id, 100));
    ok(await log(session.id, 1, 100, 108.55));
    for (const wrong of [100, 108, 109]) {
      expect(failed(await log(session.id, 2, wrong, 115))).toMatchObject({ code: "VALIDATION_FAILED", error: "The start reading must be 108.55, the last ending reading" });
    }
    ok(await log(session.id, 2, 108.55, 115));
    expect(await meter(m.id)).toBe(115);
    expect(failed(await stopWork(t.businessId, t.actor, { workSessionId: session.id, endDate: "2026-10-03", endHourMeter: 110 })).error).toContain("115");
  });

  it("a different start needs the owner's tick, and the audit says so", async () => {
    const m = await machineAt();
    expect(failed(await start(m.id, 90)).error).toContain("must be 100");
    const { session } = ok(await start(m.id, 90, { meterCorrected: true }));
    const { logId } = ok(await log(session.id, 1, 95, 99, true));
    expect((await auditRows(t.businessId, "WorkSession", session.id))[0].details).toMatchObject({ meterCorrected: true });
    expect((await auditRows(t.businessId, "DailyWorkLog", logId))[0].details).toMatchObject({ meterCorrected: true });
  });

  it("a missed day fits between its neighbours", async () => {
    const m = await machineAt();
    const { session } = ok(await start(m.id, 100));
    ok(await log(session.id, 1, 100, 108));
    ok(await log(session.id, 4, 112, 120, true));
    expect(failed(await log(session.id, 2, 108, 113)).error).toContain("04-10-2026 already starts at 112");
    ok(await log(session.id, 2, 108, 112));
    expect(await meter(m.id)).toBe(120);
  });

  it("a service in the middle of a job does not swallow the hours before it", async () => {
    const m = await machineAt();
    const { session } = ok(await start(m.id, 100));
    ok(await log(session.id, 1, 100, 108));
    const item = await createCustomComponent(t.businessId, { name: "Mid-job filter", category: "Engine" });
    ok(await createServiceRecord(t.businessId, t.actor, {
      excavatorId: m.id,
      serviceDate: "2026-10-02",
      hourMeterAtService: 112,
      items: [{ serviceItemId: item.id, action: "Replaced", cost: 0 }],
    }));
    expect(await meter(m.id)).toBe(112);
    expect((await getOperatorPortalState(t.operatorId, t.businessId)).latestEndMeter).toBe(108);
    ok(await log(session.id, 2, 108, 116));
  });

  it("an old job entered late leaves the meter alone; deleting the latest job takes its meter back", async () => {
    const m = await machineAt();
    const latest = ok(await start(m.id, 100, { startDate: "2026-10-05" })).session;
    ok(await stopWork(t.businessId, t.actor, { workSessionId: latest.id, endDate: "2026-10-05", endHourMeter: 110 }));
    const old = ok(await start(m.id, 90, { startDate: "2026-10-02", meterCorrected: true })).session;
    expect(await meter(m.id)).toBe(110);
    ok(await log(old.id, 2, 90, 95));
    ok(await stopWork(t.businessId, t.actor, { workSessionId: old.id, endDate: "2026-10-02", endHourMeter: 100 }));
    expect(await meter(m.id)).toBe(110);

    ok(await deleteWorkSession(t.businessId, t.actor, old.id));
    expect(await meter(m.id)).toBe(110);
    ok(await deleteWorkSession(t.businessId, t.actor, latest.id));
    expect(await meter(m.id)).toBe(100);
  });
});

describe("the operator's entries", () => {
  it("follow the last ending reading, with no way around it", async () => {
    const m = await machineAt();
    const { session } = ok(await start(m.id, 100));
    const submit = (day: number, startHourMeter: number, endHourMeter: number) =>
      submitDailyLog(t.operatorId, { workSessionId: session.id, date: `2026-10-0${day}`, startHourMeter, endHourMeter, attachment: "Bucket" });
    ok(await submit(1, 100, 108));
    const first = await db.dailyWorkLog.findFirstOrThrow({ where: { workSessionId: session.id } });
    expect(failed(await submit(2, 100, 115)).error).toContain("must be 108");
    // A rejected reading is out of the chain again.
    ok(await rejectDailyLog(t.businessId, t.actor, first.id));
    expect(failed(await submit(2, 108, 115)).error).toContain("must be 100");

    // The owner's tick is dropped from anything an operator sends.
    const body = { workSessionId: "s", date: "2026-10-01", startHourMeter: 1, endHourMeter: 2, attachment: "Bucket", meterCorrected: true };
    expect(operatorDailyLogSchema.parse(body)).not.toHaveProperty("meterCorrected");
    expect(startOperatorWorkSchema.parse({ startDate: "2026-10-01", startHourMeter: 1, attachment: "Bucket", meterCorrected: true })).not.toHaveProperty("meterCorrected");
  });

  it("the next job goes on from work still waiting, and approving out of order never turns the meter back", async () => {
    const m = await machineAt();
    const a = ok(await opStart(100)).request;
    ok(await opEnd(a.id, 108));
    expect((await getOperatorPortalState(t.operatorId, t.businessId)).latestEndMeter).toBe(108);
    expect(failed(await opStart(100)).error).toContain("must be 108");
    const b = ok(await opStart(108)).request;
    ok(await opEnd(b.id, 115));
    const c = ok(await opStart(115)).request;

    ok(await approve(b.id, 108, 115));
    ok(await approve(a.id, 100, 108));
    expect(await db.excavator.findUniqueOrThrow({ where: { id: m.id } })).toMatchObject({ currentHourMeter: 115, status: "WORKING" });
    ok(await opEnd(c.id, 120));
    ok(await approve(c.id, 115, 120));
    expect(await db.excavator.findUniqueOrThrow({ where: { id: m.id } })).toMatchObject({ currentHourMeter: 120, status: "IDLE" });
  });

  it("correcting a mistyped ending moves the next job's start with it", async () => {
    const m = await machineAt();
    const a = ok(await opStart(100)).request;
    ok(await opEnd(a.id, 1085));
    const b = ok(await opStart(1085)).request;
    ok(await editOperatorWorkRequest(t.businessId, t.operatorId, operator, { requestId: a.id, attachment: "Bucket", startHourMeter: 100, endHourMeter: 108.5 }));
    const startOf = async () => (await db.operatorWorkRequest.findUniqueOrThrow({ where: { id: b.id } })).startHourMeter;
    expect(await startOf()).toBe(108.5);
    expect(await meter(m.id)).toBe(108.5);

    // The same when the owner corrects it while approving.
    ok(await approve(a.id, 100, 108));
    expect(await startOf()).toBe(108);
    expect(await meter(m.id)).toBe(108);
    ok(await opEnd(b.id, 112));
  });

  it("the refusal is translated with its number", () => {
    const text = "The start reading must be 108.55, the last ending reading";
    for (const lang of ["hi", "mr"] as const) {
      expect(otMsg(lang, text)).toContain("108.55");
      expect(otMsg(lang, text)).not.toContain("reading");
    }
  });
});
