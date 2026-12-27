/**
 * Pure rules of the bill editor: totals, what blocks submitting, the request
 * body, and the row-building helpers behind Quick Fill / paste / duplicate.
 *
 * No React and no server imports (the exact-Decimal server code cannot run in
 * the browser). Money goes through ../money-preview, which works in integer
 * paise so the preview matches what the server stores. The server stays the
 * source of truth: it re-validates and recomputes everything on save.
 */
import { todayLocal } from "@/lib/utils/dates";
import type { RecordedLine } from "@/lib/services/recordedLines";
import type { TaxOption } from "@/lib/tax";
import { customPaise, customParts, customPayload, customProblem, roundPaise, type CustomRow } from "../bill-extras";
import { billedTools, meterProblem, meterValue } from "../other-tools";
import { otherToolsProblem } from "@/lib/direct-tools";
import { previewTax, taxIdForServer, type TaxedPart } from "../tax-preview";
import { fromPaise, lineAmountPaise, lineAmountRupees, toPaise } from "../money-preview";
import type { BillFields, BillTotals, BillType, DirectFields, QuickFillParams, Row } from "./types";

/** Quick Fill creates at most this many days per machine, so a typo'd year
 * cannot freeze the page. */
export const MAX_QUICK_FILL_DAYS = 62;

/** Typed text -> number; blank or garbage counts as 0. */
export const num = (s: string): number => Number(s) || 0;

/** Local calendar day (see todayLocal): the UTC date is yesterday in India before 05:30 IST. */
export const todayIso = (): string => todayLocal();

