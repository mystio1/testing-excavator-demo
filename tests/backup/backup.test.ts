import "../bills/pool";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { Client } from "pg";
import { Prisma } from "@/generated/prisma/client";
import { db } from "@/lib/db";
import { BACKUP_MODELS, type BackupFile } from "@/lib/services/backup";
import { addPayment, createSummaryBill } from "@/lib/services/bills";
import { purgeExpired } from "@/lib/services/purgeExpired";
import { runChecks } from "../../scripts/lib/integrity-checks.mjs";
import { cleanupTenant, createCompletedSession, createTenant, type TestTenant } from "../helpers/tenant";
import { actAs } from "../bills/session-mock";
import { body, req, type ErrorBody } from "../bills/route-helpers";

vi.mock("@/lib/session", () => import("../bills/session-mock"));

import { GET } from "@/app/api/settings/backup/route";
import { POST } from "@/app/api/settings/backup/restore/route";

const LOGO = `data:image/png;base64,${"A".repeat(5000)}`;
let a: TestTenant;
let b: TestTenant;
let billId: string;

const backup = async (t: TestTenant) => {
  actAs(t);
  const res = await GET(req("GET", "/api/settings/backup"), {});
  expect(res.status).toBe(200);
  return res.text();
};
const restore = (t: TestTenant, rawBody: string) => {
  actAs(t);
  return POST(req("POST", "/api/settings/backup/restore", { rawBody }), {});
};
/** The parts of a backup that describe records, so two can be compared. */
const records = (text: string) => {
  const { business, tables, images } = JSON.parse(text) as BackupFile;
  return { business, tables, images };
};

beforeAll(async () => {
  a = await createTenant("backup-a");
  b = await createTenant("backup-b");
  const { businessId, excavatorId, operatorId, customerId, siteId } = a;
  const day = (d: string) => new Date(d);
  await db.business.update({ where: { id: businessId }, data: { logoLeftUrl: LOGO, billTagline: "Before", maxOperators: 7 } });
  await db.operator.update({ where: { id: operatorId }, data: { pinHash: "pin-secret", canLogin: true, tokenVersion: 4 } });
  await db.site.update({ where: { id: siteId }, data: { customerId } });
  await db.excavator.update({
    where: { id: excavatorId },
    data: { currentOperatorId: operatorId, currentSiteId: siteId, hourlyRates: { Bucket: 900 } },
  });
  const session = await createCompletedSession(a);
  await db.dailyWorkLog.create({ data: { workSessionId: session.id, date: day("2026-10-01"), hoursWorked: 8 } });
  await db.workAttachment.create({ data: { businessId, workSessionId: session.id, kind: "PHOTO", dataUrl: `${LOGO}B` } });
  await db.siteRateHistory.create({ data: { businessId, siteId, bucketRate: 900.55, effectiveFrom: day("2026-09-01") } });
  await db.monthlyHire.create({
    data: {
      businessId, excavatorId, rate: 90000, start: day("2026-08-01"), end: day("2026-08-31"),
      readings: {
        create: {
          businessId, periodStart: day("2026-08-01"), periodEnd: day("2026-08-31"), endMeter: 90,
          enteredByType: "OWNER", enteredByName: "x",
        },
      },
    },
  });
  // Ids chosen so that the carried period sorts before the one it was carried from.
  const period = { businessId, operatorId, monthlySalary: 20000, startDate: day("2026-01-01") };
  await db.operatorWorkingPeriod.create({ data: { ...period, id: `z-${businessId}`, status: "CLOSED", endDate: day("2026-02-01") } });
  await db.operatorWorkingPeriod.create({
    data: { ...period, id: `a-${businessId}`, startDate: day("2026-03-01"), openingSourcePeriodId: `z-${businessId}` },
  });
  await db.operatorLeave.create({ data: { businessId, operatorId, startDate: day("2026-02-02"), endDate: day("2026-02-28") } });
  await db.operatorAssignment.create({ data: { businessId, excavatorId, operatorId, startDate: day("2026-03-01") } });
  const category = await db.transactionCategory.create({ data: { businessId, name: "Advance" } });
  await db.operatorTransaction.create({
    data: { businessId, operatorId, categoryId: category.id, amount: 1234.56, date: day("2026-03-05") },
  });
  await db.operatorWorkRequest.create({
    data: {
      businessId, excavatorId, operatorId, startDate: day("2026-10-01"), startHourMeter: 100,
      workSessionId: session.id, status: "APPROVED",
    },
  });
  const part = await db.serviceItem.create({ data: { businessId, name: "Engine Oil" } });
  await db.serviceRecord.create({
    data: {
      businessId, excavatorId, serviceDate: day("2026-07-01"), hourMeterAtService: 80,
      items: { create: { serviceItemId: part.id } },
    },
  });
  await db.excavatorExpense.create({ data: { businessId, excavatorId, date: day("2026-07-01"), type: "DIESEL", amount: 500 } });
  const bank = await db.bankAccount.create({
    data: { businessId, label: "Main", accountHolderName: "x", accountNumber: "1", ifsc: "X", bankName: "X" },
  });

  const made = await createSummaryBill(businessId, a.actor, {
    customerId, bankAccountId: bank.id, billDate: "2026-10-02", billType: "NON_GST",
    transportCharges: 0, fuelCharges: 0, extraCharges: 0, bucketCharge: 0, breakerCharge: 0, discount: 0, showCustomerPhone: true,
    items: [{ excavatorId, siteName: "Test Site", fromDate: "2026-10-01", toDate: "2026-10-01", hours: 8, ratePerHour: 1000 }],
  } as never);
  if ("error" in made) throw new Error(made.error);
  billId = made.bill.id;
  await db.billItem.updateMany({ where: { billId }, data: { workSessionId: session.id } });
  const paid = await addPayment(businessId, a.actor, { billId, amount: 2500.5, date: "2026-10-03" });
  if ("error" in paid) throw new Error(paid.error);
  await db.quotation.create({
    data: {
      businessId, customerId, number: "QT-0001", date: day("2026-10-01"), items: [], subtotal: 0, totalAmount: 0,
      letterhead: { logoLeftUrl: LOGO }, convertedBillId: billId,
    },
  });
});
afterAll(async () => {
  if (a) await cleanupTenant(a.businessId);
  if (b) await cleanupTenant(b.businessId);
});

