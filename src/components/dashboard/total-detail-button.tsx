"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Line, Note, Section, Sub, Total, Warn } from "@/components/dashboard/profit-detail-button";
import { UnpricedWork } from "@/components/dashboard/unpriced-work";
import { formatCurrency } from "@/lib/utils/currency";
import { formatHours } from "@/lib/utils/hours";
import type { getDashboardSummary, PaymentCollectionCustomer } from "@/lib/services/dashboard";
import type { Plain } from "@/lib/plain";

type Detail = Plain<Awaited<ReturnType<typeof getDashboardSummary>>>["cards"]["totalAmountDetail"];
type RevenueDetail = Plain<Awaited<ReturnType<typeof getDashboardSummary>>>["cards"]["revenueDetail"];

/** The "Detail" link on a money card, and the popup it opens. */
function DetailDialog({ name, periodLabel, children }: { name: string; periodLabel: string; children: ReactNode }) {
  return (
    <Dialog>
      <DialogTrigger
        render={
          <button
            type="button"
            aria-label={`${name} detail`}
            className="shrink-0 text-xs font-semibold whitespace-nowrap text-primary-text underline-offset-2 hover:underline"
          />
        }
      >
        Detail
      </DialogTrigger>
      <DialogContent className="max-h-[88vh] gap-3 sm:max-w-lg">
        <DialogHeader className="pr-8">
          <DialogTitle>
            {name} — {periodLabel}
          </DialogTitle>
        </DialogHeader>
        {children}
      </DialogContent>
    </Dialog>
  );
}

function BilledLines({ detail: d }: { detail: Detail }) {
  return (
    <>
      <Line label={`Bills made (${d.billsCount})`} value={d.billed} />
      <Sub label="work and charges" value={d.billedBeforeGst} />
      <Sub label="GST" value={d.gst} />
      {d.rental !== 0 && <Line label="Monthly hire" value={d.rental} />}
    </>
  );
}

function UnbilledLines({ detail: d }: { detail: Detail }) {
  return (
    <>
      <Line label={`Work not billed yet (${formatHours(d.unbilledHours)})`} value={d.unbilled} />
      <UnpricedWork hours={d.unpricedHours} entries={d.unpricedWork} />
    </>
  );
}

/** What the Total Amount card is made of, line by line, so the owner can check the sum. */
export function TotalDetailButton({
  detail,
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
    <DetailDialog name="Total Amount" periodLabel={periodLabel}>
      <Section title="How the total is made">
        <BilledLines detail={detail} />
        <UnbilledLines detail={detail} />
        <Total label="Total Amount" value={total} tone="text-primary-text" />
      </Section>

      <Section title="Still to collect">
        <Line label="Total Amount" value={total} />
        <Line label="− Paid on these bills" value={-detail.paid} />
        <Total label="Pending Amount" value={pending} tone="text-destructive" />
      </Section>

      <Note>
        Site Analysis can show a different figure: it counts work by the day it was done, without GST, monthly hire or
        bill charges. Here, bills count by bill date.
      </Note>
    </DetailDialog>
  );
}

/** What the Revenue card is made of: hours x set rate, plus monthly hire, minus diesel. */
export function RevenueDetailButton({ name, detail: d, periodLabel }: { name: string; detail: RevenueDetail; periodLabel: string }) {
  return (
    <DetailDialog name={name} periodLabel={periodLabel}>
      <Section title="Work done (hours × set rate)">
        {d.machines.filter((m) => m.hours > 0).map((m) => (
          <Sub key={m.id} label={`${m.name}: ${formatHours(m.hours)}`} value={m.value} />
        ))}
        <Line label={`All machines (${formatHours(d.hours)})`} value={d.workValue} />
        <UnpricedWork hours={d.unpricedHours} entries={d.unpricedWork} />
      </Section>

      {(d.rental !== 0 || d.hireHours > 0) && (
        <Section title="Monthly Mode (rent for these dates)">
          {d.hires.map((h) => (
            <Sub key={h.id} label={h.name} value={h.rent} />
          ))}
          <Line label={d.hireHours > 0 ? `Monthly rent (${formatHours(d.hireHours)} worked)` : "Monthly rent"} value={d.rental} />
          <Total label="Total earned (work + monthly rent)" value={d.earned} tone="text-primary-text" />
        </Section>
      )}

      <Section title="Diesel">
        {d.machines.filter((m) => m.litres > 0 || m.diesel > 0).map((m) => (
          <Sub
            key={m.id}
            label={
              m.fromPurchases
                ? `${m.name}: diesel purchases recorded`
                : d.dieselPricePerLitre == null
                  ? `${m.name}: ${m.litres} L — no diesel price`
                  : `${m.name}: ${m.litres} L × ${formatCurrency(d.dieselPricePerLitre)}`
            }
            value={m.diesel}
          />
        ))}
        <Line label="− Diesel" value={-d.diesel} />
        {d.uncostedLitres > 0 && (
          <Warn>
            {d.uncostedLitres} L of diesel is not subtracted because no diesel price is set.{" "}
            <Link href="/settings" className="font-semibold underline">
              Set it in Settings
            </Link>.
          </Warn>
        )}
        <Total label={name} value={d.revenue} tone={d.revenue < 0 ? "text-destructive" : "text-working"} />
      </Section>

      <Note>Counts all approved work on the day it was done, billed or not. Bills, GST and payments do not change it.</Note>
    </DetailDialog>
  );
}

