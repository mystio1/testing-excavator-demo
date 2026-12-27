"use client";

import { Card, CardContent } from "@/components/ui/card";
import { taxRows } from "@/lib/tax";
import { formatCurrency } from "@/lib/utils/currency";
import type { BillTotals, BillType } from "./types";

function Line({ label, value, negative }: { label: string; value: number; negative?: boolean }) {
  return (
    <div className="flex justify-between gap-3 text-muted-foreground">
      <dt>{label}</dt>
      <dd className="shrink-0 tabular-nums">
        {negative ? "-" : ""}
        {formatCurrency(value)}
      </dd>
    </div>
  );
}

/** The review card: how the total is made up, so the lines always add up to it. */
export function BillSummary({
  totals,
  isDirect,
  billType,
}: {
  totals: BillTotals;
  isDirect: boolean;
  billType: BillType;
}) {
  return (
    <Card>
      <CardContent>
        <h2 className="mb-2 text-base font-semibold">Review Amount</h2>
        <dl className="flex flex-col gap-1.5 text-sm">
          <Line label={isDirect ? "Tools (Hours × Rate)" : `Hours × Rate (${totals.hours} hrs)`} value={(Math.round(totals.subtotal * 100) - Math.round(totals.custom * 100)) / 100} />
          {totals.custom > 0 && <Line label="Other items" value={totals.custom} />}
          {totals.charges > 0 && (
            <Line label={isDirect ? "Transport" : "Transport, fuel & extra"} value={totals.charges} />
          )}
          {totals.discount > 0 && <Line label="Discount" value={totals.discount} negative />}
          {taxRows({ billType, taxLines: totals.taxLines }).map((t) => (
            <Line key={t.label} label={t.label} value={t.amount} />
          ))}
          {totals.dieselAdvance > 0 && <Line label="Diesel Advance" value={totals.dieselAdvance} negative />}
          {totals.deductions.map((d) => (
            <Line key={d.label} label={`${d.label} (deducted)`} value={d.amount} negative />
          ))}
          {totals.roundOff !== 0 && <Line label="Round off" value={Math.abs(totals.roundOff)} negative={totals.roundOff < 0} />}
          <div className="mt-2 flex justify-between gap-3 border-t pt-2 text-lg font-bold">
            <dt>Total</dt>
            <dd className="tabular-nums">{formatCurrency(totals.total)}</dd>
          </div>
        </dl>
      </CardContent>
    </Card>
  );
}
