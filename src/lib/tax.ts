/**
 * GST taxes: the shapes, the starting tax list, and the rules shared by the
 * server and the bill forms. No Prisma and no React, so both can import it.
 *
 * A bill never points at a live tax. It stores a COPY (TaxSnapshot / TaxLine),
 * so renaming, re-rating or turning off a tax later can't change an old bill.
 */

export type TaxKind = "EXEMPT" | "CGST" | "SGST" | "IGST" | "GROUP";

/** A tax as stored inside a bill. Rates are percentages. */
export type TaxSnapshot = {
  id: string;
  name: string;
  kind: "EXEMPT" | "GROUP" | "IGST";
  rate: number;
  cgstRate: number | null;
  sgstRate: number | null;
  igstRate: number | null;
};

/** One tax on a bill with the rupee amounts it produced (null = not that kind of tax). */
export type TaxLine = TaxSnapshot & {
  taxable: number;
  tax: number;
  cgst: number | null;
  sgst: number | null;
  igst: number | null;
};

/** A choice in the bill's tax dropdown. `value` is what the form sends back. */
export type TaxOption = TaxSnapshot & { value: string };

/** The dropdown value for "None" (sent to the server as null). */
export const NO_TAX = "NONE";

// ---- the starting list ----------------------------------------------------

export type BuiltInTax = { key: string; name: string; kind: TaxKind; rate: number; cgstKey?: string; sgstKey?: string };

const HALF_RATES = [0, 0.125, 1.5, 2.5, 6, 9, 14, 20];
const IGST_RATES = [0, 0.25, 3, 5, 12, 18, 28, 40];

/** 25 rates + 8 groups. The migration seeds the same list for businesses that
 * already exist (tests/bills/taxes.test.ts checks the two agree). */
export const BUILT_IN_TAXES: BuiltInTax[] = [
  { key: "exempt", name: "Exempted", kind: "EXEMPT", rate: 0 },
  ...HALF_RATES.map((r) => ({ key: `cgst-${r}`, name: `CGST@${r}%`, kind: "CGST" as const, rate: r })),
  ...HALF_RATES.map((r) => ({ key: `sgst-${r}`, name: `SGST@${r}%`, kind: "SGST" as const, rate: r })),
  ...IGST_RATES.map((r) => ({ key: `igst-${r}`, name: `IGST@${r}%`, kind: "IGST" as const, rate: r })),
  ...HALF_RATES.map((r) => ({
    key: `gst-${r * 2}`,
    name: `GST@${r * 2}%`,
    kind: "GROUP" as const,
    rate: r * 2,
    cgstKey: `cgst-${r}`,
    sgstKey: `sgst-${r}`,
  })),
];

/** Fixed ids make seeding repeatable: a second run finds the same rows. */
export const builtInTaxId = (businessId: string, key: string) => `tax_${businessId}_${key}`;

// ---- what a saved bill used -----------------------------------------------

type SavedTaxSource = {
  billType: string;
  gstPercentage?: unknown;
  taxLines?: unknown;
  chargesTax?: unknown;
  items?: { tax?: unknown }[];
};

/** The value the edit form sends to mean "keep the tax this bill was saved with". */
export const savedTaxValue = (t: TaxSnapshot) => `saved:${t.id}:${t.rate}:${t.name}`;

/** A GST bill made before the tax list existed only stored a percentage. */
export function legacyTax(gstPercentage: unknown): TaxSnapshot {
  const rate = Number(gstPercentage) || 0;
  return { id: "legacy", name: `GST@${rate}%`, kind: "GROUP", rate, cgstRate: rate / 2, sgstRate: rate / 2, igstRate: null };
}

export const isLegacyGstBill = (b: Pick<SavedTaxSource, "billType" | "taxLines">) => b.billType === "GST" && b.taxLines == null;

/** Every tax stored inside a bill, without duplicates. */
export function savedTaxes(bill: SavedTaxSource): TaxSnapshot[] {
  if (bill.billType !== "GST") return [];
  if (isLegacyGstBill(bill)) return [legacyTax(bill.gstPercentage)];
  const all = [...(bill.items ?? []).map((i) => i.tax), bill.chargesTax, ...((bill.taxLines as unknown[]) ?? [])];
  const byValue = new Map<string, TaxSnapshot>();
  for (const raw of all) {
    if (!raw) continue;
    const { id, name, kind, rate, cgstRate, sgstRate, igstRate } = raw as TaxSnapshot;
    const t = { id, name, kind, rate, cgstRate, sgstRate, igstRate };
    byValue.set(savedTaxValue(t), t);
  }
  return [...byValue.values()];
}

/** The dropdown value for a tax stored on a bill line (null = None). */
export const valueOfSaved = (tax: unknown): string => (tax ? savedTaxValue(tax as TaxSnapshot) : NO_TAX);

// ---- printing -------------------------------------------------------------

export type TaxRow = { label: string; amount: number };

type TaxedBill = {
  billType: string;
  gstPercentage?: number | null;
  cgst?: number | null;
  sgst?: number | null;
  taxLines?: TaxLine[] | null;
};

/** The tax rows of a bill: CGST and SGST, or IGST, per tax used. The one
 * source for the form's review card, the printed bill / PDF and Excel. */
export function taxRows(bill: TaxedBill): TaxRow[] {
  if (bill.billType !== "GST") return [];
  if (!bill.taxLines) {
    if (bill.cgst == null) return [];
    const half = (bill.gstPercentage ?? 0) / 2;
    return [
      { label: `CGST (${half}%)`, amount: bill.cgst },
      { label: `SGST (${half}%)`, amount: bill.sgst ?? 0 },
    ];
  }
  const several = bill.taxLines.length > 1;
  return bill.taxLines.flatMap((l) => {
    const on = several ? ` on ₹${l.taxable.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : "";
    if (l.kind === "EXEMPT") return [{ label: `${l.name}${on}`, amount: 0 }];
    if (l.kind === "IGST") return [{ label: `IGST (${l.igstRate}%)${on}`, amount: l.igst ?? 0 }];
    return [
      { label: `CGST (${l.cgstRate}%)${on}`, amount: l.cgst ?? 0 },
      { label: `SGST (${l.sgstRate}%)${on}`, amount: l.sgst ?? 0 },
    ];
  });
}

/** GST groups are for the same state and IGST for another state, so one bill can't have both. */
export const MIXED_TAX_MESSAGE = "Use GST rates or IGST rates on a bill, not both. GST is for the same state, IGST for another state.";
export const mixesStates = (taxes: ({ kind: string } | null | undefined)[]) =>
  taxes.some((t) => t?.kind === "GROUP") && taxes.some((t) => t?.kind === "IGST");

export const NEGATIVE_TAX_MESSAGE =
  "The discount is larger than the charges in its tax. Choose the same tax for charges and discount as for the work.";
