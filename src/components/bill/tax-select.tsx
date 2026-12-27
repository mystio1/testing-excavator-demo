"use client";

import { useMemo } from "react";
import { Combobox } from "@base-ui/react/combobox";
import { Check, ChevronDown } from "lucide-react";
import { NO_TAX, type TaxOption, type TaxRow } from "@/lib/tax";
import { formatCurrency } from "@/lib/utils/currency";
import { cn } from "@/lib/utils";
import { Field, FormAlert } from "./editor/form-parts";

type Group = { label: string; items: string[] };

/** The searchable tax dropdown of a GST bill: None, Exempted, GST groups (same
 * state) and IGST rates (other state). */
export function TaxSelect({
  id,
  label,
  value,
  taxes,
  onChange,
  placeholder = "Choose a tax",
  className,
}: {
  id?: string;
  /** Read out by screen readers; needed where there is no visible label. */
  label?: string;
  value: string;
  taxes: TaxOption[];
  onChange: (value: string) => void;
  placeholder?: string;
  className?: string;
}) {
  const names = useMemo(() => new Map([[NO_TAX, "None"], ...taxes.map((t) => [t.value, t.name] as const)]), [taxes]);
  const groups = useMemo<Group[]>(() => {
    const of = (kind: string) => taxes.filter((t) => t.kind === kind).map((t) => t.value);
    return [
      { label: "No tax", items: [NO_TAX, ...of("EXEMPT")] },
      { label: "Same state (CGST + SGST)", items: of("GROUP") },
      { label: "Other state (IGST)", items: of("IGST") },
    ].filter((g) => g.items.length > 0);
  }, [taxes]);

  return (
    <Combobox.Root
      items={groups}
      value={names.has(value) ? value : null}
      onValueChange={(v: string | null) => v && onChange(v)}
      itemToStringLabel={(v: string) => names.get(v) ?? ""}
    >
      <Combobox.Trigger
        id={id}
        aria-label={label}
        className={cn(
          "flex h-11 w-full min-w-0 items-center justify-between gap-1 rounded-md border border-control bg-transparent px-3 text-left text-base outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50",
          className,
        )}
      >
        <span className={cn("truncate", !names.has(value) && "text-muted-foreground")}>{names.get(value) ?? placeholder}</span>
        <ChevronDown aria-hidden className="size-4 shrink-0 text-muted-foreground" />
      </Combobox.Trigger>
      <Combobox.Portal>
        <Combobox.Positioner sideOffset={4} align="start" className="z-50">
          <Combobox.Popup
            aria-label="Choose a tax"
            className="flex max-h-[min(22rem,var(--available-height))] w-[max(var(--anchor-width),15rem)] max-w-[var(--available-width)] flex-col rounded-xl bg-popover text-sm text-popover-foreground shadow-lg ring-1 ring-foreground/10 outline-none"
          >
            <div className="border-b p-2">
              <Combobox.Input
                aria-label="Search taxes"
                placeholder="Search tax, e.g. 18"
                className="h-10 w-full rounded-md border border-control bg-transparent px-3 text-base outline-none focus-visible:border-ring"
              />
            </div>
            <Combobox.Empty className="px-3 text-muted-foreground not-empty:py-4">No tax found</Combobox.Empty>
            <Combobox.List className="overflow-y-auto overscroll-contain p-1 empty:p-0">
              {(group: Group) => (
                <Combobox.Group key={group.label} items={group.items}>
                  <Combobox.GroupLabel className="px-2 pt-2 pb-1 text-xs font-semibold text-muted-foreground">
                    {group.label}
                  </Combobox.GroupLabel>
                  <Combobox.Collection>
                    {(item: string) => (
                      <Combobox.Item
                        key={item}
                        value={item}
                        className="flex min-h-11 cursor-pointer items-center justify-between gap-2 rounded-lg px-2 outline-none data-highlighted:bg-accent data-highlighted:text-accent-foreground"
                      >
                        {names.get(item)}
                        <Combobox.ItemIndicator>
                          <Check aria-hidden className="size-4" />
                        </Combobox.ItemIndicator>
                      </Combobox.Item>
                    )}
                  </Combobox.Collection>
                </Combobox.Group>
              )}
            </Combobox.List>
          </Combobox.Popup>
        </Combobox.Positioner>
      </Combobox.Portal>
    </Combobox.Root>
  );
}

/** The tax part of a GST bill's "Bill Type" card, shared by all bill forms. */
export function BillTaxFields({
  label,
  value,
  onChange,
  charges,
  taxes,
  rows,
  problem,
}: {
  label: string;
  /** null when the rows use different taxes. */
  value: string | null;
  onChange: (value: string) => void;
  /** Present when the bill has charges or a discount to tax. */
  charges?: { value: string; onChange: (value: string) => void } | null;
  taxes: TaxOption[];
  rows: TaxRow[];
  problem: string | null;
}) {
  return (
    <div className="flex flex-col gap-4">
      <Field label={label}>
        {(id) => (
          <TaxSelect
            id={id}
            value={value ?? ""}
            taxes={taxes}
            onChange={onChange}
            placeholder={value === null ? "Different on each row" : undefined}
          />
        )}
      </Field>
      {charges && (
        <Field label="Tax on charges and discount">
          {(id) => <TaxSelect id={id} value={charges.value} taxes={taxes} onChange={charges.onChange} />}
        </Field>
      )}
      {rows.length > 0 && (
        <dl aria-label="Tax amounts" className="flex flex-col gap-1 rounded-lg bg-muted/50 px-3 py-2 text-sm">
          {rows.map((r) => (
            <div key={r.label} className="flex justify-between gap-3">
              <dt className="text-muted-foreground">{r.label}</dt>
              <dd className="shrink-0 font-semibold tabular-nums">{formatCurrency(r.amount)}</dd>
            </div>
          ))}
        </dl>
      )}
      {problem && <FormAlert>{problem}</FormAlert>}
    </div>
  );
}
