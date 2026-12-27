import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db";
import { cleanupTenant, createTenant, fakeRequest, setMeter, type TestTenant } from "../helpers/tenant";

/** What the operator's phone relies on when it sends work it saved without a network. */
const who = vi.hoisted(() => ({ businessId: "", operatorId: "" }));
vi.mock("@/lib/api-auth", () => ({
  requireOperatorApi: async () => ({
    session: { ...who, operatorLang: "en", businessFrozen: false },
    actor: { type: "OPERATOR", id: who.operatorId, name: `operator:${who.operatorId}` },
    error: null,
  }),
}));

import { POST as dailyLog } from "@/app/api/operator/daily-log/route";
import { POST as diesel } from "@/app/api/operator/diesel/route";
import { POST as end } from "@/app/api/operator/work/end/route";
import { POST as start } from "@/app/api/operator/work/start/route";

let t: TestTenant;
const send = async (route: (req: Request, ctx: never) => Promise<Response>, body: unknown, key: string = randomUUID()) => {
  const res = await route(fakeRequest("https://app.example.test/api/operator/x", { body, headers: { "idempotency-key": key } }), undefined as never);
  return { status: res.status, replay: res.headers.get("Idempotent-Replay"), body: await res.json() };
};

beforeAll(async () => {
  t = await createTenant("offline");
  Object.assign(who, { businessId: t.businessId, operatorId: t.operatorId });
  await db.excavator.update({ where: { id: t.excavatorId }, data: { currentOperatorId: t.operatorId } });
  await setMeter(t.excavatorId, 100);
});
afterAll(() => cleanupTenant(t.businessId));

describe("work sent later from an operator's phone", () => {
  it("counts once, however often it arrives, even days apart or at the same moment", async () => {
    const key = randomUUID();
    const body = { excavatorId: t.excavatorId, startHourMeter: "100", startDate: "2026-10-01", attachment: "Bucket" };
    const both = await Promise.all([send(start, body, key), send(start, body, key)]);
    expect(both.map((r) => r.status)).toEqual([200, 200]);
    const id = both[0].body.request.id;
    expect(both[1].body.request.id).toBe(id);

    const row = await db.idempotencyKey.findFirstOrThrow({ where: { businessId: t.businessId, key } });
    expect(row.expiresAt.getTime() - Date.now()).toBeGreaterThan(29 * 86_400_000);

    const endKey = randomUUID();
    const endBody = { requestId: id, endHourMeter: "108", endDate: "2026-10-01" };
    expect((await send(end, endBody, endKey)).body.request.status).toBe("PENDING");
    // Without the key this second try would be "already reviewed" and look like a failure.
    expect(await send(end, endBody, endKey)).toMatchObject({ status: 200, replay: "true", body: { request: { id, status: "PENDING" } } });
    expect(await db.operatorWorkRequest.count({ where: { businessId: t.businessId } })).toBe(1);
  });

  it("a refusal is not remembered: the same entry can go through once the cause is put right", async () => {
    const key = randomUUID();
    const body = { excavatorId: t.excavatorId, startHourMeter: "150", startDate: "2026-10-02", attachment: "Bucket" };
    expect((await send(start, body, key)).status).toBe(422);
    await db.operatorWorkRequest.deleteMany({ where: { businessId: t.businessId } });
    await setMeter(t.excavatorId, 150);
    expect((await send(start, body, key)).status).toBe(200);
  });

  it("does not put the work on the machine the operator was moved to meanwhile", async () => {
    const other = await db.excavator.create({ data: { businessId: t.businessId, name: "Other", currentHourMeter: 100 } });
    await db.excavator.update({ where: { id: t.excavatorId }, data: { currentOperatorId: null } });
    await db.excavator.update({ where: { id: other.id }, data: { currentOperatorId: t.operatorId } });
    const before = await db.operatorWorkRequest.count({ where: { businessId: t.businessId } });
    const refused = await send(start, { excavatorId: t.excavatorId, startHourMeter: "100", startDate: "2026-10-03", attachment: "Bucket" });
    expect(refused).toMatchObject({ status: 403, body: { error: expect.stringContaining("not on this machine any more") } });
    expect(await send(diesel, { excavatorId: t.excavatorId, dieselLiters: "20", date: "2026-10-03" })).toMatchObject({ status: 403 });
    expect(await db.operatorWorkRequest.count({ where: { businessId: t.businessId } })).toBe(before);
    // Older apps do not say which machine: they keep working as before.
    expect((await send(start, { startHourMeter: "100", startDate: "2026-10-03", attachment: "Bucket" })).status).toBe(200);
    await db.excavator.update({ where: { id: other.id }, data: { currentOperatorId: null } });
    await db.excavator.update({ where: { id: t.excavatorId }, data: { currentOperatorId: t.operatorId } });
  });

  it("a day's reading sent twice is one reading, not \"already submitted\"", async () => {
    const session = await db.workSession.create({
      data: {
        businessId: t.businessId, excavatorId: t.excavatorId, customerId: t.customerId, siteId: t.siteId, operatorId: t.operatorId,
        startDate: new Date("2026-10-04"), startHourMeter: 150, status: "ACTIVE",
      },
    });
    const key = randomUUID();
    const body = { workSessionId: session.id, date: "2026-10-04", startHourMeter: "150", endHourMeter: "157", attachment: "Bucket" };
    expect(await send(dailyLog, body, key)).toMatchObject({ status: 200, body: { hoursWorked: 7 } });
    expect(await send(dailyLog, body, key)).toMatchObject({ status: 200, replay: "true", body: { hoursWorked: 7 } });
    expect((await send(dailyLog, body)).status).toBe(409);
    expect(await db.dailyWorkLog.count({ where: { workSessionId: session.id } })).toBe(1);
  });
});