/** Collection Summary by customer: only the name, what was received and what remains. */
export function CollectionDetailButton({
  customers,
  received,
  remaining,
  unbilled,
  periodLabel,
}: {
  /** Every customer with a bill in these dates, fully paid ones too. */
  customers: PaymentCollectionCustomer[];
  received: number;
  remaining: number;
  /** Work and monthly rent without a bill yet, which no customer above shows. */
  unbilled: number;
  periodLabel: string;
}) {
  const rows = [...customers].sort((a, b) => b.pending - a.pending || a.name.localeCompare(b.name));
  return (
    <DetailDialog name="Collection Summary" periodLabel={periodLabel}>
      {rows.length === 0 ? (
        <p className="py-4 text-center text-sm text-muted-foreground">No bills in these dates.</p>
      ) : (
        <table className="w-full text-sm">
          <thead className="text-xs text-muted-foreground">
            <tr className="border-b">
              <th scope="col" className="py-2 text-left font-semibold">Name</th>
              <th scope="col" className="py-2 pl-3 text-right font-semibold">Received</th>
              <th scope="col" className="py-2 pl-3 text-right font-semibold">Remaining</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {rows.map((c) => (
              <tr key={c.id}>
                <td className="py-2 break-words">{c.name}</td>
                <td className="py-2 pl-3 text-right font-semibold whitespace-nowrap tabular-nums text-working">{formatCurrency(c.paid)}</td>
                <td className="py-2 pl-3 text-right font-semibold whitespace-nowrap tabular-nums text-destructive">{formatCurrency(c.pending)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="border-t font-bold">
              <td className="py-2">Total</td>
              <td className="py-2 pl-3 text-right whitespace-nowrap tabular-nums text-working">{formatCurrency(received)}</td>
              <td className="py-2 pl-3 text-right whitespace-nowrap tabular-nums text-destructive">{formatCurrency(remaining)}</td>
            </tr>
          </tfoot>
        </table>
      )}
      {unbilled > 0 && <Note>This list is from bills. Another {formatCurrency(unbilled)} of work and monthly rent is not billed yet.</Note>}
    </DetailDialog>
  );
}

const SHOWN_CUSTOMERS = 10;

/** What the Pending Amount card is made of, and which customers owe the billed part. */
export function PendingDetailButton({
  detail: d,
  pending,
  customers,
  periodLabel,
}: {
  detail: Detail;
  pending: number;
  /** Customers who still owe on bills in these dates. */
  customers: PaymentCollectionCustomer[];
  periodLabel: string;
}) {
  const owing = [...customers].sort((a, b) => b.pending - a.pending);
  const rest = owing.slice(SHOWN_CUSTOMERS);
  return (
    <DetailDialog name="Pending Amount" periodLabel={periodLabel}>
      <Section title="How the pending is made">
        <Line label="Not paid on bills" value={Math.round((d.billed - d.paid) * 100) / 100} />
        <Sub label={`bills made (${d.billsCount})`} value={d.billed} />
        <Sub label="− paid on these bills" value={-d.paid} />
        {d.rental !== 0 && <Line label="Monthly hire" value={d.rental} />}
        <UnbilledLines detail={d} />
        <Total label="Pending Amount" value={pending} tone="text-destructive" />
      </Section>

      {owing.length > 0 && (
        <Section title="Who has to pay (bills)">
          {owing.slice(0, SHOWN_CUSTOMERS).map((c) => (
            <Line key={c.id} label={c.name} value={c.pending} />
          ))}
          {rest.length > 0 && (
            <Note>
              and {rest.length} more, {formatCurrency(rest.reduce((n, c) => n + c.pending, 0))}
            </Note>
          )}
        </Section>
      )}

      <Link href="/site-analysis" className="text-sm font-semibold text-primary-text underline">
        See pending by site in Site Analysis
      </Link>
      <Note>Site Analysis can show a different figure: it leaves out GST, monthly hire and bill charges.</Note>
    </DetailDialog>
  );
}
