"use client";

import { useState } from "react";
import { useSWRConfig } from "swr";
import { CalendarDays } from "lucide-react";
import { apiFetch } from "@/lib/api-client";
import { businessDay } from "@/lib/monthly";
import { formatCurrency } from "@/lib/utils/currency";
import { useApiForm } from "@/lib/use-api-form";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";

export type ActiveHire = {
  id: string; start: string; rate: number; party?: string; location?: string; contact?: string;
};

export function MonthlyMode({ id, hire }: { id: string; hire: ActiveHire | null }) {
  const [open, setOpen] = useState(false);
  const { mutate } = useSWRConfig();
  const { run, pending, error } = useApiForm(async (form: FormData) => {
    const body = hire ? { mode: "end", hireId: hire.id, date: form.get("date") }
      : { ...Object.fromEntries(form), mode: "start", rate: Number(form.get("rate")) };
    await apiFetch("/api/excavators/" + id + "?monthly=1", { method: "PATCH", body: JSON.stringify(body) });
    await mutate(key => typeof key === "string" && /^\/api\/(excavators|dashboard|sites)/.test(key));
    setOpen(false);
  });
  const today = businessDay();
  return <Dialog open={open} onOpenChange={setOpen}>
    <DialogTrigger render={<Button className="h-11" variant={hire ? "default" : "secondary"} />}>
      <CalendarDays className="size-4" /> {hire ? "Monthly Mode active" : "Monthly Mode"}
    </DialogTrigger>
    <DialogContent className="max-h-[90dvh] overflow-y-auto">
      <DialogHeader><DialogTitle>Monthly Mode</DialogTitle></DialogHeader>
      <form className="grid gap-4 text-sm" onSubmit={e => { e.preventDefault(); void run(new FormData(e.currentTarget)); }}>
        {hire ? <div className="rounded-xl bg-muted p-3 break-words">
          <strong>{formatCurrency(hire.rate)} / month from {hire.start.slice(0, 10)}</strong>
          <p>{[hire.party, hire.location, hire.contact].filter(Boolean).join(" / ")}</p>
        </div> : <>
          <label>Monthly rate (INR)<Input name="rate" type="number" required min="0.01" step="0.01" max="1000000000" /></label>
          <label>Owner / Party name (optional)<Input name="party" maxLength={200} /></label>
          <label>Site location (optional)<Input name="location" maxLength={200} /></label>
          <label>Contact info (optional)<Input name="contact" maxLength={200} /></label>
        </>}
        <label>{hire ? "Last paid day" : "Start date"}<Input name="date" type="date" defaultValue={today}
          required min={hire?.start.slice(0, 10) ?? "1900-01-01"} max={today} /></label>
        <p className="text-muted-foreground">Revenue accrues every calendar day, including both dates. The monthly rate is divided by the days in that month. Separate invoices still count as additional revenue.</p>
        {error && <p role="alert" className="text-destructive">{error}</p>}
        <Button type="submit" disabled={pending}>{pending ? "Saving..." : hire ? "End Monthly Mode" : "Start Monthly Mode"}</Button>
      </form>
    </DialogContent>
  </Dialog>;
}
