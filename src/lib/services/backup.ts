import { createHash } from "node:crypto";
import { z } from "zod";
import { Prisma } from "@/generated/prisma/client";
import { ApiHttpError } from "@/lib/api-error";
import { recordAudit, type AuditActor } from "@/lib/audit";
import { readBranding } from "@/lib/bill-themes";
import { db } from "@/lib/db";
import { lockBusiness, type Tx } from "@/lib/tx";
import { BACKUP_FORMAT, BACKUP_MAX_BYTES } from "@/lib/backup-file";

/**
 * Backup and restore of ONE business as a JSON file the owner keeps.
 *
 * A restore replaces the business's records with the file's, in one transaction: it either
 * finishes or changes nothing. The file is untrusted input, so the tenant always comes from the
 * session, and every reference must point at a row inside the same file.
 */

type TableSpec = {
  model: Prisma.ModelName;
  /** Foreign keys, and the table in the file each must point into. */
  refs?: Record<string, Prisma.ModelName>;
  /** Set when the table has no businessId of its own: the relation that leads to it. */
  parent?: string;
  /** Rows can carry pictures: read and write only a few at a time. */
  heavy?: boolean;
  /** Never written to the file, and ignored if an edited file has them. */
  omit?: string[];
};

/** Parents before children: rows are restored in this order and deleted in the reverse order. */
const TABLES: TableSpec[] = [
  { model: "Customer" },
  // Login credentials stay out of the file; a restore keeps the ones in force (see restoreBackup).
  { model: "Operator", omit: ["pinHash", "canLogin", "tokenVersion"] },
  { model: "TaxRate", refs: { cgstTaxId: "TaxRate", sgstTaxId: "TaxRate" } },
  { model: "BankAccount" },
  { model: "TransactionCategory" },
  { model: "ServiceItem" },
  { model: "BillNumberSequence" },
  { model: "Site", refs: { customerId: "Customer" } },
  { model: "SiteRateHistory", refs: { siteId: "Site" } },
  { model: "Excavator", refs: { currentOperatorId: "Operator", currentSiteId: "Site" } },
  { model: "MonthlyHire", refs: { excavatorId: "Excavator" } },
  { model: "MonthlyReading", refs: { hireId: "MonthlyHire" } },
  { model: "OperatorAssignment", refs: { excavatorId: "Excavator", operatorId: "Operator" } },
  { model: "OperatorWorkingPeriod", refs: { operatorId: "Operator", openingSourcePeriodId: "OperatorWorkingPeriod" } },
  { model: "OperatorLeave", refs: { operatorId: "Operator" } },
  { model: "OperatorTransaction", refs: { operatorId: "Operator", categoryId: "TransactionCategory" } },
  { model: "WorkSession", refs: { excavatorId: "Excavator", customerId: "Customer", siteId: "Site", operatorId: "Operator" } },
  { model: "DailyWorkLog", parent: "workSession", refs: { workSessionId: "WorkSession" } },
  { model: "WorkAttachment", heavy: true, refs: { workSessionId: "WorkSession" } },
  { model: "OperatorWorkRequest", refs: { excavatorId: "Excavator", operatorId: "Operator", workSessionId: "WorkSession" } },
  { model: "ServiceRecord", refs: { excavatorId: "Excavator" } },
  { model: "ServiceRecordItem", parent: "serviceRecord", refs: { serviceRecordId: "ServiceRecord", serviceItemId: "ServiceItem" } },
  { model: "ExcavatorExpense", refs: { excavatorId: "Excavator" } },
  { model: "Bill", heavy: true, refs: { customerId: "Customer", bankAccountId: "BankAccount", excavatorId: "Excavator" } },
  { model: "BillItem", parent: "bill", refs: { billId: "Bill", excavatorId: "Excavator", workSessionId: "WorkSession" } },
  { model: "Payment", refs: { billId: "Bill" } },
  { model: "Quotation", heavy: true, refs: { customerId: "Customer", convertedBillId: "Bill" } },
];
export const BACKUP_MODELS: string[] = TABLES.map((t) => t.model);

/** Business columns a restore may write. Plan, limits, freeze state and the business code belong to
 * support or to the live account, so they are deliberately absent. */
const BUSINESS_FIELDS = [
  "name", "ownerName", "phone", "address", "gstNumber", "state", "upiId", "billTerms", "paymentQrUrl", "qrOnGst",
  "qrOnNonGst", "billBranding", "defaultServiceIntervalHrs", "maintenanceAlertThresholdHrs", "operatorLanguage",
  "dieselPricePerLitre", "billTemplate", "logoLeftUrl", "logoRightUrl", "signatureUrl", "billTagline", "billAccentColor",
] as const satisfies readonly Prisma.BusinessScalarFieldEnum[];

