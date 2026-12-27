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
  startMeter?: number | null; hourLimit?: number | null; extraRate?: number | null; readingsOffSince?: Date | null;
};
/** The hire that was closed last, while none is running: it can be resumed. */
export type ClosedHire = ActiveHire & { end: Date };

const num = (v: FormDataEntryValue | null) => v ? Number(v) : null;
const isoDay = (d: Date) => d.toISOString().slice(0, 10);
const showDay = (d: Date) => d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

export function MonthlyMode({ id, hire, closed }: { id: string; hire: ActiveHire | null; closed?: ClosedHire | null }) {
  const [open, setOpen] = useState(false);
  // null = untouched: follow what is saved on the hire.
  const [limitChoice, setLimited] = useState<boolean | null>(null);
  const limited = limitChoice ?? !!hire?.hourLimit;
  // The step behind a button: closing an active hire, or starting a new one instead of resuming.
  const [second, setSecond] = useState(false);
  const { mutate } = useSWRConfig();
  const reset = () => { setLimited(null); setSecond(false); };
  const { run, pending, error } = useApiForm(async (body: object) => {
    await apiFetch("/api/excavators/" + id + "?monthly=1", { method: "PATCH", body: JSON.stringify(body) });
    await mutate(key => typeof key === "string" && /^\/api\/(excavators|dashboard|sites|layout)/.test(key));
    reset();
    setOpen(false);
  });
  const today = businessDay();
  const submit = (body: (form: FormData) => object) => (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    void run(body(new FormData(e.currentTarget)));
  };
  const terms = (form: FormData) => ({
    rate: Number(form.get("rate")), hourLimit: num(form.get("hourLimit")), extraRate: num(form.get("extraRate")),
    askReading: form.has("askReading"),
  });
  const problem = error && <p role="alert" className="text-destructive">{error}</p>;
  const party = (h: ActiveHire) => [h.party, h.location, h.contact].filter(Boolean).join(" / ");
  const termFields = <>
    <label className="flex items-center gap-2 font-medium">
      <input type="checkbox" className="size-5 shrink-0 accent-primary" checked={limited} onChange={e => setLimited(e.target.checked)} />
      There is a limit on hours per month
    </label>
    {limited && <div className="grid grid-cols-2 gap-3">
      <label>Hours per month<Input name="hourLimit" type="number" inputMode="decimal" required min="0.01" max="744" step="0.01"
        placeholder="e.g. 200" defaultValue={hire?.hourLimit ?? ""} /></label>
      <label>Extra rate / hour (optional)<Input name="extraRate" type="number" inputMode="decimal" min="0.01" step="0.01"
        defaultValue={hire?.extraRate ?? ""} /></label>
    </div>}
    <label className="flex items-center gap-2 font-medium">
      <input type="checkbox" name="askReading" className="size-5 shrink-0 accent-primary" defaultChecked={!hire?.readingsOffSince} />
      Ask for the hour meter reading every month
    </label>
    <p className="text-muted-foreground">On: you or the operator are asked when each month from the start date is complete, and when you close Monthly Mode.
      Off: no reading is asked{limited && ", so hours over the limit are not checked"}.</p>
  </>;

  return <Dialog open={open} onOpenChange={o => { setOpen(o); if (!o) reset(); }}>
    <DialogTrigger render={<Button className="h-11" variant={hire ? "default" : "secondary"} />}>
      <CalendarDays className="size-4" /> {hire ? "Monthly Mode active" : "Monthly Mode"}
    </DialogTrigger>
    <DialogContent className="max-h-[90dvh] overflow-y-auto">
      <DialogHeader><DialogTitle>Monthly Mode</DialogTitle></DialogHeader>

      {hire && !second && <form className="grid gap-4 text-sm" onSubmit={submit(f => ({ mode: "update", hireId: hire.id, ...terms(f) }))}>
        <div className="rounded-xl bg-muted p-3 break-words">
          <strong>{formatCurrency(hire.rate)} / month from {showDay(hire.start)}</strong>
          <p>{party(hire)}</p>
          {hire.startMeter != null && <p className="text-muted-foreground">Hour meter at the start: {formatHours(hire.startMeter)}</p>}
          <p className="text-muted-foreground">Stays on until you close it.</p>
        </div>
        <label>Monthly rate (INR)<Input name="rate" type="number" inputMode="decimal" required min="0.01" step="0.01" max="1000000000"
          defaultValue={hire.rate} />
          <span className="mt-1 block text-muted-foreground">A new rate counts from {showDay(hire.start)}, so revenue already shown changes too.
            For a new price from a later day only, close Monthly Mode and start a new one.</span></label>
        {termFields}
        {problem}
        <Button type="submit" disabled={pending}>{pending ? "Saving..." : "Save changes"}</Button>
        <Button type="button" variant="outline" className="text-destructive" disabled={pending} onClick={() => setSecond(true)}>Close Monthly Mode</Button>
      </form>}

      {hire && second && <form className="grid gap-4 text-sm" onSubmit={submit(f => ({ mode: "end", hireId: hire.id, date: f.get("date") }))}>
        <p className="font-semibold">Close Monthly Mode for this machine?</p>
        <label>Closing date<Input name="date" type="date" defaultValue={today} required min={isoDay(hire.start)} max={today} /></label>
        <p className="text-muted-foreground">Rent is counted up to and including this day.
          {!hire.readingsOffSince && " After closing, enter the final hour meter reading on this machine's page."} You can resume it later.</p>
        {problem}
        <div className="grid grid-cols-2 gap-3">
          <Button type="button" variant="outline" disabled={pending} onClick={() => setSecond(false)}>Keep it on</Button>
          <Button type="submit" variant="destructive" disabled={pending}>{pending ? "Closing..." : "Yes, close"}</Button>
        </div>
      </form>}

      {!hire && closed && !second && <form className="grid gap-4 text-sm" onSubmit={submit(f => ({ mode: "resume", hireId: closed.id, date: f.get("date") }))}>
        <div className="rounded-xl bg-muted p-3 break-words">
          <strong>{formatCurrency(closed.rate)} / month, closed on {showDay(closed.end)}</strong>
          <p>{party(closed)}</p>
        </div>
        <label>Resume from<Input name="date" type="date" defaultValue={isoDay(closed.end)} required min={isoDay(closed.end)} max={today} /></label>
        <p className="text-muted-foreground">Keep this date to continue as if it was never closed: rent counts for every day since, and a final reading
          entered in the middle of a month is removed and asked again when that month is complete. Choose a later date to leave out the days in between.</p>
        {problem}
        <Button type="submit" disabled={pending}>{pending ? "Saving..." : "Resume Monthly Mode"}</Button>
        <Button type="button" variant="outline" disabled={pending} onClick={() => setSecond(true)}>Start a new one instead</Button>
      </form>}

      {!hire && (!closed || second) && <form className="grid gap-4 text-sm" onSubmit={submit(f => ({ ...Object.fromEntries(f), ...terms(f), mode: "start" }))}>
        <label>Monthly rate (INR)<Input name="rate" type="number" inputMode="decimal" required min="0.01" step="0.01" max="1000000000" /></label>
        <label>Owner / Party name (optional)<Input name="party" maxLength={200} /></label>
        <label>Site location (optional)<Input name="location" maxLength={200} /></label>
        <label>Contact info (optional)<Input name="contact" maxLength={200} /></label>
        {termFields}
        <label>Start date<Input name="date" type="date" defaultValue={today} required min="1900-01-01" max={today} /></label>
        <p className="text-muted-foreground">Revenue accrues every calendar day until you close Monthly Mode. The monthly rate is divided by the days in that month. Separate invoices still count as additional revenue.</p>
        {problem}
        <Button type="submit" disabled={pending}>{pending ? "Saving..." : "Start Monthly Mode"}</Button>
      </form>}
    </DialogContent>
  </Dialog>;
}
