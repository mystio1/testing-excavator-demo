import "./pool";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db";
import { recordedRows } from "@/components/bill/editor/bill-math";
import { createBill, createDirectBill, createSummaryBill } from "@/lib/services/bills";
import type { RecordedLine, RecordedLines } from "@/lib/services/recordedLines";
import { GET } from "@/app/api/bills/summary/hours/route";
import { cleanupTenant, createCompletedSession, createTenant, type TestTenant } from "../helpers/tenant";
import { billInput, directInput, ok, summaryInput } from "./helpers";
import { body, ctx, req } from "./route-helpers";
import { actAs } from "./session-mock";

vi.mock("@/lib/session", () => import("./session-mock"));

/** Summary Bill: recorded work filled in from customer, machines and dates. */

let t: TestTenant;
let other: TestTenant;
beforeAll(async () => {
  t = await createTenant("recorded");
  other = await createTenant("recorded-other");
  await db.site.update({ where: { id: t.siteId }, data: { bucketRate: 1200, customerId: t.customerId } });
});
afterAll(async () => {
  await cleanupTenant(t.businessId);
  await cleanupTenant(other.businessId);
  await db.$disconnect();
});

const work = async (attachment: string | null, totalHours: number, day: string, dieselLiters?: number) => {
  const s = await createCompletedSession(t, { totalHours });
  return db.workSession.update({ where: { id: s.id }, data: { attachment, startDate: new Date(day), endDate: new Date(day), dieselLiters } });
};
const fetchLines = async (over: Record<string, string> = {}) => {
  const q = new URLSearchParams({ customerId: t.customerId, machineIds: t.excavatorId, from: "2026-10-01", to: "2026-10-31", ...over });
  const res = await GET(req("GET", `/api/bills/summary/hours?${q}`), ctx({}));
  return { status: res.status, data: await body<RecordedLines>(res) };
};

describe("GET /api/bills/summary/hours", () => {
  it("returns unbilled work per day with its tool, site, rate and diesel", async () => {
    actAs(t);
    await work("Bucket", 5, "2026-10-01", 40);
    await work("bucket", 2.5, "2026-10-01");
    await work("chaining", 2, "2026-10-02");
    await work("Bucket", 9, "2026-11-01"); // outside the dates
    const billed = await work("Bucket", 7, "2026-10-03", 99);
    ok(await createBill(t.businessId, t.actor, billInput(t, [billed.id])));

    const { status, data } = await fetchLines();
    expect(status).toBe(200);
    const line = { excavatorId: t.excavatorId, siteName: "Test Site" };
    expect(data.lines).toEqual([
      { ...line, date: "2026-10-01", attachment: "Bucket", hours: 7.5, rate: 1200 },
      { ...line, date: "2026-10-02", attachment: "Chaining", hours: 2, rate: null },
    ]);
    expect(data.diesel).toEqual([{ excavatorId: t.excavatorId, date: "2026-10-01", litres: 40 }]);
    expect(data.otherBills).toEqual([]);
  });

  it("warns about hand-made bills for the same machine and dates, but not the one being edited", async () => {
    actAs(t);
    const direct = ok(await createDirectBill(t.businessId, t.actor, directInput(t))).bill;
    const summary = ok(await createSummaryBill(t.businessId, t.actor, summaryInput(t))).bill;
    expect((await fetchLines()).data.otherBills.sort()).toEqual([direct.billNumber, summary.billNumber].sort());
    expect((await fetchLines({ billId: summary.id })).data.otherBills).toEqual([direct.billNumber]);
    expect((await fetchLines({ from: "2026-10-20" })).data.otherBills).toEqual([]);
  });

  it("shows another business nothing, needs a signed-in owner, and checks the dates", async () => {
    actAs(other);
    expect((await fetchLines()).data).toEqual({ lines: [], diesel: [], otherBills: [] });
    actAs(null);
    expect((await fetchLines()).status).toBe(401);
    actAs(t);
    expect((await fetchLines({ from: "2026-11-01" })).status).toBe(422);
    expect((await fetchLines({ machineIds: "" })).status).toBe(422);
  });
});

describe("recordedRows", () => {
  const line = (date: string, over: Partial<RecordedLine> = {}): RecordedLine => ({
    excavatorId: "m1", siteName: "A", date, attachment: "Bucket", hours: 8.1, rate: 1200, ...over,
  });
  const lines = [line("2026-10-01"), line("2026-10-02", { hours: 8.2 }), line("2026-10-02", { attachment: "Chaining", rate: null })];
  let key = 0;
  const build = (perDay: boolean, existing = [] as ReturnType<typeof recordedRows>["rows"]) => recordedRows(lines, existing, perDay, () => ++key).rows;

  it("makes a row per day, or one per tool for the whole period", () => {
    expect(build(true)).toHaveLength(3);
    expect(build(false).map((r) => [r.attachment, r.fromDate, r.toDate, r.hours, r.rate])).toEqual([
      ["Bucket", "2026-10-01", "2026-10-02", "16.3", "1200"],
      ["Chaining", "2026-10-02", "2026-10-02", "8.1", ""],
    ]);
  });

  it("never adds the same work twice", () => {
    expect(build(true, build(true))).toEqual([]);
    expect(build(true, build(false))).toEqual([]);
    expect(build(true, build(true).slice(0, 1))).toHaveLength(2);
  });
});
