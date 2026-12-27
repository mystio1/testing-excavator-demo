"use client";

import { useState } from "react";
import { useSWRConfig } from "swr";
import { CalendarDays, Pencil } from "lucide-react";
import { apiFetch } from "@/lib/api-client";
import { businessDay } from "@/lib/monthly";
import type { Plain } from "@/lib/plain";
import type { getHireHistory } from "@/lib/services/monthly";
import { useApiForm } from "@/lib/use-api-form";
import { formatCurrency } from "@/lib/utils/currency";
import { formatHours } from "@/lib/utils/hours";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";

export type HirePeriod = Plain<Awaited<ReturnType<typeof getHireHistory>>>[number];

const isoDay = (d: Date) => d.toISOString().slice(0, 10);
const showDay = (d: Date) => d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

/** Every period this machine was on Monthly Mode, newest first, the running one too. */
export function MonthlyHistory({ excavatorId, periods }: { excavatorId: string; periods: HirePeriod[] }) {
  if (periods.length === 0) return null;
  return (
    <Card>
      <CardContent className="flex flex-col gap-2">
        <h2 className="flex items-center gap-2 font-bold">
          <CalendarDays aria-hidden className="size-5 text-primary-text" />
          Monthly Mode
        </h2>
        <ul className="flex flex-col divide-y">
          {periods.map((p) => (
            <li key={p.id} className="flex items-start justify-between gap-3 py-3 text-sm last:pb-0">
              <div className="min-w-0">
                <p className="flex flex-wrap items-center gap-x-2 gap-y-1 font-semibold">
                  {showDay(p.start)} – {p.end ? showDay(p.end) : <Badge className="bg-working text-working-foreground">Ongoing</Badge>}
                </p>
                <p>{formatCurrency(p.rate)} / month{p.hourLimit ? `, up to ${formatHours(p.hourLimit)}` : ""}</p>
                {(p.party || p.location) && (
                  <p className="break-words text-muted-foreground">{[p.party, p.location].filter(Boolean).join(" / ")}</p>
                )}
                <p className="text-muted-foreground">
                  Rent {p.end ? "earned" : "so far"}: <strong className="text-foreground">{formatCurrency(p.earned)}</strong>
                </p>
              </div>
              <EditPeriod excavatorId={excavatorId} period={p} />
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}

function EditPeriod({ excavatorId, period: p }: { excavatorId: string; period: HirePeriod }) {
  const [open, setOpen] = useState(false);
  const { mutate } = useSWRConfig();
  const { run, pending, error } = useApiForm(async (form: FormData) => {
    await apiFetch(`/api/excavators/${excavatorId}?monthly=1`, {
      method: "PATCH",
      body: JSON.stringify({
        mode: "edit",
        hireId: p.id,
        start: form.get("start"),
        ...(p.end ? { end: form.get("end") } : {}),
        rate: Number(form.get("rate")),
      }),
    });
    await mutate((key) => typeof key === "string" && /^\/api\/(excavators|dashboard|sites|layout)/.test(key));
    setOpen(false);
  });
  const today = businessDay();
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger
        render={<Button variant="outline" className="h-11 shrink-0" aria-label={`Edit Monthly Mode from ${showDay(p.start)}`} />}
      >
        <Pencil aria-hidden className="size-4" /> Edit
      </DialogTrigger>
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <DialogHeader><DialogTitle>Edit Monthly Mode</DialogTitle></DialogHeader>
        <form className="grid gap-4 text-sm" onSubmit={(e) => { e.preventDefault(); void run(new FormData(e.currentTarget)); }}>
          <label>Start date<Input name="start" type="date" required min="1900-01-01" max={today} defaultValue={isoDay(p.start)} /></label>
          {p.end ? (
            <label>End date<Input name="end" type="date" required min="1900-01-01" max={today} defaultValue={isoDay(p.end)} /></label>
          ) : (
            <p className="text-muted-foreground">End date: ongoing. To end it, use the Monthly Mode button at the top of this page.</p>
          )}
          <label>Monthly rate (INR)<Input name="rate" type="number" inputMode="decimal" required min="0.01" step="0.01" max="1000000000" defaultValue={p.rate} /></label>
          <p className="text-muted-foreground">The rent and revenue of this whole period are worked out again.</p>
          {error && <p role="alert" className="text-destructive">{error}</p>}
          <Button type="submit" disabled={pending}>{pending ? "Saving..." : "Save"}</Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