type Row = Record<string, unknown>;
type Delegate = {
  findMany(args: unknown): Promise<Row[]>;
  createMany(args: { data: Row[] }): Promise<unknown>;
  deleteMany(args: { where: unknown }): Promise<unknown>;
};
const table = (tx: Tx, model: string) =>
  (tx as unknown as Record<string, Delegate>)[model[0].toLowerCase() + model.slice(1)];
const columnsOf = (model: string) =>
  Object.keys((Prisma as unknown as Record<string, Record<string, string>>)[`${model}ScalarFieldEnum`]);
const ownedBy = (spec: TableSpec, businessId: string) => (spec.parent ? { [spec.parent]: { businessId } } : { businessId });
const batchSize = (spec: TableSpec) => (spec.heavy ? 20 : 300);

const invalid = (message: string) => new ApiHttpError("VALIDATION_FAILED", message);
const DAMAGED = "This backup file is damaged or was changed, so it cannot be restored. Nothing was changed.";

const rowSchema = z.record(z.string(), z.unknown());
export const backupSchema = z.object({
  format: z.literal(BACKUP_FORMAT, "This is not a TrackMarg backup file."),
  version: z.literal(1, "This backup was made by a newer version of the app."),
  createdAt: z.string(),
  businessId: z.string(),
  business: rowSchema,
  tables: z.record(z.string(), z.array(rowSchema)),
  // Each picture once: every bill keeps its own copy of the logos.
  images: z.record(z.string(), z.string()),
});
export type BackupFile = z.infer<typeof backupSchema>;

export async function createBackup(businessId: string, actor: AuditActor): Promise<string> {
  const images: Record<string, string> = {};
  let size = 0;
  const pack = <T>(value: T): T => {
    const text = JSON.stringify(value, (_key, v: unknown) => {
      if (typeof v !== "string" || v.length < 200 || !v.startsWith("data:")) return v;
      const id = createHash("sha256").update(v).digest("hex");
      if (!Object.hasOwn(images, id)) {
        images[id] = v;
        size += v.length;
      }
      return { $image: id };
    });
    size += Buffer.byteLength(text);
    if (size > BACKUP_MAX_BYTES) {
      throw new ApiHttpError("PAYLOAD_TOO_LARGE", "Your data is too large for a backup file. Please contact TrackMarg support.");
    }
    return JSON.parse(text) as T;
  };

  return db.$transaction(
    async (tx) => {
      const select = Object.fromEntries(BUSINESS_FIELDS.map((f) => [f, true]));
      const business = pack(await tx.business.findUniqueOrThrow({ where: { id: businessId }, select })) as Row;
      const tables: Record<string, Row[]> = {};
      const counts: Record<string, number> = {};
      for (const spec of TABLES) {
        const rows: Row[] = [];
        const take = batchSize(spec);
        for (let last: unknown; ; ) {
          const batch = await table(tx, spec.model).findMany({
            where: ownedBy(spec, businessId),
            orderBy: { id: "asc" },
            take,
            ...(last ? { cursor: { id: last }, skip: 1 } : {}),
            ...(spec.omit ? { omit: Object.fromEntries(spec.omit.map((f) => [f, true])) } : {}),
          });
          for (const row of pack(batch)) rows.push(row);
          if (batch.length < take) break;
          last = batch[batch.length - 1].id;
        }
        tables[spec.model] = rows;
        counts[spec.model] = rows.length;
      }
      await recordAudit(tx, {
        businessId, actor, action: "backup.download", entityType: "Business", entityId: businessId, details: { counts },
      });
      const file: BackupFile = {
        format: BACKUP_FORMAT, version: 1, createdAt: new Date().toISOString(), businessId, business, tables, images,
      };
      return JSON.stringify(file);
    },
    // One snapshot: a payment saved half way through cannot be in the file without its bill.
    { isolationLevel: "RepeatableRead", timeout: 60_000, maxWait: 10_000 },
  );
}

/** Puts pictures back in place of their references. */
function unpack(value: unknown, images: Record<string, string>): unknown {
  if (Array.isArray(value)) return value.map((v) => unpack(v, images));
  if (!value || typeof value !== "object") return value;
  const id = (value as Row).$image;
  if (typeof id === "string") {
    if (!Object.hasOwn(images, id)) throw invalid(DAMAGED);
    return images[id];
  }
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, unpack(v, images)]));
}

function checkReferences(file: BackupFile) {
  const ids = new Map<string, Set<unknown>>();
  for (const { model } of TABLES) {
    const rows = file.tables[model] ?? [];
    const set = new Set<unknown>(rows.map((r) => r.id));
    if (set.size !== rows.length || rows.some((r) => typeof r.id !== "string" || !r.id)) throw invalid(DAMAGED);
    ids.set(model, set);
  }
  for (const { model, refs = {} } of TABLES) {
    for (const [column, target] of Object.entries(refs)) {
      for (const row of file.tables[model] ?? []) {
        if (row[column] != null && !ids.get(target)!.has(row[column])) throw invalid(DAMAGED);
      }
    }
  }
}

