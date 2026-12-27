import { Prisma } from "@/generated/prisma/client";
import type { TaxRate } from "@/generated/prisma/client";
import { fail, type ServiceFailure } from "@/lib/api-error";
import { recordAudit, type AuditActor } from "@/lib/audit";
import { db } from "@/lib/db";
import { ZERO, dec, gstSplit, round2, sum, type Decimal } from "@/lib/money";
import {
  BUILT_IN_TAXES,
  MIXED_TAX_MESSAGE,
  NEGATIVE_TAX_MESSAGE,
  builtInTaxId,
  mixesStates,
  savedTaxValue,
  type TaxLine,
  type TaxOption,
  type TaxSnapshot,
} from "@/lib/tax";
import { isStale, resourceModified, withTx, type Tx } from "@/lib/tx";
import type { CreateTaxInput, UpdateTaxInput } from "@/lib/validation/tax";

// ---------------------------------------------------------------------------
// The tax list (Settings)
// ---------------------------------------------------------------------------

/** Adds the built-in taxes. Running it again adds nothing (fixed ids). */
export async function seedTaxes(tx: Tx | typeof db, businessId: string) {
  const row = (t: (typeof BUILT_IN_TAXES)[number]) => ({
    id: builtInTaxId(businessId, t.key),
    businessId,
    name: t.name,
    kind: t.kind,
    rate: t.rate,
    cgstTaxId: t.cgstKey ? builtInTaxId(businessId, t.cgstKey) : null,
    sgstTaxId: t.sgstKey ? builtInTaxId(businessId, t.sgstKey) : null,
    isBuiltIn: true,
  });
  await tx.taxRate.createMany({ data: BUILT_IN_TAXES.map(row), skipDuplicates: true });
}

export async function listTaxes(businessId: string) {
  return db.taxRate.findMany({
    where: { businessId },
    orderBy: [{ kind: "asc" }, { rate: "asc" }, { name: "asc" }],
  });
}

type WithParts = TaxRate & { cgstTax: TaxRate | null; sgstTax: TaxRate | null };

/** Can this tax be put on a new bill? Single CGST / SGST rates never can, and
 * a group can't while either of its two rates is turned off. */
function isUsable(t: WithParts) {
  if (!t.isActive || t.kind === "CGST" || t.kind === "SGST") return false;
  return t.kind !== "GROUP" || (t.cgstTax!.isActive && t.sgstTax!.isActive);
}

function snapshot(t: WithParts): TaxSnapshot {
  return {
    id: t.id,
    name: t.name,
    kind: t.kind as TaxSnapshot["kind"],
    rate: t.rate.toNumber(),
    cgstRate: t.kind === "GROUP" ? t.cgstTax!.rate.toNumber() : null,
    sgstRate: t.kind === "GROUP" ? t.sgstTax!.rate.toNumber() : null,
    igstRate: t.kind === "IGST" ? t.rate.toNumber() : null,
  };
}

const KIND_ORDER = ["EXEMPT", "GROUP", "IGST"];

/** What the bill forms' tax dropdown offers. */
export async function listTaxOptions(businessId: string): Promise<TaxOption[]> {
  const rows = await db.taxRate.findMany({
    where: { businessId, isActive: true, kind: { in: KIND_ORDER } },
    include: { cgstTax: true, sgstTax: true },
  });
  return rows
    .filter(isUsable)
    .map((t) => ({ ...snapshot(t), value: t.id }))
    .sort((a, b) => KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind) || a.rate - b.rate || a.name.localeCompare(b.name));
}

/** Halves may have 3 decimals (0.125) but a full rate always has at most 2. */
function rateProblem(kind: string, rate: Decimal): string | null {
  const steps = kind === "CGST" || kind === "SGST" ? rate.times(2) : rate;
  if (!round2(steps).equals(steps)) return "That rate has too many decimals";
  if (kind !== "IGST" && rate.gt(50)) return "A CGST or SGST rate can't be more than 50%";
  return null;
}

async function nameTaken(tx: Tx, businessId: string, name: string, exceptId?: string) {
  const other = await tx.taxRate.findFirst({
    where: { businessId, name: { equals: name, mode: "insensitive" }, ...(exceptId ? { id: { not: exceptId } } : {}) },
    select: { id: true },
  });
  return other ? fail("CONFLICT", "Another tax already has that name") : null;
}

