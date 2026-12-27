import { db } from "@/lib/db";
import { fail, type ServiceFailure } from "@/lib/api-error";
import { recordAudit, type AuditActor } from "@/lib/audit";
import { DEFAULT_BRANDING, effectiveBranding, planOf, readBranding } from "@/lib/bill-themes";
import { readCustomItems } from "@/lib/custom-items";
import { isInterState } from "@/lib/indian-states";
import { ZERO, round2 } from "@/lib/money";
import { pageArgs, toPage, type PageParams } from "@/lib/pagination";
import { QUOTATION_SERIES, nextNumber } from "@/lib/services/billNumbers";
import { applyTax, buildCustomLines, buildLetterhead, checkTotal, createSummaryBill, customColumns, jsonOrNull, roundTotal, type BillLetterhead } from "@/lib/services/bills";
import { savedTaxValue, type TaxSnapshot } from "@/lib/tax";
import { isStale, resourceModified, withTx, type Tx } from "@/lib/tx";
import type { QuotationInput } from "@/lib/validation/quotation";

const isFailure = (v: unknown): v is ServiceFailure => typeof v === "object" && v !== null && "error" in v;
const CONVERTED = "This quotation is already a bill, so it can't be changed.";

/** Everything worked out from the input: money, tax, and the copies printed on the quotation. */
async function quotationData(tx: Tx, businessId: string, input: QuotationInput, saved: TaxSnapshot[], keepCustomerId?: string) {
  const [business, customer] = await Promise.all([
    tx.business.findUniqueOrThrow({ where: { id: businessId } }),
    tx.customer.findFirst({ where: { id: input.customerId, businessId } }),
  ]);
  if (!customer) return fail("NOT_FOUND", "Customer not found");
  if (customer.isArchived && customer.id !== keepCustomerId) return fail("CONFLICT", "This customer was removed. Choose another customer.");

  const custom = buildCustomLines(input.items);
  const discount = round2(input.discount);
  const tax = await applyTax(tx, businessId, input, custom.lines, discount.isZero() ? null : ZERO.minus(discount), saved, isInterState(business.state, customer.state));
  if (isFailure(tax)) return tax;
  const totals = roundTotal(round2(custom.total.minus(discount).plus(tax.bill.tax)), input.roundToRupee);
  const problem = checkTotal(totals.total);
  if (problem) return problem;

  return {
    business,
    data: {
      customerId: customer.id,
      kind: input.kind,
      siteName: input.siteName || null,
      date: new Date(input.date),
      validUntil: input.validUntil ? new Date(input.validUntil) : null,
      billType: input.billType,
      items: customColumns(custom, tax.itemTaxes).customItems as object,
      subtotal: custom.total,
      discount,
      cgst: tax.bill.cgst,
      sgst: tax.bill.sgst,
      igst: tax.bill.igst,
      taxLines: jsonOrNull(tax.bill.taxLines),
      taxSnapshot: jsonOrNull(tax.itemTaxes[0] ?? null),
      roundToRupee: totals.roundToRupee,
      roundOff: totals.roundOff,
      totalAmount: totals.total,
      notes: input.notes || null,
      letterhead: buildLetterhead(business, null, customer) as object,
    },
  };
}

export async function createQuotation(businessId: string, actor: AuditActor, input: QuotationInput, opts?: { tx?: Tx }) {
  return withTx(opts?.tx, async (tx) => {
    const built = await quotationData(tx, businessId, input, []);
    if (isFailure(built)) return built;
    // Reserved last, so a refused quotation never uses a number up.
    const number = await nextNumber(tx, businessId, QUOTATION_SERIES, async (n) => (await tx.quotation.count({ where: { businessId, number: n } })) > 0);
    if (!number) return fail("CONFLICT", "Could not find a free quotation number");
    const branding = readBranding(built.business.billBranding) ?? DEFAULT_BRANDING;
    const quotation = await tx.quotation.create({
      data: { ...built.data, businessId, number, branding: effectiveBranding(branding, planOf(built.business.plan)) },
    });
    await recordAudit(tx, { businessId, actor, action: "quotation.create", entityType: "Quotation", entityId: quotation.id, after: withoutLetterhead(quotation) });
    return { id: quotation.id, number } as const;
  });
}

const withoutLetterhead = <T extends { letterhead: unknown }>(row: T) => ({ ...row, letterhead: undefined });

/** Row lock first, then the read every decision rests on. */
async function lockQuotation(tx: Tx, businessId: string, id: string) {
  await tx.$queryRaw`SELECT 1 FROM "Quotation" WHERE "id" = ${id} AND "businessId" = ${businessId} FOR UPDATE`;
  return tx.quotation.findFirst({ where: { id, businessId } });
}

const savedTaxesOf = (items: unknown): TaxSnapshot[] => readCustomItems(items).map((i) => i.tax).filter((t): t is TaxSnapshot => !!t);

