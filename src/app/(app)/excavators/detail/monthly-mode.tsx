"use client";

import { useState } from "react";
import { useSWRConfig } from "swr";
import { CalendarDays } from "lucide-react";
import { apiFetch } from "@/lib/api-client";
import { businessDay } from "@/lib/monthly";
import { formatCurrency } from "@/lib/utils/currency";
import { formatHours } from "@/lib/utils/hours";
import { useApiForm } from "@/lib/use-api-form";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";

// apiFetch turns ISO timestamps back into Date objects, so `start` is a Date here, never a string.
export type ActiveHire = {
  id: string; start: Date; rate: number; party?: string; location?: string; contact?: string;
  startMeter?: number | null; hourLimit?: number | null; extraRate?: number | null;
};

const num = (v: FormDataEntryValue | null) => v ? Number(v) : null;

export function MonthlyMode({ id, hire }: { id: string; hire: ActiveHire | null }) {
  const [open, setOpen] = useState(false);
  // null = untouched: follow what is saved on the hire.
  const [limitChoice, setLimited] = useState<boolean | null>(null);
  const limited = limitChoice ?? !!hire?.hourLimit;
  const { mutate } = useSWRConfig();
  const { run, pending, error } = useApiForm(async (form: FormData) => {
    const terms = { hourLimit: num(form.get("hourLimit")), extraRate: num(form.get("extraRate")) };
    const body = !hire ? { ...Object.fromEntries(form), ...terms, mode: "start", rate: Number(form.get("rate")) }
      : form.has("date") ? { mode: "end", hireId: hire.id, date: form.get("date") }
      : { mode: "update", hireId: hire.id, rate: Number(form.get("rate")), ...terms };
    await apiFetch("/api/excavators/" + id + "?monthly=1", { method: "PATCH", body: JSON.stringify(body) });
    await mutate(key => typeof key === "string" && /^\/api\/(excavators|dashboard|sites)/.test(key));
    setLimited(null);
    setOpen(false);
  });
  const today = businessDay();
  const startDay = hire?.start.toISOString().slice(0, 10);
  const save = (e: React.FormEvent<HTMLFormElement>) => { e.preventDefault(); void run(new FormData(e.currentTarget)); };
  const limitFields = <>
    <label className="flex items-center gap-2 font-medium">
      <input type="checkbox" className="size-5 accent-primary" checked={limited} onChange={e => setLimited(e.target.checked)} />
      There is a limit on hours per month
    </label>
    {limited && <div className="grid grid-cols-2 gap-3">
      <label>Hours per month<Input name="hourLimit" type="number" inputMode="decimal" required min="0.01" max="744" step="0.01"
        placeholder="e.g. 200" defaultValue={hire?.hourLimit ?? ""} /></label>
      <label>Extra rate / hour (optional)<Input name="extraRate" type="number" inputMode="decimal" min="0.01" step="0.01"
        defaultValue={hire?.extraRate ?? ""} /></label>
    </div>}
    <p className="text-muted-foreground">The hour meter reading is asked only when a month is complete or you end Monthly Mode. You or the operator can enter it.
      {limited && " If the hours are over the limit, you are asked whether to charge extra."}</p>
  </>;
  return <Dialog open={open} onOpenChange={o => { setOpen(o); if (!o) setLimited(null); }}>
    <DialogTrigger render={<Button className="h-11" variant={hire ? "default" : "secondary"} />}>
      <CalendarDays className="size-4" /> {hire ? "Monthly Mode active" : "Monthly Mode"}
    </DialogTrigger>
    <DialogContent className="max-h-[90dvh] overflow-y-auto">
      <DialogHeader><DialogTitle>Monthly Mode</DialogTitle></DialogHeader>
      {hire && <form className="grid gap-4 border-b pb-4 text-sm" onSubmit={save}>
        <div className="rounded-xl bg-muted p-3 break-words">
          <strong>{formatCurrency(hire.rate)} / month from {startDay}</strong>
          <p>{[hire.party, hire.location, hire.contact].filter(Boolean).join(" / ")}</p>
          {hire.startMeter != null && <p className="text-muted-foreground">Hour meter at the start: {formatHours(hire.startMeter)}</p>}
        </div>
        <label>Monthly rate (INR)<Input name="rate" type="number" inputMode="decimal" required min="0.01" step="0.01" max="1000000000"
          defaultValue={hire.rate} />
          <span className="mt-1 block text-muted-foreground">A new rate counts from {startDay}, so revenue already shown changes too.
            For a new price from a later day only, end Monthly Mode and start it again.</span></label>
        {limitFields}
        {error && <p role="alert" className="text-destructive">{error}</p>}
        <Button type="submit" variant="secondary" disabled={pending}>{pending ? "Saving..." : "Save changes"}</Button>
      </form>}
      <form className="grid gap-4 text-sm" onSubmit={save}>
        {!hire && <>
          <label>Monthly rate (INR)<Input name="rate" type="number" required min="0.01" step="0.01" max="1000000000" /></label>
          <label>Owner / Party name (optional)<Input name="party" maxLength={200} /></label>
          <label>Site location (optional)<Input name="location" maxLength={200} /></label>
          <label>Contact info (optional)<Input name="contact" maxLength={200} /></label>
          {limitFields}
        </>}
        <label>{hire ? "Last paid day" : "Start date"}<Input name="date" type="date" defaultValue={today}
          required min={startDay ?? "1900-01-01"} max={today} /></label>
        <p className="text-muted-foreground">Revenue accrues every calendar day, including both dates. The monthly rate is divided by the days in that month. Separate invoices still count as additional revenue.</p>
        {hire && <p className="text-muted-foreground">After you end it, enter the final hour meter reading on this machine&apos;s page.</p>}
        {!hire && error && <p role="alert" className="text-destructive">{error}</p>}
        <Button type="submit" disabled={pending}>{pending ? "Saving..." : hire ? "End Monthly Mode" : "Start Monthly Mode"}</Button>
      </form>
    </DialogContent>
  </Dialog>;
}
