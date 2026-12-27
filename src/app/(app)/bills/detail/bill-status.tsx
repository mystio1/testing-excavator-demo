"use client";

import { mutate } from "swr";
import { apiFetch } from "@/lib/api-client";
import { useApiForm } from "@/lib/use-api-form";
import { cn } from "@/lib/utils";
import { formatDate, todayLocal } from "@/lib/utils/dates";
import { useIdempotencyKey } from "@/components/bill/use-idempotency-key";
import { FormAlert } from "@/components/bill/editor/form-parts";
import { Button } from "@/components/ui/button";

type Bill = {
  id: string;
  version: number;
  lifecycle: string;
  dueDate: Date | null;
  cancelledAt: Date | null;
  cancelReason: string | null;
};

const refresh = () =>
  mutate((k) => typeof k === "string" && ["/api/bills", "/api/dashboard", "/api/customers", "/api/quotations"].some((p) => k.startsWith(p)));

/** Where the bill stands: a draft to issue, an unpaid bill with its due date, or a cancelled one. */
export function BillStatus({ bill, pending }: { bill: Bill; pending: number }) {
  const idem = useIdempotencyKey();
  const issue = useApiForm(async () => {
    await idem.submit((idempotencyKey) =>
      apiFetch(`/api/bills/${bill.id}/issue`, { method: "POST", body: JSON.stringify({ expectedVersion: bill.version }), idempotencyKey }),
    );
    await refresh();
  });

  if (bill.lifecycle === "DRAFT") {
    return (
      <div className="print-hidden flex flex-col gap-3 rounded-lg border border-amber-500 bg-amber-50 p-3 text-amber-950">
        <p className="text-sm">
          <b>Draft.</b> Check the bill, then issue it. It gets its bill number and counts in your totals only after that.
        </p>
        {issue.error && <FormAlert>{issue.error}</FormAlert>}
        <Button type="button" size="lg" className="h-12 text-base" disabled={issue.pending} onClick={() => void issue.run(undefined)}>
          {issue.pending ? "Issuing..." : "Issue bill"}
        </Button>
      </div>
    );
  }
  if (bill.lifecycle === "CANCELLED") {
    return (
      <p className="print-hidden rounded-lg border border-red-600 bg-red-50 p-3 text-sm text-red-950">
        <b>Cancelled{bill.cancelledAt ? ` on ${formatDate(bill.cancelledAt)}` : ""}.</b> {bill.cancelReason} The work on it can be billed again.
      </p>
    );
  }
  const overdue = !!bill.dueDate && pending > 0.01 && bill.dueDate.toISOString().slice(0, 10) < todayLocal();
  const paid = pending <= 0.01;
  return (
    <div className="flex h-8 items-center justify-between gap-2 text-sm leading-6">
      <span className="text-muted-foreground">Status</span>
      <span
        className={cn(
          "flex h-8 items-center rounded-full border px-4 text-xs font-semibold",
          paid ? "border-working/40 text-emerald-700 dark:text-working" : overdue ? "border-destructive/40 text-destructive" : "text-foreground",
        )}
      >
        {paid ? "Paid in full" : bill.dueDate ? `${overdue ? "Overdue since" : "Due on"} ${formatDate(bill.dueDate)}` : "Issued"}
      </span>
    </div>
  );
}
