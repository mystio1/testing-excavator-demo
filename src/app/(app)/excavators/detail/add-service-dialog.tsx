"use client";

import { useMemo, useState } from "react";
import { useSWRConfig } from "swr";
import { AlertTriangle, Plus, Search, Wrench } from "lucide-react";
import { apiFetch } from "@/lib/api-client";
import { useApiForm } from "@/lib/use-api-form";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/native-select";
import { cn } from "@/lib/utils";
import { COMPONENT_CATEGORIES, NOT_ACTIONED, SERVICE_ACTIONS } from "@/lib/validation/serviceRecord";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";

import { todayLocal } from "@/lib/utils/dates";
type CatalogItem = { id: string; name: string; category: string };
type PrevItem = { serviceItemId: string; name: string; category: string; action: string; notes: string | null };
type Row = { checked: boolean; action: string; cost: string; brand: string; notes: string };

function emptyRow(action = "Serviced"): Row {
  return { checked: false, action, cost: "", brand: "", notes: "" };
}

export function AddServiceDialog({
  excavatorId,
  currentHourMeter,
  catalog: initialCatalog,
  previousItems,
  flagged,
}: {
  excavatorId: string;
  currentHourMeter: number;
  catalog: CatalogItem[];
  previousItems: PrevItem[];
  flagged: PrevItem[];
}) {
  const { mutate } = useSWRConfig();
  const [open, setOpen] = useState(false);
  const today = todayLocal();

  const [catalog, setCatalog] = useState<CatalogItem[]>(initialCatalog);
  const flaggedIds = useMemo(() => new Set(flagged.map((f) => f.serviceItemId)), [flagged]);
  const [rows, setRows] = useState<Record<string, Row>>(() => {
    const initial: Record<string, Row> = {};
    for (const item of initialCatalog) {
      initial[item.id] = flaggedIds.has(item.id) ? { ...emptyRow(), checked: true } : emptyRow();
    }
    return initial;
  });

  const { error, pending, run } = useApiForm(async (body: Record<string, unknown>) => {
    await apiFetch(`/api/excavators/${excavatorId}/service-records`, { method: "POST", body: JSON.stringify(body) });
  });

  function updateRow(id: string, patch: Partial<Row>) {
    setRows((prev) => ({ ...prev, [id]: { ...(prev[id] ?? emptyRow()), ...patch } }));
  }

  const [search, setSearch] = useState("");

  const grouped = useMemo(() => {
    const q = search.trim().toLowerCase();
    const filtered = q ? catalog.filter((item) => item.name.toLowerCase().includes(q)) : catalog;
    const map = new Map<string, CatalogItem[]>();
    for (const item of filtered) {
      const list = map.get(item.category) ?? [];
      list.push(item);
      map.set(item.category, list);
    }
    return COMPONENT_CATEGORIES.map((category) => ({ category, items: map.get(category) ?? [] })).filter(
      (g) => g.items.length > 0,
    );
  }, [catalog, search]);

  const selectedCount = catalog.filter((c) => rows[c.id]?.checked).length;

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const items = catalog
      .filter((c) => rows[c.id]?.checked)
      .map((c) => {
        const row = rows[c.id]!;
        return {
          serviceItemId: c.id,
          action: row.action,
          cost: row.cost || 0,
          brand: row.brand || undefined,
          notes: row.notes || undefined,
        };
      });
    const ok = await run({
      serviceDate: fd.get("serviceDate"),
      hourMeterAtService: Number(fd.get("hourMeterAtService")),
      items,
    });
    if (ok) {
      await mutate(`/api/excavators/${excavatorId}/service-tab`);
      await mutate(`/api/excavators/${excavatorId}`);
      setOpen(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button variant="secondary" className="h-auto min-h-11 whitespace-normal" />}>
        <Wrench className="size-4" />
        General Maintenance / Part Replacement
      </DialogTrigger>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>General Maintenance / Part Replacement</DialogTitle>
        </DialogHeader>
        <div className="flex flex-col gap-4">
          <p className="text-sm text-muted-foreground">This records component work without restarting the basic service interval. A higher reading advances the machine meter.</p>
          <form id="add-service-form" onSubmit={onSubmit} className="contents">
          <div className="grid grid-cols-2 gap-4">
            <div className="flex flex-col gap-2">
              <Label htmlFor="serviceDate" className="text-sm">Service Date</Label>
              <Input id="serviceDate" name="serviceDate" type="date" defaultValue={today} required className="h-11" />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="hourMeterAtService" className="text-sm">Machine Hours</Label>
              <Input id="hourMeterAtService"
                name="hourMeterAtService"
                type="number"
                step="0.01"
                min="0"
                defaultValue={currentHourMeter}
                required
                className="h-11"
              />
            </div>
          </div>

          {flagged.length > 0 && (
            <div className="flex flex-col gap-2 rounded-lg border border-service/30 bg-service/5 p-3">
              <p className="flex items-center gap-1.5 text-sm font-semibold text-service">
                <AlertTriangle className="size-4" />
                Suggested from last service
              </p>
              {flagged.map((f) => (
                <p key={f.serviceItemId} className="text-sm text-muted-foreground">
                  <span className="font-medium text-foreground">{f.name}</span> was &ldquo;{f.action}&rdquo; last
                  time — pre-selected below.
                </p>
              ))}
            </div>
          )}

          {previousItems.length > 0 && (
            <details className="rounded-lg border p-3">
              <summary className="cursor-pointer text-sm font-semibold text-muted-foreground">
                Previous Service Summary ({previousItems.length} items)
              </summary>
              <div className="mt-2 flex flex-col gap-1.5">
                {previousItems.map((item) => (
                  <div key={item.serviceItemId} className="flex items-center justify-between text-sm">
                    <span>{item.name}</span>
                    <span
                      className={cn(
                        "font-medium",
                        NOT_ACTIONED.has(item.action) ? "text-service" : "text-muted-foreground",
                      )}
                    >
                      {item.action}
                    </span>
                  </div>
                ))}
              </div>
            </details>
          )}

          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search parts..."
              className="h-11 pl-9"
            />
          </div>

          {grouped.length === 0 && (
            <p className="py-4 text-center text-sm text-muted-foreground">No parts match &ldquo;{search}&rdquo;.</p>
          )}

          <div className="flex flex-col gap-4">
            {grouped.map((group) => (
              <div key={group.category} className="flex flex-col gap-2">
                <p className="text-sm font-semibold text-muted-foreground">{group.category}</p>
                <div className="flex flex-col gap-2">
                  {group.items.map((item) => {
                    const row = rows[item.id] ?? emptyRow();
                    return (
                      <div
                        key={item.id}
                        className={cn(
                          "rounded-lg border p-2.5",
                          row.checked && "border-primary bg-accent/40",
                          flaggedIds.has(item.id) && "border-service/40",
                        )}
                      >
                        <label className="flex items-center gap-2.5 text-sm">
                          <input
                            type="checkbox"
                            checked={row.checked}
                            onChange={(e) => updateRow(item.id, { checked: e.target.checked })}
                            className="size-4"
                          />
                          <span className="font-medium">{item.name}</span>
                        </label>
                        {row.checked && (
                          <div className="mt-2 grid grid-cols-2 gap-2 pl-6.5">
                            <NativeSelect
                              aria-label={`Action for ${item.name}`}
                              value={row.action}
                              onChange={(e) => updateRow(item.id, { action: e.target.value })}
                              className="h-10 text-sm"
                            >
                              {SERVICE_ACTIONS.map((a) => (
                                <option key={a} value={a}>
                                  {a}
                                </option>
                              ))}
                            </NativeSelect>
                            <Input
                              type="number"
                              min="0"
                              placeholder="Cost"
                              aria-label={`Cost for ${item.name}`}
                              value={row.cost}
                              onChange={(e) => updateRow(item.id, { cost: e.target.value })}
                              className="h-10 text-sm"
                            />
                            <Input
                              placeholder="Brand (optional)"
                              aria-label={`Brand for ${item.name}`}
                              value={row.brand}
                              onChange={(e) => updateRow(item.id, { brand: e.target.value })}
                              className="h-10 text-sm"
                            />
                            <Input
                              placeholder="Notes (optional)"
                              aria-label={`Notes for ${item.name}`}
                              value={row.notes}
                              onChange={(e) => updateRow(item.id, { notes: e.target.value })}
                              className="h-10 text-sm"
                            />
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
          </form>

          <AddComponentInline
            onAdded={(component) => {
              setCatalog((prev) => [...prev, component]);
              setRows((prev) => ({ ...prev, [component.id]: { ...emptyRow(), checked: true } }));
            }}
          />

          {error && <p role="alert" className="text-sm font-medium text-destructive">{error}</p>}

          <DialogFooter className="-mx-0 -mb-0 rounded-none border-0 bg-transparent p-0 sm:justify-stretch">
            <Button
              type="submit"
              form="add-service-form"
              size="lg"
              className="h-12 w-full text-base"
              disabled={pending || selectedCount === 0}
            >
              {pending ? "Saving..." : `Save Maintenance (${selectedCount} item${selectedCount === 1 ? "" : "s"})`}
            </Button>
          </DialogFooter>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function AddComponentInline({
  onAdded,
}: {
  onAdded: (component: { id: string; name: string; category: string }) => void;
}) {
  const [show, setShow] = useState(false);
  const { error, pending, run } = useApiForm(async (body: { name: string; category: string }) => {
    const { component } = await apiFetch<{ component: { id: string; name: string; category: string } }>(
      "/api/service-items",
      { method: "POST", body: JSON.stringify(body) },
    );
    onAdded(component);
    setShow(false);
  });

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    await run({ name: fd.get("name") as string, category: fd.get("category") as string });
  }

  if (!show) {
    return (
      <button
        type="button"
        onClick={() => setShow(true)}
        className="flex items-center gap-1.5 self-start text-sm font-semibold text-primary-text"
      >
        <Plus className="size-4" />
        Add New Component
      </button>
    );
  }

  return (
    <div className="flex flex-col gap-2 rounded-lg border border-dashed p-3">
      <form onSubmit={onSubmit} className="flex flex-col gap-2">
        <div className="grid grid-cols-2 gap-2">
          <Input name="name" placeholder="Component name" aria-label="Component name" className="h-10 text-sm" />
          <NativeSelect name="category" aria-label="Component category" defaultValue="Other" className="h-10 text-sm">
            {COMPONENT_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </NativeSelect>
        </div>
        <div className="flex gap-2">
          <Button type="submit" size="sm" variant="secondary" disabled={pending}>
            {pending ? "Adding..." : "Add"}
          </Button>
          <Button type="button" size="sm" variant="ghost" onClick={() => setShow(false)}>
            Cancel
          </Button>
        </div>
      </form>
      {error && <p role="alert" className="text-xs font-medium text-destructive">{error}</p>}
    </div>
  );
}
