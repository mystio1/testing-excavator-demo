"use client";

import { Plus, Trash2 } from "lucide-react";
import { ITEM_PRESETS, ITEM_UNITS, UNIT_LABEL, type BillCustomItem, type ItemUnit } from "@/lib/custom-items";
import type { TaxOption } from "@/lib/tax";
import { formatCurrency } from "@/lib/utils/currency";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/native-select";
import { CheckboxField, Field } from "./editor/form-parts";
import { lineAmountPaise, lineAmountRupees } from "./money-preview";
import { taxIdForServer, taxNameOf, type TaxedPart } from "./tax-preview";
import { TaxSelect } from "./tax-select";

/** Lines that are not machine hours, as typed. Shared by the bill forms and quotations. */
export type CustomRow = {
  key: number;
  description: string;
  qty: string;
  unit: ItemUnit;
  rate: string;
  date: string;
  from: string;
  to: string;
  /** This item's tax; absent = the bill's tax. */
  taxId?: string;
};

const n = (v: string) => Number(v) || 0;
const nextKey = (rows: CustomRow[]) => rows.reduce((m, r) => Math.max(m, r.key), 0) + 1;

export const customRow = (key: number, item: Partial<Omit<CustomRow, "key">> = {}): CustomRow => ({
  key, description: "", qty: "1", unit: "fixed", rate: "", date: "", from: "", to: "", ...item,
});

/** Saved items back into the form. `taxId` gives the dropdown value of a saved tax. */
export const customRowsFrom = (items: BillCustomItem[], taxId: (tax: BillCustomItem["tax"]) => string | undefined): CustomRow[] =>
  items.map((i, key) =>
    customRow(key, { description: i.description, qty: String(i.qty), unit: i.unit, rate: String(i.rate), date: i.date ?? "", from: i.from ?? "", to: i.to ?? "", taxId: taxId(i.tax) }),
  );

export const customPaise = (rows: CustomRow[]) => rows.reduce((s, r) => s + lineAmountPaise(n(r.qty), n(r.rate)), 0);
export const customParts = (rows: CustomRow[], billTax: string): TaxedPart[] =>
  rows.map((r) => ({ taxId: r.taxId ?? billTax, paise: lineAmountPaise(n(r.qty), n(r.rate)) }));

export const customProblem = (rows: CustomRow[]): string | null =>
  rows.some((r) => !r.description.trim() || n(r.qty) < 0.01 || r.rate.trim() === "" || n(r.rate) < 0)
    ? "Every other item needs a description, a quantity and a rate"
    : null;

/** What the server takes. The amount is worked out there. */
export const customPayload = (rows: CustomRow[], isGst: boolean, billTax: string) =>
  rows.map((r) => ({
    description: r.description.trim(),
    qty: n(r.qty),
    unit: r.unit,
    rate: n(r.rate),
    taxId: isGst ? taxIdForServer(r.taxId ?? billTax) : undefined,
    date: r.date || undefined,
    from: r.from.trim() || undefined,
    to: r.to.trim() || undefined,
  }));

export const customPreview = (rows: CustomRow[]): BillCustomItem[] =>
  rows.map((r) => ({
    description: r.description, qty: n(r.qty), unit: r.unit, rate: n(r.rate), amount: lineAmountRupees(n(r.qty), n(r.rate)), tax: null,
    date: r.date || undefined, from: r.from || undefined, to: r.to || undefined,
  }));

/** Mirrors roundTotal() on the server, in paise. */
export function roundPaise(total: number, round: boolean) {
  const rounded = round ? Math.sign(total) * Math.round(Math.abs(total) / 100) * 100 : total;
  return { total: rounded, roundOff: rounded - total };
}