describe("backup file", () => {
  it("covers every table: a new model must be backed up or listed here on purpose", () => {
    const notBackedUp = [
      "Business", // its own section of the file, chosen columns only
      "User", "OperatorJoinRequest", "SupportSession", // accounts and credentials
      "AuditLog", // append-only: a restore adds to it, never rewrites it
      "IdempotencyKey", "RateLimitBucket", "PurgeNotice",
      "AgentTask", "AgentUsage", "AgentTurnLog", "AgentNameAlias",
    ];
    expect([...BACKUP_MODELS, ...notBackedUp].sort()).toEqual(Object.keys(Prisma.ModelName).sort());
  });

  it("has every table of the fixture, one copy of each picture, and no credentials", async () => {
    const text = await backup(a);
    const file = JSON.parse(text) as BackupFile;
    expect(BACKUP_MODELS.filter((m) => file.tables[m].length === 0)).toEqual([]);
    expect(text.split(`${LOGO}"`).length - 1).toBe(1);
    expect(text).not.toMatch(/pin-secret|pinHash|passwordHash|tokenVersion|maxOperators/);
    expect(text).not.toContain(b.businessId);
  });

  it("needs a signed-in owner", async () => {
    actAs(null);
    expect((await GET(req("GET", "/api/settings/backup"), {})).status).toBe(401);
    expect((await POST(req("POST", "/api/settings/backup/restore", { body: {} }), {})).status).toBe(401);
  });
});

