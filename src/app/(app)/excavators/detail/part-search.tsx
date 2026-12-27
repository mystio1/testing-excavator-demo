"use client";

import { useState } from "react";
import { Search, X } from "lucide-react";
import { NativeSelect } from "@/components/native-select";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NO_FILTER, searchParts, type PartFilter, type PartService } from "@/lib/service-search";
import { formatCurrency } from "@/lib/utils/currency";
import { formatDate } from "@/lib/utils/dates";
import { formatHours } from "@/lib/utils/hours";
import { SERVICE_ACTIONS } from "@/lib/validation/serviceRecord";

/** Finds a part and shows exactly when it was last serviced on this machine. */
export function PartSearch({
  history,
  catalog,
  currentHourMeter,
}: {
  history: Parameters<typeof searchParts>[0];
  catalog: Parameters<typeof searchParts>[1];
  currentHourMeter: number;
}) {
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState(NO_FILTER);
  const set = (key: keyof PartFilter) => (e: { target: { value: string } }) => {
    const { value } = e.target;
    setFilter((f) => ({ ...f, [key]: value }));
  };
  const filtered = Object.values(filter).some(Boolean);

  if (!open) {
    return (
      <Button type="button" variant="outline" className="h-12 w-full text-base" onClick={() => setOpen(true)}>
        <Search className="size-4" />
        Search Part Service
      </Button>
    );
  }

  const results = searchParts(history, catalog, filter);
  const categories = [...new Set(catalog.map((c) => c.category))];

  return (
    <Card role="search" aria-label="Search part service">
      <CardContent className="flex flex-col gap-4">
        <div className="flex items-center justify-between gap-2">
          <p className="font-semibold">Search Part Service</p>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-11"
            aria-label="Close search"
            onClick={() => {
              setOpen(false);
              setFilter(NO_FILTER);
            }}
          >
            <X className="size-5" />
          </Button>
        </div>
        <Input
          type="search"
          aria-label="Part name or brand"
          placeholder="Part name or brand, e.g. Oil Filter"
          className="h-12 text-base"
          value={filter.text}
          onChange={set("text")}
          autoFocus
        />
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <div className="flex min-w-0 flex-col gap-2">
            <Label htmlFor="partCategory">Part Type</Label>
            <NativeSelect id="partCategory" value={filter.category} onChange={set("category")}>
              <option value="">All types</option>
              {categories.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </NativeSelect>
          </div>
          <div className="flex min-w-0 flex-col gap-2">
            <Label htmlFor="partAction">Work Done</Label>
            <NativeSelect id="partAction" value={filter.action} onChange={set("action")}>
              <option value="">Any work</option>
              {SERVICE_ACTIONS.map((a) => (
                <option key={a}>{a}</option>
              ))}
            </NativeSelect>
          </div>
          <div className="flex min-w-0 flex-col gap-2">
            <Label htmlFor="partFrom">From Date</Label>
            <Input id="partFrom" type="date" className="h-12 px-2" max={filter.to || undefined} value={filter.from} onChange={set("from")} />
          </div>
          <div className="flex min-w-0 flex-col gap-2">
            <Label htmlFor="partTo">To Date</Label>
            <Input id="partTo" type="date" className="h-12 px-2" min={filter.from || undefined} value={filter.to} onChange={set("to")} />
          </div>
        </div>
        <div className="flex min-h-11 items-center justify-between gap-2 border-t pt-2">
          <p role="status" className="text-sm text-muted-foreground">
            {results.length === 0
              ? filtered
                ? "No part matches this search."
                : "No parts serviced yet."
              : `${results.length} ${results.length === 1 ? "part" : "parts"}, latest service first`}
          </p>
          {filtered && (
            <Button type="button" variant="ghost" className="h-11" onClick={() => setFilter(NO_FILTER)}>
              Clear
            </Button>
          )}
        </div>
        {results.length > 0 && (
          <ul className="flex flex-col divide-y">
            {results.map((part) => (
              <li key={part.id} className="flex flex-col gap-1 py-3 text-sm first:pt-0 last:pb-0">
                <div className="flex items-baseline justify-between gap-3">
                  <p className="min-w-0 font-semibold">{part.name}</p>
                  <p className="shrink-0 text-muted-foreground">{part.category}</p>
                </div>
                {part.last ? (
                  <>
                    <Service service={part.last} />
                    {currentHourMeter > part.last.meter && (
                      <p className="text-muted-foreground">
                        {formatHours(Math.round((currentHourMeter - part.last.meter) * 100) / 100)} run since then
                      </p>
                    )}
                  </>
                ) : (
                  <p className="text-muted-foreground">Never serviced</p>
                )}
                {part.earlier.length > 0 && (
                  <details>
                    <summary className="cursor-pointer py-2 font-medium text-primary-text">Earlier ({part.earlier.length})</summary>
                    <div className="flex flex-col gap-3 border-l-2 pl-3">
                      {part.earlier.map((s) => (
                        <div key={s.id}>
                          <Service service={s} />
                        </div>
                      ))}
                    </div>
                  </details>
                )}
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

function Service({ service: s }: { service: PartService }) {
  const extra = [s.brand, s.notes].filter(Boolean).join(" · ");
  return (
    <>
      <p className="flex items-baseline justify-between gap-3">
        <span className="min-w-0">
          <span className="font-medium">{s.action}</span> on {formatDate(s.date)} at{" "}
          <span className="whitespace-nowrap">{formatHours(s.meter)}</span>
        </span>
        {s.cost > 0 && <span className="shrink-0 font-semibold tabular-nums">{formatCurrency(s.cost)}</span>}
      </p>
      {extra && <p className="break-words text-muted-foreground">{extra}</p>}
    </>
  );
}
