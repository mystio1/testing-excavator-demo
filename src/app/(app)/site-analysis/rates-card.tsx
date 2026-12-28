"use client";

import { useId, useState } from "react";
import { useSWRConfig } from "swr";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { ApiError, apiFetch } from "@/lib/api-client";
import { useApiForm } from "@/lib/use-api-form";
import { useTools } from "@/components/tools-context";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { MAX_SITE_TOOLS, type ToolRates } from "@/lib/attachments";
import { formatCurrency } from "@/lib/utils/currency";
import { todayLocal } from "@/lib/utils/dates";

/** What a rate change alters. /api/layout carries the tool list of the pickers. */
const refresh = (key: unknown) =>
  typeof key === "string" &&
  ["/api/sites", "/api/dashboard", "/api/excavators/performance", "/api/layout"].some((path) => key.startsWith(path));

/** A new row takes the cursor, clear of the phone's bottom bar (plain autoFocus can leave it hidden behind). */
const startTyping = (el: HTMLInputElement | null) => {
  if (!el || el.value) return;
  el.focus({ preventScroll: true });
  el.scrollIntoView({ block: "center" });
};

type ToolRow = { key: number; name: string; rate: string };

/** Hourly rates of the site: Bucket, Brekar and any tool the owner adds, with the inline edit form. A change
 * is effective-dated: earlier work and bills keep their old rates. */
export function RatesCard({
  siteId,
  version,
  bucketRate,
  breakerRate,
  toolRates,
  onReload,
}: {
  siteId: string;
  version: number;
  bucketRate: number | null;
  breakerRate: number | null;
  toolRates: ToolRates;
  onReload: () => void;
}) {
  const { mutate } = useSWRConfig();
  const listId = useId();
  const allTools = useTools();
  const [rows, setRows] = useState<ToolRow[] | null>(null); // null = not editing
  const [conflict, setConflict] = useState(false);
  const { error, pending, run } = useApiForm(async (body: Record<string, unknown>) => {
    setConflict(false);
    try {
      await apiFetch(`/api/sites/${siteId}/rates`, { method: "PATCH", body: JSON.stringify({ ...body, expectedVersion: version }) });
    } catch (err) {
      if (err instanceof ApiError && err.code === "RESOURCE_MODIFIED") setConflict(true);
      throw err;
    }
    await mutate(refresh);
  });

  const saved = Object.entries(toolRates);
  const savedRows = () => saved.map(([name, rate], key) => ({ key, name, rate: String(rate) }));
  const withNew = (list: ToolRow[]) => [...list, { key: Math.max(-1, ...list.map((r) => r.key)) + 1, name: "", rate: "" }];

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const rate = (k: string) => {
      const v = String(fd.get(k) ?? "").trim();
      return v === "" ? null : Number(v);
    };
    const ok = await run({
      bucketRate: rate("bucketRate"),
      breakerRate: rate("breakerRate"),
      toolRates: (rows ?? []).map((r) => ({ name: r.name, rate: Number(r.rate) })),
      effectiveFrom: fd.get("effectiveFrom"),
    });
    if (ok) setRows(null);
  }

  if (!rows) {
    const shown = [["Bucket", bucketRate], ["Brekar", breakerRate], ...saved] as [string, number | null][];
    return (
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="grid grid-cols-2 gap-x-6 gap-y-1 text-sm">
          {shown.map(([name, rate]) => (
            <div key={name} className="contents">
              <span className="break-words text-muted-foreground">{name} Rate</span>
              <span className="font-bold tabular-nums">{rate != null ? `${formatCurrency(rate)}/hour` : "Not set"}</span>
            </div>
          ))}
        </div>
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="secondary" className="h-11" onClick={() => setRows(savedRows())}>
            <Pencil className="size-4" />
            Edit Rates
          </Button>
          {saved.length < MAX_SITE_TOOLS && (
            <Button type="button" variant="secondary" className="h-11" onClick={() => setRows(withNew(savedRows()))}>
              <Plus className="size-4" />
              Add Tool
            </Button>
          )}
        </div>
      </div>
    );
  }

  const change = (key: number, patch: Partial<ToolRow>) => setRows(rows.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const suggested = allTools.filter(
    (t) => t !== "Bucket" && t !== "Breaker" && !rows.some((r) => r.name.trim().toLowerCase() === t.toLowerCase()),
  );

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-3">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="rate-bucket">Bucket Rate (₹/hour)</Label>
          <Input id="rate-bucket" name="bucketRate" type="number" min="0" step="0.01" inputMode="decimal" defaultValue={bucketRate ?? ""} className="h-11" />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="rate-breaker">Brekar / Breaker Rate (₹/hour)</Label>
          <Input id="rate-breaker" name="breakerRate" type="number" min="0" step="0.01" inputMode="decimal" defaultValue={breakerRate ?? ""} className="h-11" />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="rate-from">Effective from</Label>
          <Input id="rate-from" name="effectiveFrom" type="date" defaultValue={todayLocal()} required className="h-11" />
        </div>
      </div>

      <datalist id={listId}>
        {suggested.map((t) => (
          <option key={t} value={t} />
        ))}
      </datalist>
      {rows.map((r) => {
        const tool = r.name.trim() || "new tool";
        return (
          <div key={r.key} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] items-end gap-2 sm:max-w-xl">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`tool-name-${r.key}`}>Tool Name</Label>
              <Input
                id={`tool-name-${r.key}`}
                list={listId}
                value={r.name}
                onChange={(e) => change(r.key, { name: e.target.value })}
                required
                maxLength={40}
                placeholder="e.g. Chaining"
                ref={startTyping}
                className="h-11"
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`tool-rate-${r.key}`}>Rate (₹/hour)</Label>
              <Input
                id={`tool-rate-${r.key}`}
                aria-label={`Rate of ${tool} (₹/hour)`}
                type="number"
                min="0.01"
                step="0.01"
                inputMode="decimal"
                value={r.rate}
                onChange={(e) => change(r.key, { rate: e.target.value })}
                required
                className="h-11"
              />
            </div>
            <Button
              type="button"
              variant="outline"
              className="size-11"
              aria-label={`Remove ${tool}`}
              onClick={() => setRows(rows.filter((x) => x.key !== r.key))}
            >
              <Trash2 aria-hidden className="size-4" />
            </Button>
          </div>
        );
      })}
      {rows.length < MAX_SITE_TOOLS && (
        <Button type="button" variant="outline" className="h-11 self-start" onClick={() => setRows(withNew(rows))}>
          <Plus aria-hidden className="size-4" />
          Add Tool
        </Button>
      )}

      <p className="text-xs text-muted-foreground">
        Work done before this date keeps the old rate, and existing bills are not changed.
        {rows.length > 0 && " A tool you add now also prices its earlier work here that had no rate and is not billed yet."}
      </p>
      {error && (
        <p role="alert" className="text-sm font-medium text-destructive">
          {error}
        </p>
      )}
      {conflict && (
        <Button type="button" variant="secondary" className="h-11" onClick={onReload}>
          Reload latest details
        </Button>
      )}
      <div className="flex gap-2">
        <Button type="submit" size="lg" className="h-11" disabled={pending}>
          {pending ? "Saving..." : "Save Rates"}
        </Button>
        <Button type="button" variant="outline" size="lg" className="h-11" onClick={() => setRows(null)}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
