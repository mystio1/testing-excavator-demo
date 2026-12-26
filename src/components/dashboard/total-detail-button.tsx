"use client";

import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Line, Note, Section, Sub, Total, Warn } from "@/components/dashboard/profit-detail-button";
import { formatHours } from "@/lib/utils/hours";
import type { getDashboardSummary } from "@/lib/services/dashboard";
import type { Plain } from "@/lib/plain";

type Detail = Plain<Awaited<ReturnType<typeof getDashboardSummary>>>["cards"]["totalAmountDetail"];

/** What the Total Amount card is made of, line by line, so the owner can check the sum. */
export function TotalDetailButton({
  detail: d,
  total,
  pending,
  periodLabel,
}: {
  detail: Detail;
  total: number;
  pending: number;
  periodLabel: string;
}) {
  return (
    <Dialog>
      <DialogTrigger
        render={
          <button
            type="button"
            aria-label="Total Amount detail"
            className="shrink-0 text-xs font-semibold whitespace-nowrap text-primary-text underline-offset-2 hover:underline"
          />
        }
      >
        Detail
      </DialogTrigger>
      <DialogContent className="max-h-[88vh] gap-3 sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Total Amount — {periodLabel}</DialogTitle>
        </DialogHeader>

        <Section title="How the total is made">
          <Line label={`Bills made (${d.billsCount})`} value={d.billed} />
          <Sub label="work and charges" value={d.billedBeforeGst} />
          <Sub label="GST" value={d.gst} />
          {d.rental !== 0 && <Line label="Monthly hire" value={d.rental} />}
          <Line label={`Work not billed yet (${formatHours(d.unbilledHours)})`} value={d.unbilled} />
          {d.unpricedHours > 0 && (
            <Warn>
              {formatHours(d.unpricedHours)} worked at sites with no rate set — counted as ₹0. Set the site rate in Site
              Analysis.
            </Warn>
          )}
          <Total label="Total Amount" value={total} tone="text-primary-text" />
        </Section>

        <Section title="Still to collect">
          <Line label="Total Amount" value={total} />
          <Line label="− Paid on these bills" value={-d.paid} />
          <Total label="Pending Amount" value={pending} tone="text-destructive" />
        </Section>

        <Note>
          Site Analysis can show a different figure: it counts work by the day it was done, without GST, monthly hire or
          bill charges. Here, bills count by bill date.
        </Note>
      </DialogContent>
    </Dialog>
  );
}
