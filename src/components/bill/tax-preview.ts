/**
 * Browser-side preview of a bill's tax. It mirrors billTax() on the server
 * (src/lib/services/taxes.ts) in integer paise. The server works everything out
 * again from the tax ids; tests/unit/money-property.test.ts checks they agree.
 */
import { MIXED_TAX_MESSAGE, NEGATIVE_TAX_MESSAGE, NO_TAX, mixesStates, type TaxLine, type TaxOption, type TaxSnapshot } from "@/lib/tax";
import { taxForStates } from "@/lib/indian-states";
import { fromPaise, gstTaxPaise } from "./money-preview";

/** An amount and the dropdown value of its tax ("" = nothing chosen yet). */
export type TaxedPart = { taxId: string; paise: number };

export type TaxPreview = {
  taxPaise: number;
  lines: TaxLine[];
  /** Why this can't be saved yet, or null. */
  problem: string | null;
};

/** `interState`: the customer is in another state (IGST) or the same one (CGST + SGST); null = not
 * known, so the chosen tax is used as it is. The server decides the same way. */
export function previewTax(billType: string, parts: TaxedPart[], taxes: TaxOption[], interState: boolean | null = null): TaxPreview {
  if (billType !== "GST") return { taxPaise: 0, lines: [], problem: null };
  const byValue = new Map(taxes.map((t) => [t.value, { ...taxForStates(t, interState), value: t.value }]));
  const groups = new Map<string, number>();
  for (const p of parts) if (byValue.has(p.taxId)) groups.set(p.taxId, (groups.get(p.taxId) ?? 0) + p.paise);

  let taxPaise = 0;
  const lines = [...groups].map(([value, taxable]): TaxLine => {
    const { value: _value, ...t } = byValue.get(value)!;
    void _value;
    const tax = t.kind === "EXEMPT" ? 0 : gstTaxPaise(taxable, t.rate);
    const cgst = Math.round(tax / 2);
    taxPaise += tax;
    return {
      ...t,
      taxable: fromPaise(taxable),
      tax: fromPaise(tax),
      cgst: t.kind === "GROUP" ? fromPaise(cgst) : null,
      sgst: t.kind === "GROUP" ? fromPaise(tax - cgst) : null,
      igst: t.kind === "IGST" ? fromPaise(tax) : null,
    };
  });

  const problem = parts.some((p) => p.taxId !== NO_TAX && !byValue.has(p.taxId))
    ? "Choose a tax"
    : mixesStates(lines)
      ? MIXED_TAX_MESSAGE
      : lines.some((l) => l.taxable < 0)
        ? NEGATIVE_TAX_MESSAGE
        : null;
  return { taxPaise, lines, problem };
}

/** A new GST bill starts on GST@18% (as it always has), if that is still on. */
export const defaultTaxId = (taxes: TaxOption[]): string =>
  (taxes.find((t) => t.kind === "GROUP" && t.rate === 18) ?? taxes.find((t) => t.kind === "GROUP"))?.value ?? "";

/** What the server expects: null for None, undefined when nothing is chosen. */
export const taxIdForServer = (value: string): string | null | undefined => (value === NO_TAX ? null : value || undefined);

export const taxNameOf = (taxes: TaxOption[], value: string): string | null => taxes.find((t) => t.value === value)?.name ?? null;

const sameTax = (a: TaxSnapshot, b: TaxSnapshot) =>
  a.name === b.name && a.kind === b.kind && a.rate === b.rate && a.cgstRate === b.cgstRate;

/** Choices when editing: the bill's own saved taxes, then today's list without look-alikes. */
export function optionsForEdit(saved: TaxOption[], active: TaxOption[]): TaxOption[] {
  return [...saved, ...active.filter((a) => !saved.some((s) => sameTax(s, a)))];
}