export async function updateQuotation(businessId: string, actor: AuditActor, id: string, input: QuotationInput) {
  return withTx(undefined, async (tx) => {
    const before = await lockQuotation(tx, businessId, id);
    if (!before) return fail("NOT_FOUND", "Quotation not found");
    if (isStale(before.version, input.expectedVersion)) return resourceModified("quotation");
    if (before.status === "CONVERTED") return fail("CONFLICT", CONVERTED);
    const built = await quotationData(tx, businessId, input, savedTaxesOf(before.items), before.customerId);
    if (isFailure(built)) return built;
    const after = await tx.quotation.update({ where: { id, businessId }, data: { ...built.data, version: { increment: 1 } } });
    await recordAudit(tx, { businessId, actor, action: "quotation.update", entityType: "Quotation", entityId: id, before: withoutLetterhead(before), after: withoutLetterhead(after) });
    return { id, version: after.version } as const;
  });
}

export async function setQuotationStatus(businessId: string, actor: AuditActor, id: string, status: string) {
  return withTx(undefined, async (tx) => {
    const before = await lockQuotation(tx, businessId, id);
    if (!before) return fail("NOT_FOUND", "Quotation not found");
    if (before.status === "CONVERTED") return fail("CONFLICT", CONVERTED);
    const after = await tx.quotation.update({ where: { id, businessId }, data: { status, version: { increment: 1 } } });
    await recordAudit(tx, { businessId, actor, action: "quotation.status", entityType: "Quotation", entityId: id, before: { status: before.status }, after: { status } });
    return { id, version: after.version } as const;
  });
}

export async function deleteQuotation(businessId: string, actor: AuditActor, id: string) {
  return withTx(undefined, async (tx) => {
    const before = await lockQuotation(tx, businessId, id);
    if (!before) return fail("NOT_FOUND", "Quotation not found");
    await tx.quotation.delete({ where: { id, businessId } });
    await recordAudit(tx, { businessId, actor, action: "quotation.delete", entityType: "Quotation", entityId: id, before: withoutLetterhead(before) });
    return { ok: true } as const;
  });
}

/** Makes a draft bill with the quoted lines, tax and discount. A second call returns the same bill. */
export async function convertQuotation(businessId: string, actor: AuditActor, id: string, input: { billDate: string }, opts: { tx: Tx }) {
  const { tx } = opts;
  const quotation = await lockQuotation(tx, businessId, id);
  if (!quotation) return fail("NOT_FOUND", "Quotation not found");
  if (quotation.convertedBillId) return { billId: quotation.convertedBillId } as const;

  const items = readCustomItems(quotation.items);
  const isGst = quotation.billType === "GST";
  const customer = await tx.customer.findFirstOrThrow({ where: { id: quotation.customerId, businessId }, select: { gstNumber: true } });
  const result = await createSummaryBill(
    businessId,
    actor,
    {
      customerId: quotation.customerId,
      billDate: input.billDate,
      draft: true,
      kind: quotation.kind === "TRANSPORT" ? "TRANSPORT" : "EXCAVATOR",
      siteName: quotation.siteName ?? undefined,
      items: [],
      customItems: items.map(({ description, qty, unit, rate, date, from, to, tax }) => ({
        description, qty, unit, rate, date, from, to,
        taxId: isGst ? (tax ? savedTaxValue(tax) : null) : undefined,
      })),
      billType: isGst ? "GST" : "NON_GST",
      buyerGstin: isGst ? (customer.gstNumber ?? undefined) : undefined,
      transportCharges: 0, fuelCharges: 0, extraCharges: 0, bucketCharge: 0, breakerCharge: 0,
      discount: quotation.discount.toNumber(),
      dieselLiters: 0, dieselPricePerLiter: 0, deductDiesel: true,
      roundToRupee: quotation.roundToRupee,
      notes: quotation.notes ?? undefined,
      showCustomerPhone: true,
    },
    { tx, savedTaxes: savedTaxesOf(quotation.items) },
  );
  if (isFailure(result)) return result;
  await tx.quotation.update({ where: { id, businessId }, data: { status: "CONVERTED", convertedBillId: result.bill.id, version: { increment: 1 } } });
  await recordAudit(tx, { businessId, actor, action: "quotation.convert", entityType: "Quotation", entityId: id, details: { billId: result.bill.id, number: quotation.number } });
  return { billId: result.bill.id } as const;
}

export async function listQuotations(businessId: string, page: PageParams) {
  const rows = await db.quotation.findMany({
    where: { businessId },
    orderBy: [{ date: "desc" }, { id: "desc" }],
    ...pageArgs(page),
    select: { id: true, number: true, date: true, validUntil: true, status: true, totalAmount: true, convertedBillId: true, customer: { select: { name: true } } },
  });
  return toPage(rows, page.limit);
}

export async function getQuotation(businessId: string, id: string) {
  const row = await db.quotation.findFirst({ where: { id, businessId } });
  if (!row) return null;
  return {
    ...row,
    items: readCustomItems(row.items),
    letterhead: row.letterhead as unknown as BillLetterhead,
    branding: readBranding(row.branding) ?? DEFAULT_BRANDING,
  };
}
export type QuotationDetail = NonNullable<Awaited<ReturnType<typeof getQuotation>>>;
