"use client";

import { useState } from "react";
import { useSWRConfig } from "swr";
import { apiFetch } from "@/lib/api-client";
import { useApiForm } from "@/lib/use-api-form";
import { formatHours } from "@/lib/utils/hours";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";

export function BasicServiceDialog({ id, meter, interval }: { id: string; meter: number; interval: number }) {
  const [open, setOpen] = useState(false);
  const { mutate } = useSWRConfig();
  const { pending, error, run } = useApiForm(async (fd: FormData) => {
    await apiFetch("/api/excavators/" + id + "/service-records", {
      method: "POST",
      body: JSON.stringify({
        completeBasic: true, expectedMeter: meter,
        engineOilAndFilter: fd.has("engine"), fuelFilters: fd.has("fuel"),
        airFilter: fd.has("air"), wearParts: fd.has("wear"),
        cost: Number(fd.get("cost")), notes: fd.get("notes"),
      }),
    });
    await mutate(k => typeof k === "string" && /^\/api\/(excavators|dashboard|alerts)/.test(k));
    setOpen(false);
  });
  return <Dialog open={open} onOpenChange={setOpen}>
    <DialogTrigger render={<Button className="min-h-11" />}>Basic Interval Service</DialogTrigger>
    <DialogContent className="max-h-[90dvh] overflow-y-auto">
      <DialogHeader><DialogTitle>Basic Interval Service</DialogTitle></DialogHeader>
      <form key={meter} className="grid gap-4 text-sm" onSubmit={e => { e.preventDefault(); void run(new FormData(e.currentTarget)); }}>
        <p>Completing this service records {formatHours(meter)} as the reference. Next due at {formatHours(meter + interval)}.</p>
        <fieldset className="grid gap-3 rounded-xl border p-4">
          <legend>Confirm work performed</legend>
          {[
            ["engine", "Engine Oil & Oil Filter", true],
            ["fuel", "Fuel Filters", true],
            ["air", "Air Filter Element (as needed)", false],
            ["wear", "Wear Parts (only if worn)", false],
          ].map(([name, label, required]) => (
            <label className="flex items-center gap-3" key={String(name)}>
              <input type="checkbox" className="size-5 accent-primary" name={String(name)} required={Boolean(required)} />
              {label}{required && " (required)"}
            </label>
          ))}
        </fieldset>
        <label>Total cost (INR)<Input type="number" min="0" step="0.01" max="99999999" name="cost" defaultValue="0" required /></label>
        <label>Notes / wear parts replaced<Input name="notes" maxLength={1000} /></label>
        {error && <p role="alert" className="text-destructive">{error}</p>}
        <Button type="submit" disabled={pending} className="h-auto min-h-11 whitespace-normal">
          {pending ? "Saving..." : "Complete Basic Interval Service"}
        </Button>
      </form>
    </DialogContent>
  </Dialog>;
}