/** The two rates of a group, checked: this business's own, one of each kind, the same size. */
async function groupRate(tx: Tx, businessId: string, cgstTaxId: string, sgstTaxId: string): Promise<Decimal | ServiceFailure> {
  const parts = await tx.taxRate.findMany({ where: { businessId, id: { in: [cgstTaxId, sgstTaxId] } } });
  const cgst = parts.find((p) => p.id === cgstTaxId && p.kind === "CGST");
  const sgst = parts.find((p) => p.id === sgstTaxId && p.kind === "SGST");
  if (!cgst || !sgst) return fail("NOT_FOUND", "Choose a CGST rate and an SGST rate");
  if (!cgst.rate.equals(sgst.rate)) return fail("VALIDATION_FAILED", "CGST and SGST must be the same rate");
  return cgst.rate.plus(sgst.rate);
}

const isFailure = (v: unknown): v is ServiceFailure => typeof v === "object" && v !== null && "error" in v;

async function nameRaceAsConflict<T>(work: () => Promise<T>): Promise<T | ServiceFailure> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      return fail("CONFLICT", "Another tax already has that name");
    }
    throw error;
  }
}

export async function createTax(businessId: string, actor: AuditActor, input: CreateTaxInput) {
  return nameRaceAsConflict(() =>
    withTx(undefined, async (tx) => {
      const taken = await nameTaken(tx, businessId, input.name);
      if (taken) return taken;

      let data: Prisma.TaxRateUncheckedCreateInput;
      if (input.kind === "GROUP") {
        const rate = await groupRate(tx, businessId, input.cgstTaxId, input.sgstTaxId);
        if (isFailure(rate)) return rate;
        data = { businessId, name: input.name, kind: "GROUP", rate, cgstTaxId: input.cgstTaxId, sgstTaxId: input.sgstTaxId };
      } else {
        const problem = rateProblem(input.kind, dec(input.rate));
        if (problem) return fail("VALIDATION_FAILED", problem);
        data = { businessId, name: input.name, kind: input.kind, rate: input.rate };
      }
      const tax = await tx.taxRate.create({ data });
      await recordAudit(tx, { businessId, actor, action: "tax.create", entityType: "TaxRate", entityId: tax.id, after: tax });
      return { tax } as const;
    }),
  );
}

export async function updateTax(businessId: string, actor: AuditActor, id: string, input: UpdateTaxInput) {
  return nameRaceAsConflict(() =>
    withTx(undefined, async (tx) => {
      await tx.$queryRaw`SELECT 1 FROM "TaxRate" WHERE "id" = ${id} AND "businessId" = ${businessId} FOR UPDATE`;
      const before = await tx.taxRate.findFirst({ where: { id, businessId } });
      if (!before) return fail("NOT_FOUND", "Tax not found");
      if (isStale(before.version, input.expectedVersion)) return resourceModified("tax");

      const data: Prisma.TaxRateUncheckedUpdateInput = {};
      if (input.name !== undefined && input.name !== before.name) {
        const taken = await nameTaken(tx, businessId, input.name, id);
        if (taken) return taken;
        data.name = input.name;
      }
      if (input.isActive !== undefined) data.isActive = input.isActive;

      if (before.kind === "GROUP") {
        const cgstTaxId = input.cgstTaxId ?? before.cgstTaxId!;
        const sgstTaxId = input.sgstTaxId ?? before.sgstTaxId!;
        if (cgstTaxId !== before.cgstTaxId || sgstTaxId !== before.sgstTaxId) {
          const rate = await groupRate(tx, businessId, cgstTaxId, sgstTaxId);
          if (isFailure(rate)) return rate;
          Object.assign(data, { cgstTaxId, sgstTaxId, rate });
        }
      } else if (input.rate !== undefined && !before.rate.equals(input.rate)) {
        if (before.kind === "EXEMPT") return fail("VALIDATION_FAILED", "Exempted has no rate");
        const problem = rateProblem(before.kind, dec(input.rate));
        if (problem) return fail("VALIDATION_FAILED", problem);
        // Changing one half would leave the group's CGST and SGST unequal.
        const group = await tx.taxRate.findFirst({ where: { businessId, OR: [{ cgstTaxId: id }, { sgstTaxId: id }] } });
        if (group) return fail("CONFLICT", `This rate is part of ${group.name}. Add a new rate instead.`);
        data.rate = input.rate;
      }

      const tax = await tx.taxRate.update({ where: { id, businessId }, data: { ...data, version: { increment: 1 } } });
      await recordAudit(tx, { businessId, actor, action: "tax.update", entityType: "TaxRate", entityId: id, before, after: tax });
      return { tax } as const;
    }),
  );
}

// ---------------------------------------------------------------------------
// Tax on a bill
// ---------------------------------------------------------------------------