describe("restore", () => {
  it("puts every record back exactly, and leaves the other business alone", async () => {
    const before = await backup(a);
    const other = records(await backup(b));

    await db.payment.deleteMany({ where: { billId } });
    await db.bill.update({ where: { id: billId }, data: { paidAmount: 0, status: "UNPAID" } });
    await db.customer.create({ data: { businessId: a.businessId, name: "Added later", mobile: "9" } });
    await db.dailyWorkLog.deleteMany({ where: { workSession: { businessId: a.businessId } } });
    await db.business.update({ where: { id: a.businessId }, data: { billTagline: "After", maxOperators: 3 } });
    expect(records(await backup(a))).not.toEqual(records(before));

    const audits = await db.auditLog.count({ where: { businessId: a.businessId } });
    const res = await restore(a, before);
    expect(res.status, await res.clone().text()).toBe(200);

    expect(records(await backup(a))).toEqual(records(before));
    expect(records(await backup(b))).toEqual(other);
    // The history is kept and says what happened.
    expect(await db.auditLog.count({ where: { businessId: a.businessId } })).toBeGreaterThan(audits);
    expect(await db.auditLog.count({ where: { businessId: a.businessId, action: "backup.restore" } })).toBe(1);
    // Support's limit and the operator's login are the live ones.
    expect((await db.business.findUniqueOrThrow({ where: { id: a.businessId } })).maxOperators).toBe(3);
    expect(await db.operator.findUniqueOrThrow({ where: { id: a.operatorId } })).toMatchObject({
      pinHash: "pin-secret", canLogin: true, tokenVersion: 4,
    });

    const client = new Client({ connectionString: process.env.DATABASE_URL });
    await client.connect();
    try {
      const failed = (await runChecks(client, { businessId: a.businessId })).filter((c) => c.count > 0 && c.severity === "error");
      expect(failed).toEqual([]);
    } finally {
      await client.end();
    }
  });

  it("never gives a bill number out twice", async () => {
    const old = await backup(a);
    const { businessId } = a;
    const seq = await db.billNumberSequence.findFirstOrThrow({ where: { businessId } });
    await db.billNumberSequence.update({ where: { id: seq.id }, data: { lastNumber: seq.lastNumber + 5 } });
    await db.billNumberSequence.create({ data: { businessId, type: "GST-99-00", prefix: "INV/99-00/", lastNumber: 3 } });
    expect((await restore(a, old)).status).toBe(200);
    const after = await db.billNumberSequence.findMany({ where: { businessId } });
    expect(after.find((s) => s.type === seq.type)?.lastNumber).toBe(seq.lastNumber + 5);
    expect(after.find((s) => s.type === "GST-99-00")?.lastNumber).toBe(3);
  });

  it("refuses another business's backup, damaged files and foreign references, changing nothing", async () => {
    const good = await backup(a);
    const edit = (change: (f: BackupFile) => void) => {
      const f = JSON.parse(good) as BackupFile;
      change(f);
      return JSON.stringify(f);
    };
    // There are more cases here than the hourly limit allows.
    const resetLimit = () => db.rateLimitBucket.deleteMany({ where: { key: `restore:${a.businessId}` } });
    const cases: Record<string, string> = {
      "another business": await backup(b),
      "not a backup": "{}",
      "newer version": edit((f) => void ((f as { version: number }).version = 2)),
      "row of another business referenced": edit((f) => void (f.tables.Bill[0].customerId = b.customerId)),
      "id already used by another business": edit((f) => void f.tables.Customer.push({ ...f.tables.Customer[0], id: b.customerId })),
      "missing parent": edit((f) => void (f.tables.Customer = [])),
      "same id twice": edit((f) => void f.tables.Payment.push(f.tables.Payment[0])),
      "missing picture": edit((f) => void (f.images = {})),
      "wrong type": edit((f) => void (f.tables.Payment[0].amount = "lots")),
      "circular periods": edit((f) => f.tables.OperatorWorkingPeriod.forEach((p) => (p.openingSourcePeriodId = p.id))),
    };
    for (const [name, text] of Object.entries(cases)) {
      await resetLimit();
      const res = await restore(a, text);
      expect(res.status, name).toBe(422);
      expect((await body<ErrorBody>(res)).error, name).toBeTruthy();
    }
    await resetLimit();
    expect(records(await backup(a))).toEqual(records(good));
  });

  it("puts rows in the signed-in business whatever the rows say", async () => {
    const f = JSON.parse(await backup(a)) as BackupFile;
    f.tables.Customer.forEach((c) => (c.businessId = b.businessId));
    const count = await db.customer.count({ where: { businessId: b.businessId } });
    expect((await restore(a, JSON.stringify(f))).status).toBe(200);
    expect(await db.customer.count({ where: { businessId: b.businessId } })).toBe(count);
  });
});

// Here because this file has a business with a row in every table.
describe("permanent deletion after 15 days", () => {
  it("removes every record of a business that uses everything, and nothing of another one", async () => {
    const { businessId, businessCode } = a;
    const others = await db.auditLog.count({ where: { businessId: b.businessId } });
    try {
      await db.business.update({ where: { id: businessId }, data: { frozen: true, frozenBeforeDeletion: false, purgeAfter: new Date(Date.now() - 1000) } });
      await purgeExpired(businessId);
      const left = await db.$queryRaw<{ table_name: string }[]>`
        SELECT table_name::text FROM information_schema.columns WHERE table_schema = current_schema() AND column_name = 'businessId'`;
      expect(left.length).toBeGreaterThan(20);
      for (const { table_name } of left) {
        const [{ n }] = await db.$queryRawUnsafe<{ n: number }[]>(
          `SELECT count(*)::int AS n FROM "${table_name}" WHERE "businessId" = $1`, businessId,
        );
        expect(n, table_name).toBe(0);
      }
      expect(await db.business.findUnique({ where: { id: businessId } })).toBeNull();
      expect(await db.purgeNotice.count({ where: { code: businessCode } })).toBe(1);
      expect(await db.customer.count({ where: { businessId: b.businessId } })).toBeGreaterThan(0);
      expect(await db.auditLog.count({ where: { businessId: b.businessId } })).toBe(others);
    } finally {
      await db.purgeNotice.deleteMany({ where: { code: businessCode } });
    }
  });
});
