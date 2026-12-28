"use client";

import { useId } from "react";
import { Plus, Trash2 } from "lucide-react";
import { useTools } from "@/components/tools-context";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { MAX_OTHER_TOOLS, OTHER_TOOL_NAMES, type DirectTool } from "@/lib/direct-tools";
import { Field, MoneyField } from "./editor/form-parts";

/** An extra tool on a direct bill, as typed. */
export type OtherToolRow = { key: number; name: string; hours: string; rate: string };

/** The rows that count: the ones with hours (like Bucket and Breaker). */
export const billedTools = (rows: OtherToolRow[]): DirectTool[] =>
  rows
    .map((r) => ({ name: r.name.trim(), hours: Number(r.hours) || 0, rate: Number(r.rate) || 0 }))
    .filter((t) => t.hours > 0);

/** Tools other than Bucket and Breaker on a direct bill. */
export function OtherToolsFields({ rows, onChange }: { rows: OtherToolRow[]; onChange: (rows: OtherToolRow[]) => void }) {
  const listId = useId();
  const known = useTools();
  const names = [...new Set([...OTHER_TOOL_NAMES, ...known.filter((t) => t !== "Bucket" && t !== "Breaker")])];
  const update = (key: number, patch: Partial<OtherToolRow>) =>
    onChange(rows.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const add = () => {
    const unused = names.find((n) => !rows.some((r) => r.name.trim().toLowerCase() === n.toLowerCase()));
    onChange([...rows, { key: Math.max(0, ...rows.map((r) => r.key)) + 1, name: unused ?? "", hours: "", rate: "" }]);
  };

  return (
    <div className="flex flex-col gap-4">
      <datalist id={listId}>
        {names.map((n) => (
          <option key={n} value={n} />
        ))}
      </datalist>
      {rows.map((r) => {
        const tool = r.name.trim() || "Tool";
        return (
          <div key={r.key} className="grid grid-cols-2 gap-4 rounded-xl border border-dashed p-3">
            <div className="col-span-2 flex items-end gap-2">
              <Field label="Tool Name" className="flex-1">
                {(id) => (
                  <Input
                    id={id}
                    list={listId}
                    value={r.name}
                    maxLength={60}
                    placeholder="e.g. Chaining"
                    onChange={(e) => update(r.key, { name: e.target.value })}
                    className="h-11"
                  />
                )}
              </Field>
              <Button
                type="button"
                variant="outline"
                aria-label={`Remove ${tool}`}
                className="size-11"
                onClick={() => onChange(rows.filter((x) => x.key !== r.key))}
              >
                <Trash2 aria-hidden className="size-4" />
              </Button>
            </div>
            <MoneyField label={`${tool} Hours`} value={r.hours} onChange={(hours) => update(r.key, { hours })} />
            <MoneyField label={`${tool} Rate / Hour`} value={r.rate} onChange={(rate) => update(r.key, { rate })} />
          </div>
        );
      })}
      {rows.length < MAX_OTHER_TOOLS && (
        <Button type="button" variant="outline" className="h-11 self-start" onClick={add}>
          <Plus aria-hidden className="size-4" />
          Add Tool
        </Button>
      )}
    </div>
  );
}

/** Hour-meter readings to print on the bill (optional). */
export function MeterFields({
  start,
  end,
  onStartChange,
  onEndChange,
}: {
  start: string;
  end: string;
  onStartChange: (v: string) => void;
  onEndChange: (v: string) => void;
}) {
  return (
    <div className="grid grid-cols-2 gap-4">
      <MoneyField label="Start Hour Meter (Optional)" value={start} onChange={onStartChange} />
      <MoneyField label="End Hour Meter (Optional)" value={end} onChange={onEndChange} />
    </div>
  );
}

/** null = left blank. */
export const meterValue = (v: string): number | null => (v.trim() === "" ? null : Number(v) || 0);

export const meterProblem = (start: string, end: string): string | null => {
  const [a, b] = [meterValue(start), meterValue(end)];
  return a !== null && b !== null && b < a ? "The end hour meter is lower than the start" : null;
};