/** Rows of a table that points at itself, in groups: each group only needs the ones before it. */
function inLevels(rows: Row[], selfRefs: string[]): Row[][] {
  if (selfRefs.length === 0) return [rows];
  const levels: Row[][] = [];
  const done = new Set<unknown>();
  let left = rows;
  while (left.length > 0) {
    const ready = left.filter((r) => selfRefs.every((c) => r[c] == null || done.has(r[c])));
    if (ready.length === 0) throw invalid(DAMAGED);
    ready.forEach((r) => done.add(r.id));
    left = left.filter((r) => !done.has(r.id));
    levels.push(ready);
  }
  return levels;
}

export async function restoreBackup(businessId: string, actor: AuditActor, file: BackupFile) {
  if (file.businessId !== businessId) {
    throw invalid("This backup belongs to another business account. Log in to that account to restore it.");
  }
  checkReferences(file);
  try {
    return await db.$transaction((tx) => replaceData(tx, businessId, actor, file), { timeout: 120_000, maxWait: 10_000 });
  } catch (error) {
    // Wrong value types, or ids already used by another business: the file was edited by hand.
    const code = error instanceof Prisma.PrismaClientKnownRequestError ? error.code : null;
    if (error instanceof Prisma.PrismaClientValidationError || code === "P2002" || code === "P2003") throw invalid(DAMAGED);
    throw error;
  }
}

async function replaceData(tx: Tx, businessId: string, actor: AuditActor, file: BackupFile) {
  await lockBusiness(tx, businessId);
  const logins = new Map(
    (await tx.operator.findMany({ where: { businessId }, select: { id: true, pinHash: true, canLogin: true, tokenVersion: true } }))
      .map(({ id, ...login }) => [id, login]),
  );
  const sequences = await tx.billNumberSequence.findMany({ where: { businessId } });

  const removed: Record<string, number> = {};
  await tx.operatorWorkingPeriod.updateMany({ where: { businessId }, data: { openingSourcePeriodId: null } });
  for (const spec of [...TABLES].reverse()) {
    const result = (await table(tx, spec.model).deleteMany({ where: ownedBy(spec, businessId) })) as { count: number };
    removed[spec.model] = result.count;
  }
  // Saved replies and half-finished assistant tasks describe records that were just replaced.
  await tx.idempotencyKey.deleteMany({ where: { businessId } });
  await tx.agentTask.deleteMany({ where: { businessId } });

  const restored: Record<string, number> = {};
  for (const spec of TABLES) {
    const columns = columnsOf(spec.model).filter((c) => !spec.omit?.includes(c));
    const rows = file.tables[spec.model] ?? [];
    const selfRefs = Object.entries(spec.refs ?? {}).filter(([, t]) => t === spec.model).map(([c]) => c);
    for (const level of inLevels(rows, selfRefs)) {
      for (let i = 0; i < level.length; i += batchSize(spec)) {
        const data = level.slice(i, i + batchSize(spec)).map((row) => {
          const out: Row = {};
          // Empty columns are left out: that stores NULL for JSON columns too.
          for (const c of columns) if (row[c] != null) out[c] = unpack(row[c], file.images);
          if (columns.includes("businessId")) out.businessId = businessId;
          if (spec.model === "Operator") Object.assign(out, logins.get(row.id as string));
          return out;
        });
        await table(tx, spec.model).createMany({ data });
      }
    }
    restored[spec.model] = rows.length;
  }

  // Numbers given out after the backup may already be on a customer's invoice: never go back.
  for (const { type, prefix, lastNumber } of sequences) {
    const row = await tx.billNumberSequence.upsert({
      where: { businessId_type: { businessId, type } },
      create: { businessId, type, prefix, lastNumber },
      update: {},
    });
    if (row.lastNumber < lastNumber) await tx.billNumberSequence.update({ where: { id: row.id }, data: { lastNumber } });
  }
  // No foreign key protects this one: a request must not point at an operator that is gone.
  await tx.operatorJoinRequest.updateMany({
    where: { businessId, operatorId: { notIn: (file.tables.Operator ?? []).map((o) => o.id as string) } },
    data: { operatorId: null },
  });

  const data: Row = {};
  for (const f of BUSINESS_FIELDS) if (f in file.business) data[f] = unpack(file.business[f], file.images);
  if ("billBranding" in data) data.billBranding = readBranding(data.billBranding) ?? Prisma.DbNull;
  await tx.business.update({ where: { id: businessId }, data });
  await recordAudit(tx, {
    businessId, actor, action: "backup.restore", entityType: "Business", entityId: businessId,
    details: { backupCreatedAt: file.createdAt, removed, restored },
  });
  return { restored };
}