/** What a form sends for one line: a tax id, null for None, undefined = nothing chosen. */
export type TaxRef = string | null | undefined;

/** Turns the ids a client sent into taxes, from the database. The client's own
 * idea of a rate is never read. `saved` holds the taxes already stored on the
 * bill being edited: those may be kept even if since changed or turned off. */
export async function resolveTaxes(
  tx: Tx,
  businessId: string,
  refs: TaxRef[],
  saved: TaxSnapshot[] = [],
): Promise<(TaxSnapshot | null)[] | ServiceFailure> {
  if (refs.some((r) => r === undefined)) return fail("VALIDATION_FAILED", "Choose a tax");
  const found = new Map(saved.map((t) => [savedTaxValue(t), t]));
  const ids = [...new Set(refs.filter((r): r is string => typeof r === "string" && !found.has(r)))];
  const rows = ids.length
    ? await tx.taxRate.findMany({ where: { businessId, id: { in: ids } }, include: { cgstTax: true, sgstTax: true } })
    : [];
  for (const row of rows) if (isUsable(row)) found.set(row.id, snapshot(row));
  if (ids.some((id) => !found.has(id))) {
    return fail("VALIDATION_FAILED", "That tax is not available. It may have been turned off. Choose another one.");
  }
  return refs.map((r) => (r == null ? null : found.get(r)!));
}

export type TaxPart = { tax: TaxSnapshot | null; amount: Decimal };

export type BillTax = {
  tax: Decimal;
  cgst: Decimal | null;
  sgst: Decimal | null;
  igst: Decimal | null;
  /** Set only when one rate covers the whole bill. */
  gstPercentage: Decimal | null;
  taxLines: TaxLine[] | null;
};

export const NO_BILL_TAX: BillTax = { tax: ZERO, cgst: null, sgst: null, igst: null, gstPercentage: null, taxLines: null };

/** The tax on a GST bill. Amounts under the same tax are added up first and
 * taxed once, so a one-rate bill comes to exactly what it always did and
 * CGST + SGST is always the whole tax. "The same tax" is its name, kind and rate, not its row:
 * GST@18% and IGST@18% picked on one bill both become the one its two states ask for. */
export function billTax(parts: TaxPart[]): BillTax {
  const groups = new Map<string, { tax: TaxSnapshot; amounts: Decimal[] }>();
  for (const p of parts) {
    if (!p.tax) continue;
    const key = `${p.tax.kind}:${p.tax.rate}:${p.tax.name}`;
    const group = groups.get(key) ?? { tax: p.tax, amounts: [] };
    group.amounts.push(p.amount);
    groups.set(key, group);
  }
  const lines = [...groups.values()].map(({ tax: t, amounts }) => {
    const taxable = sum(amounts);
    if (t.kind === "EXEMPT") return { t, taxable, tax: ZERO, cgst: null, sgst: null, igst: null };
    const split = gstSplit(taxable, t.rate);
    if (t.kind === "IGST") return { t, taxable, tax: split.tax, cgst: null, sgst: null, igst: split.tax };
    return { t, taxable, tax: split.tax, cgst: split.cgst ?? ZERO, sgst: split.sgst ?? ZERO, igst: null };
  });
  const total = (key: "cgst" | "sgst" | "igst") => {
    const values = lines.map((l) => l[key]).filter((v): v is Decimal => v !== null);
    return values.length ? sum(values) : null;
  };
  const whole = lines.length === 1 && lines[0].t.kind !== "EXEMPT" && parts.every((p) => p.tax || p.amount.isZero());
  return {
    tax: sum(lines.map((l) => l.tax)),
    cgst: total("cgst"),
    sgst: total("sgst"),
    igst: total("igst"),
    gstPercentage: whole ? dec(lines[0].t.rate) : null,
    taxLines: lines.map(({ t, ...amounts }) => ({
      ...t,
      taxable: amounts.taxable.toNumber(),
      tax: amounts.tax.toNumber(),
      cgst: amounts.cgst?.toNumber() ?? null,
      sgst: amounts.sgst?.toNumber() ?? null,
      igst: amounts.igst?.toNumber() ?? null,
    })),
  };
}

/** Rules a bill's taxes must meet, or null when they do. */
export function checkBillTax(parts: TaxPart[], tax: BillTax): ServiceFailure | null {
  if (mixesStates(parts.map((p) => p.tax))) return fail("VALIDATION_FAILED", MIXED_TAX_MESSAGE);
  if (tax.taxLines?.some((l) => l.taxable < 0)) return fail("VALIDATION_FAILED", NEGATIVE_TAX_MESSAGE);
  return null;
}