export function addDays(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Every ISO day from `from` to `to` inclusive, capped at MAX_QUICK_FILL_DAYS. */
export function daysBetween(from: string, to: string): string[] {
  const out: string[] = [];
  let cur = from;
  for (let i = 0; i < MAX_QUICK_FILL_DAYS && cur <= to; i++) {
    out.push(cur);
    cur = addDays(cur, 1);
  }
  return out;
}

export const rowAmount = (r: Pick<Row, "hours" | "rate">): number => lineAmountRupees(num(r.hours), num(r.rate));

/** The tax a row is billed with: its own, or the bill's. */
export const rowTaxId = (row: Pick<Row, "taxId">, fields: Pick<BillFields, "taxId">): string => row.taxId ?? fields.taxId;

/** The tax on charges and discount: its own, or the first row's. */
export const chargesTaxId = (rows: Row[], fields: Pick<BillFields, "taxId" | "chargesTaxId">): string =>
  fields.chargesTaxId ?? (rows[0] ? rowTaxId(rows[0], fields) : fields.taxId);

/** The one tax every row has, or null when they differ. */
export function commonTaxId(rows: Pick<Row, "taxId">[], fields: Pick<BillFields, "taxId">): string | null {
  const used = new Set(rows.map((r) => rowTaxId(r, fields)));
  return used.size === 0 ? fields.taxId : used.size === 1 ? [...used][0] : null;
}

type ChargeFields = Pick<
  BillFields,
  "transport" | "fuel" | "extra" | "bucket" | "breaker" | "discount" | "deductTransport" | "deductFuel" | "deductExtra"
>;
/** The charges typed in, in paise: added to the bill, or deducted from its total. */
const chargeLines = (f: ChargeFields, deducted: boolean) =>
  [
    { label: "Transport", paise: toPaise(num(f.transport)), deduct: f.deductTransport },
    { label: "Fuel", paise: toPaise(num(f.fuel)), deduct: f.deductFuel },
    { label: "Extra", paise: toPaise(num(f.extra)), deduct: f.deductExtra },
    { label: "Bucket Charge", paise: toPaise(num(f.bucket)), deduct: false },
    { label: "Breaker Charge", paise: toPaise(num(f.breaker)), deduct: false },
  ].filter((c) => c.paise !== 0 && c.deduct === deducted);
/** Added charges or a discount typed in, so they need a tax of their own. */
export const hasCharges = (fields: ChargeFields): boolean =>
  chargeLines(fields, false).length > 0 || toPaise(num(fields.discount)) !== 0;

// ---- totals ---------------------------------------------------------------

export function computeTotals(input: {
  isDirect: boolean;
  rows: Row[];
  direct: DirectFields;
  taxes: TaxOption[];
  fields: Pick<
    BillFields,
    | "transport"
    | "fuel"
    | "extra"
    | "bucket"
    | "breaker"
    | "discount"
    | "deductTransport"
    | "deductFuel"
    | "deductExtra"
    | "billType"
    | "taxId"
    | "chargesTaxId"
    | "dieselLiters"
    | "dieselRate"
    | "deductDiesel"
  > &
    Partial<Pick<BillFields, "roundToRupee">>;
  /** Items that are not machine hours (not on direct bills). */
  custom?: CustomRow[];
  interState?: boolean | null;
}): BillTotals {
  const { isDirect, rows, direct, fields, taxes, custom = [], interState } = input;
  const customTotal = isDirect ? 0 : customPaise(custom);
  // A direct bill has transport only.
  const charged = isDirect ? { ...fields, fuel: "", extra: "", bucket: "", breaker: "" } : fields;
  const charges = chargeLines(charged, false).reduce((s, c) => s + c.paise, 0);
  const deductions = chargeLines(charged, true);
  let subtotal: number;
  let discount = 0;
  // Diesel the customer supplied is an advance, so it comes off AFTER tax.
  const dieselAdvance = fields.deductDiesel
    ? lineAmountPaise(num(fields.dieselLiters), num(fields.dieselRate))
    : 0;
  if (isDirect) {
    subtotal =
      lineAmountPaise(num(direct.bucketHours), num(direct.bucketRate)) +
      lineAmountPaise(num(direct.breakerHours), num(direct.breakerRate)) +
      billedTools(direct.otherTools).reduce((s, t) => s + lineAmountPaise(t.hours, t.rate), 0);
  } else {
    subtotal = rows.reduce((s, r) => s + lineAmountPaise(num(r.hours), num(r.rate)), customTotal);
    discount = toPaise(num(fields.discount));
  }
  const taxable = subtotal + charges - discount;
  const parts: TaxedPart[] = isDirect
    ? [{ taxId: fields.taxId, paise: taxable }]
    : [
        ...rows.map((r) => ({ taxId: rowTaxId(r, fields), paise: lineAmountPaise(num(r.hours), num(r.rate)) })),
        ...customParts(custom, fields.taxId),
      ];
  if (!isDirect && hasCharges(fields)) parts.push({ taxId: chargesTaxId(rows, fields), paise: charges - discount });
  const { taxPaise: tax, lines: taxLines, problem: taxProblem } = previewTax(fields.billType, parts, taxes, interState);
  // Hours are summed in hundredths so 8.1 + 8.2 reads 16.3, not 16.299999999999997.
  const hours = rows.reduce((s, r) => s + toPaise(num(r.hours)), 0);
  const { total, roundOff } = roundPaise(
    deductions.reduce((s, d) => s - d.paise, taxable + tax - dieselAdvance),
    !!fields.roundToRupee,
  );
  return {
    subtotal: fromPaise(subtotal),
    custom: fromPaise(customTotal),
    charges: fromPaise(charges),
    deductions: deductions.map((d) => ({ label: d.label, amount: fromPaise(d.paise) })),
    discount: fromPaise(discount),
    taxable: fromPaise(taxable),
    tax: fromPaise(tax),
    taxLines,
    taxProblem,
    hours: fromPaise(hours),
    dieselAdvance: fromPaise(dieselAdvance),
    roundOff: fromPaise(roundOff),
    total: fromPaise(total),
  };
}

// ---- validation -----------------------------------------------------------

/** Editing a bill always needs a bill number and a GST bill offers a box for one; a new
 * non-GST bill is numbered automatically unless the user opts to type one. */
export function billNumberEntry(mode: "create" | "edit", billType: BillType): "typed" | "auto-or-manual" {
  return mode === "edit" || billType === "GST" ? "typed" : "auto-or-manual";
}

/** Whether the bill number comes from the user (rather than the server). */
function numberIsTyped(mode: "create" | "edit", f: Pick<BillFields, "billType" | "manualNumber">): boolean {
  return billNumberEntry(mode, f.billType) === "typed" || f.manualNumber;
}

/** Why the bill cannot be saved yet, as a short message for the user, or null
 * when it can. The single place that decides whether Save is enabled. */
export function submitBlocker(input: {
  mode: "create" | "edit";
  isDirect: boolean;
  fields: Pick<BillFields, "customerId" | "billType" | "manualNumber" | "billNumber">;
  rows: Row[];
  custom?: CustomRow[];
}): string | null {
  const { mode, isDirect, fields, rows, custom = [] } = input;
  if (!fields.customerId) return "Choose a customer";
  if (!isDirect) {
    if (rows.length === 0 && custom.length === 0) return "Add at least one row";
    if (rows.some(r => !r.attachment || num(r.rate) < 0.01)) return "Choose a tool and enter a rate on every row";
    if (rows.some((r) => !r.excavatorId || !r.siteName.trim() || num(r.hours) <= 0)) {
      return "Every row needs a machine, a site and hours";
    }
  }
  const problem = isDirect ? null : customProblem(custom);
  if (problem) return problem;
  // A new GST bill left blank gets the next number of its financial year.
  const blankAllowed = mode === "create" && fields.billType === "GST";
  if (numberIsTyped(mode, fields) && !blankAllowed && fields.billNumber.trim() === "") return "Enter the bill number";
  return null;
}

/** The same for the parts only a direct bill has. */
export const directBlocker = (d: DirectFields): string | null =>
  otherToolsProblem(billedTools(d.otherTools)) ?? meterProblem(d.startMeter, d.endMeter);

// ---- request body ---------------------------------------------------------

/** The JSON the create (Summary Bill) and edit (PATCH) endpoints take. The
 * idempotency key / expectedVersion are added by the caller. */
export function buildPayload(input: {
  mode: "create" | "edit";
  isDirect: boolean;
  fields: BillFields;
  direct: DirectFields;
  rows: Row[];
  custom?: CustomRow[];
  draft?: boolean;
}): Record<string, unknown> {
  const { mode, isDirect, fields: f, direct, rows, custom = [], draft } = input;
  // A new non-GST bill is numbered by the server unless the user chose to type
  // a number; whatever sits in the box (say, from a GST bill typed earlier and
  // since switched away from) must not become the number.
  const isGst = f.billType === "GST";
  const common = {
    customerId: f.customerId,
    billDate: f.billDate,
    billType: f.billType,
    billNumber: numberIsTyped(mode, f) ? f.billNumber.trim() || undefined : undefined,
    taxId: isGst ? taxIdForServer(f.taxId) : undefined,
    buyerGstin: f.buyerGstin.trim() || undefined,
    bankAccountId: f.bankAccountId || undefined,
    showQr: f.showQr,
    notes: f.notes.trim() || undefined,
    showCustomerPhone: f.showCustomerPhone,
    transportCharges: num(f.transport),
    deductTransport: f.deductTransport,
    dieselLiters: num(f.dieselLiters),
    dieselPricePerLiter: num(f.dieselRate),
    deductDiesel: f.deductDiesel,
    // Blank on a new bill: the customer's payment terms. Blank on an edit: no due date.
    dueDate: f.dueDate || (mode === "edit" ? null : undefined),
    roundToRupee: f.roundToRupee,
    draft: draft || undefined,
  };
  if (isDirect) {
    return {
      ...common,
      excavatorId: direct.excavatorId,
      fromDate: direct.fromDate,
      toDate: direct.toDate,
      bucketHours: num(direct.bucketHours),
      bucketRate: num(direct.bucketRate),
      breakerHours: num(direct.breakerHours),
      breakerRate: num(direct.breakerRate),
      otherTools: billedTools(direct.otherTools),
      startMeter: meterValue(direct.startMeter),
      endMeter: meterValue(direct.endMeter),
    };
  }
  return {
    ...common,
    items: rows.map((r) => ({
      id: r.id,
      excavatorId: r.excavatorId,
      siteName: r.siteName,
      attachment: r.attachment || undefined,
      fromDate: r.fromDate,
      toDate: r.toDate,
      hours: num(r.hours),
      ratePerHour: num(r.rate),
      taxId: isGst ? taxIdForServer(rowTaxId(r, f)) : undefined,
    })),
    chargesTaxId: isGst && hasCharges(f) ? taxIdForServer(chargesTaxId(rows, f)) : undefined,
    customItems: customPayload(custom, isGst, f.taxId),
    siteName: f.siteName?.trim() ?? undefined,
    kind: mode === "create" ? f.kind : undefined,
    fuelCharges: num(f.fuel),
    extraCharges: num(f.extra),
    deductFuel: f.deductFuel,
    deductExtra: f.deductExtra,
    bucketCharge: num(f.bucket),
    breakerCharge: num(f.breaker),
    discount: num(f.discount),
  };
}

// ---- row building ---------------------------------------------------------

export type RowContext = {
  makeKey: () => number;
  /** The machine a brand-new row starts with. */
  firstMachineId: string;
  /** A machine's current site name ("" when it has none). */
  siteFor: (excavatorId: string) => string;
  today: string;
};

/** A new row that carries the machine/site/hours/rate of `prev` forward and
 * starts on the next day, so repeated "add row" walks down a date range. */
export function newRowFrom(prev: Row | undefined, ctx: RowContext): Row {
  return {
    key: ctx.makeKey(),
    excavatorId: prev?.excavatorId ?? ctx.firstMachineId,
    siteName: prev?.siteName ?? ctx.siteFor(ctx.firstMachineId),
    fromDate: prev ? addDays(prev.toDate, 1) : ctx.today,
    toDate: prev ? addDays(prev.toDate, 1) : ctx.today,
    hours: prev?.hours ?? "",
    rate: prev?.rate ?? "",
    attachment: prev?.attachment ?? "",
    taxId: prev?.taxId,
  };
}

/** Switching a row's machine follows the new machine's site, unless the user
 * typed a custom site for the row. */
export function machinePatch(row: Row, excavatorId: string, siteFor: (id: string) => string): Partial<Row> {
  const previousDefault = siteFor(row.excavatorId);
  return {
    excavatorId,
    siteName: !row.siteName || row.siteName === previousDefault ? siteFor(excavatorId) : row.siteName,
  };
}

/** Editing "from" keeps a single-day row single-day and never leaves "to" before it. */
export function fromDatePatch(row: Row, fromDate: string): Partial<Row> {
  return {
    fromDate,
    toDate: row.toDate === row.fromDate || row.toDate < fromDate ? fromDate : row.toDate,
  };
}

/** Values pasted from Excel/Sheets (a column or a row, separated by newlines or
 * tabs). Returns null for anything that is not 2+ numbers, so an ordinary
 * single-value paste keeps its normal behaviour. */
export function parseNumberPaste(text: string): string[] | null {
  const values = text
    .split(/[\r\n\t]+/)
    .map((v) => v.trim().replace(/,/g, ""))
    .filter((v) => v !== "");
  if (values.length < 2 || values.some((v) => Number.isNaN(Number(v)))) return null;
  return values;
}

/** Writes `values` into `col` from `startIndex` downward, adding rows (copied
 * from the last one) as needed. */
export function pasteDown(
  rows: Row[],
  startIndex: number,
  col: "hours" | "rate",
  values: string[],
  ctx: RowContext,
): Row[] {
  const next = [...rows];
  values.forEach((v, i) => {
    const idx = startIndex + i;
    if (idx >= next.length) next.push(newRowFrom(next[next.length - 1], ctx));
    next[idx] = { ...next[idx], [col]: v };
  });
  return next;
}

/** Rows for recorded work: one per day, or one per machine + site + tool + rate over the whole
 * period. Work a row already covers (same machine and tool on that day) is left out. */
export function recordedRows(
  lines: RecordedLine[],
  existing: Row[],
  perDay: boolean,
  makeKey: () => number,
): { rows: Row[]; added: RecordedLine[] } {
  const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
  const added = lines.filter(
    (l) =>
      !existing.some(
        (r) =>
          r.excavatorId === l.excavatorId &&
          same(r.attachment, l.attachment) &&
          same(r.siteName, l.siteName) &&
          r.fromDate <= l.date &&
          l.date <= r.toDate,
      ),
  );
  const groups = new Map<string, RecordedLine[]>();
  for (const l of added) {
    const key = JSON.stringify([l.excavatorId, l.siteName, l.attachment, l.rate, perDay ? l.date : ""]);
    groups.set(key, [...(groups.get(key) ?? []), l]);
  }
  const rows = [...groups.values()].map((g) => {
    const dates = g.map((l) => l.date).sort();
    return {
      key: makeKey(),
      excavatorId: g[0].excavatorId,
      siteName: g[0].siteName,
      fromDate: dates[0],
      toDate: dates[dates.length - 1],
      hours: String(fromPaise(g.reduce((s, l) => s + toPaise(l.hours), 0))),
      rate: g[0].rate ? String(g[0].rate) : "",
      attachment: g[0].attachment,
    };
  });
  return { rows, added };
}

/** The rows Quick Fill adds: one per day per machine, or one per machine for the
 * whole period. A blank site falls back to each machine's own site. */
export function quickFillRows(
  p: QuickFillParams,
  ctx: Pick<RowContext, "makeKey" | "siteFor">,
): { rows: Row[] } | { error: string } {
  if (p.machineIds.length === 0) return { error: "Pick at least one machine" };
  if (!p.from || !p.to || p.to < p.from) return { error: "Check the dates" };
  if (num(p.hours) <= 0) return { error: "Enter the hours" };
  const days = p.perDay ? daysBetween(p.from, p.to) : null;
  const rows: Row[] = [];
  for (const machineId of p.machineIds) {
    const base = {
      excavatorId: machineId,
      siteName: p.site.trim() || ctx.siteFor(machineId),
      hours: p.hours,
      rate: p.rate,
      attachment: p.attachment,
    };
    if (days) {
      for (const day of days) rows.push({ key: ctx.makeKey(), ...base, fromDate: day, toDate: day });
    } else {
      rows.push({ key: ctx.makeKey(), ...base, fromDate: p.from, toDate: p.to });
    }
  }
  return { rows };
}