export function CustomItemsFields({
  rows,
  onChange,
  trips,
  title = "Other Items",
  tax,
  overtimeHours = 0,
}: {
  rows: CustomRow[];
  onChange: (rows: CustomRow[]) => void;
  /** Transport bill: trips with a date and two places. */
  trips?: boolean;
  title?: string;
  /** GST: the taxes on offer and the bill's own. */
  tax: { taxes: TaxOption[]; fallback: string } | null;
  /** Overtime on the chosen work, offered as the quantity of "Operator overtime". */
  overtimeHours?: number;
}) {
  const update = (key: number, change: Partial<CustomRow>) => onChange(rows.map((r) => (r.key === key ? { ...r, ...change } : r)));
  const add = (item?: Partial<CustomRow>) => onChange([...rows, customRow(nextKey(rows), item)]);

  return (
    <Card>
      <CardContent className="flex flex-col gap-3">
        <h2 className="text-base font-semibold">{title}</h2>
        {!trips && (
          <div role="group" aria-label="Add an item" className="flex flex-wrap gap-2">
            {ITEM_PRESETS.map((p) => (
              <Button
                key={p.description}
                type="button"
                variant="outline"
                className="h-11 px-3"
                onClick={() => add({ ...p, qty: p.description === "Operator overtime" && overtimeHours > 0 ? String(overtimeHours) : "1" })}
              >
                <Plus aria-hidden className="size-4" />
                {p.description}
              </Button>
            ))}
          </div>
        )}
        {overtimeHours > 0 && (
          <p className="text-xs text-muted-foreground">The chosen work has {overtimeHours} hrs of overtime. Add it as Operator overtime if you charge for it.</p>
        )}
        {rows.map((r, i) => (
          <div key={r.key} role="group" aria-label={`${trips ? "Trip" : "Item"} ${i + 1}`} className="@container flex flex-col gap-3 rounded-lg border p-3">
            <div className="flex items-end gap-2">
              <Field label="Description" className="flex-1">
                {(id) => <Input id={id} value={r.description} maxLength={300} onChange={(e) => update(r.key, { description: e.target.value })} className="h-11" />}
              </Field>
              <Button type="button" variant="ghost" className="size-11 shrink-0 text-destructive" aria-label={`Remove ${r.description || "item"}`} onClick={() => onChange(rows.filter((x) => x.key !== r.key))}>
                <Trash2 aria-hidden className="size-4" />
              </Button>
            </div>
            {(trips || r.unit === "trip") && (
              <div className="grid grid-cols-1 gap-3 @min-[420px]:grid-cols-3">
                <Field label="Date">{(id) => <Input id={id} type="date" value={r.date} onChange={(e) => update(r.key, { date: e.target.value })} className="h-11 px-2" />}</Field>
                <Field label="From">{(id) => <Input id={id} value={r.from} maxLength={120} onChange={(e) => update(r.key, { from: e.target.value })} className="h-11" />}</Field>
                <Field label="To">{(id) => <Input id={id} value={r.to} maxLength={120} onChange={(e) => update(r.key, { to: e.target.value })} className="h-11" />}</Field>
              </div>
            )}
            <div className="grid grid-cols-2 gap-3 @min-[420px]:grid-cols-4">
              <Field label="Unit">
                {(id) => (
                  <NativeSelect id={id} value={r.unit} onChange={(e) => update(r.key, { unit: e.target.value as ItemUnit })} className="h-11 min-w-0">
                    {ITEM_UNITS.map((u) => (
                      <option key={u} value={u}>
                        {UNIT_LABEL[u]}
                      </option>
                    ))}
                  </NativeSelect>
                )}
              </Field>
              <Field label="Quantity">
                {(id) => <Input id={id} type="number" min="0.01" step="0.01" inputMode="decimal" value={r.qty} onChange={(e) => update(r.key, { qty: e.target.value })} className="h-11" />}
              </Field>
              <Field label="Rate">
                {(id) => <Input id={id} type="number" min="0" step="0.01" inputMode="decimal" value={r.rate} onChange={(e) => update(r.key, { rate: e.target.value })} className="h-11" />}
              </Field>
              <div className="flex flex-col justify-end gap-2 text-sm">
                <span className="text-muted-foreground">Amount</span>
                <span className="flex h-11 items-center font-semibold tabular-nums">{formatCurrency(lineAmountRupees(n(r.qty), n(r.rate)))}</span>
              </div>
            </div>
            {tax && (
              <Field label="Tax">
                {(id) => <TaxSelect id={id} value={r.taxId ?? tax.fallback} taxes={tax.taxes} onChange={(taxId) => update(r.key, { taxId })} placeholder={taxNameOf(tax.taxes, tax.fallback) ?? undefined} />}
              </Field>
            )}
          </div>
        ))}
        <Button type="button" variant="secondary" className="h-11 self-start px-3" onClick={() => add(trips ? { unit: "trip" } : undefined)}>
          <Plus aria-hidden className="size-4" />
          {trips ? "Add trip" : "Add custom item"}
        </Button>
      </CardContent>
    </Card>
  );
}

/** Due date and rounding, the same on every bill form. */
export function DueAndRounding({
  dueDate,
  onDueDate,
  round,
  onRound,
  dueHint = "Leave blank to use the customer's payment terms.",
}: {
  dueDate?: string;
  onDueDate?: (v: string) => void;
  round: boolean;
  onRound: (v: boolean) => void;
  dueHint?: string;
}) {
  return (
    <div className="flex flex-col gap-1">
      {onDueDate && (
        <>
          <Field label="Due Date (Optional)">
            {(id) => <Input id={id} type="date" value={dueDate} onChange={(e) => onDueDate(e.target.value)} className="h-11 px-2" />}
          </Field>
          <p className="text-xs text-muted-foreground">{dueHint}</p>
        </>
      )}
      <CheckboxField checked={round} onChange={onRound}>
        Round the total to the nearest rupee
      </CheckboxField>
    </div>
  );
}
