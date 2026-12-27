"use client";

import { useState } from "react";
import { useSWRConfig } from "swr";
import { CalendarCheck } from "lucide-react";
import { apiFetch } from "@/lib/api-client";
import { useApiForm } from "@/lib/use-api-form";
import type { Plain } from "@/lib/plain";
import type { getMonthlyReadings } from "@/lib/services/monthly";
import { formatCurrency } from "@/lib/utils/currency";
import { formatHours } from "@/lib/utils/hours";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";

export type MonthlyReadingsData = Plain<Awaited<ReturnType<typeof getMonthlyReadings>>>;
type Reading = MonthlyReadingsData["readings"][number];

const showDay = (d: string) =>
  new Date(d).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

/** Month-end hour meter of a machine in Monthly Mode: the reading that is due, the "charge extra?"
 * question for a month over its limit, and the readings already saved. */
export function MonthlyReadings({ id, data }: { id: string; data: MonthlyReadingsData }) {
  const { mutate } = useSWRConfig();
  const { due, readings } = data;
  const { run, pending, error } = useApiForm(async ({ method, body }: { method: string; body: object }) => {
    await apiFetch(`/api/excavators/${id}/monthly-readings`, { method, body: JSON.stringify(body) });
    await mutate((key) => typeof key === "string" && /^\/api\/(excavators|dashboard|sites|layout)/.test(key));
  });
  if (!due && readings.length === 0) return null;

  return (
    <Card>
      <CardContent className="flex flex-col gap-4 text-sm">
        <h2 className="flex items-center gap-2 text-base font-bold">
          <CalendarCheck className="size-5 text-primary-text" />
          Month-end Hour Meter
        </h2>

        {due && (
          <form
            // A new month is a new form, so its boxes start from that month's readings.
            key={due.periodStart}
            className="grid gap-3 rounded-xl border border-primary/40 bg-primary/8 p-3"
            onSubmit={(e) => {
              e.preventDefault();
              const form = new FormData(e.currentTarget);
              void run({
                method: "POST",
                body: {
                  hireId: due.hireId,
                  periodStart: due.periodStart,
                  startMeter: Number(form.get("startMeter")),
                  endMeter: Number(form.get("endMeter")),
                },
              });
            }}
          >
            <p className="font-semibold">
              Enter the reading for {showDay(due.periodStart)} – {showDay(due.periodEnd)}
            </p>
            <div className="grid grid-cols-2 gap-3">
              <label>
                Previous reading
                <Input name="startMeter" type="number" inputMode="decimal" min="0" step="0.01" required defaultValue={due.previousMeter} />
              </label>
              <label>
                Hour meter reading now
                <Input name="endMeter" type="number" inputMode="decimal" min="0" step="0.01" required placeholder="Enter reading" />
              </label>
            </div>
            <p className="text-muted-foreground">The operator is asked too. Whoever enters it first, it is saved for both.</p>
            <Button type="submit" disabled={pending}>{pending ? "Saving..." : "Save Reading"}</Button>
          </form>
        )}

        {error && <p role="alert" className="font-medium text-destructive">{error}</p>}

        {readings.length > 0 && (
          <ul className="flex flex-col divide-y">
            {readings.map((r) => (
              <li key={r.id} className="flex flex-col gap-2 py-3 first:pt-0 last:pb-0">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="font-semibold">{showDay(r.periodStart)} – {showDay(r.periodEnd)}</p>
                    <p className="text-muted-foreground">
                      {r.startMeter === null ? "" : `${formatHours(r.startMeter)} → `}{formatHours(r.endMeter)}
                    </p>
                    <p className="text-xs text-muted-foreground">Entered by {r.enteredBy}</p>
                  </div>
                  <div className="text-right">
                    <p className="font-bold">{r.hours === null ? "—" : formatHours(r.hours)}</p>
                    {r.hourLimit !== null && <p className="text-xs text-muted-foreground">Limit {formatHours(r.hourLimit)}</p>}
                    {r.canRemove && (
                      <button
                        type="button"
                        disabled={pending}
                        className="mt-1 min-h-8 text-xs font-semibold text-destructive"
                        onClick={() => {
                          if (window.confirm("Remove this reading and enter it again?")) void run({ method: "DELETE", body: { readingId: r.id } });
                        }}
                      >
                        Remove
                      </button>
                    )}
                  </div>
                </div>
                {r.extraHours > 0 && (
                  <ExtraHours reading={r} pending={pending} decide={(body) => run({ method: "PATCH", body: { readingId: r.id, ...body } })} />
                )}
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

function ExtraHours({ reading: r, pending, decide }: {
  reading: Reading;
  pending: boolean;
  decide: (body: { charge: true; amount: number } | { charge: false }) => Promise<boolean>;
}) {
  const [changing, setChanging] = useState(false);
  if (r.extraDecision !== "PENDING" && !changing) {
    return (
      <div className="flex items-center justify-between gap-3 rounded-xl bg-muted px-3 py-2">
        <p>
          {formatHours(r.extraHours)} over the limit:{" "}
          <strong>{r.extraDecision === "CHARGED" ? `${formatCurrency(r.extraAmount ?? 0)} extra charged` : "not charged"}</strong>
        </p>
        <button type="button" className="min-h-8 font-semibold text-primary-text" onClick={() => setChanging(true)}>Change</button>
      </div>
    );
  }
  return (
    <form
      className="grid gap-3 rounded-xl border border-idle-foreground/30 bg-idle/40 p-3"
      onSubmit={async (e) => {
        e.preventDefault();
        if (await decide({ charge: true, amount: Number(new FormData(e.currentTarget).get("amount")) })) setChanging(false);
      }}
    >
      <p className="font-semibold">{formatHours(r.extraHours)} over the monthly limit. Charge extra?</p>
      <label>
        Extra amount (INR)
        <Input name="amount" type="number" inputMode="decimal" min="0.01" step="0.01" required defaultValue={r.extraAmount ?? r.suggestedAmount ?? ""} />
      </label>
      <p className="text-muted-foreground">
        A charged amount is added to this machine&apos;s revenue. If you also put it on a bill, it is counted twice.
      </p>
      <div className="grid grid-cols-2 gap-3">
        <Button type="submit" disabled={pending}>Yes, charge extra</Button>
        <Button
          type="button"
          variant="outline"
          disabled={pending}
          onClick={async () => {
            if (await decide({ charge: false })) setChanging(false);
          }}
        >
          No, let it be
        </Button>
      </div>
    </form>
  );
}
