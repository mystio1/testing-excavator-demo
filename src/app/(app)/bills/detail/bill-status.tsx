"use client";

import { useState } from "react";
import { mutate } from "swr";
import { apiFetch } from "@/lib/api-client";
import { useApiForm } from "@/lib/use-api-form";
import { formatDate, todayLocal } from "@/lib/utils/dates";
import { useIdempotencyKey } from "@/components/bill/use-idempotency-key";
import { Field, FormAlert } from "@/components/bill/editor/form-parts";
import { CircleCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { MarkPaidButton } from "./payment-section";
import { WhatsAppButton } from "../../customers/whatsapp-button";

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
export function BillStatus({ bill, pending, customer }: { bill: Bill; pending: number; customer: { name: string; mobile: string | null } }) {
  const [cancelling, setCancelling] = useState(false);
  const idem = useIdempotencyKey();
  const issue = useApiForm(async () => {
    await idem.submit((idempotencyKey) =>
      apiFetch(`/api/bills/${bill.id}/issue`, { method: "POST", body: JSON.stringify({ expectedVersion: bill.version }), idempotencyKey }),
    );
    await refresh();
  });
  const cancel = useApiForm(async (reason: string) => {
    await apiFetch(`/api/bills/${bill.id}/cancel`, { method: "POST", body: JSON.stringify({ reason, expectedVersion: bill.version }) });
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
  return (
    <div className="print-hidden flex flex-wrap items-center justify-between gap-2 text-sm">
      <span className={overdue ? "font-semibold text-destructive" : "text-muted-foreground"}>
        {pending > 0.01 ? (bill.dueDate ? `${overdue ? "Overdue since" : "Due on"} ${formatDate(bill.dueDate)}` : "Issued") : "Paid in full"}
      </span>
      <span className="flex items-center gap-2">
        {pending > 0.01 && customer.mobile && (
          <span className="flex items-center gap-1 text-muted-foreground">
            Remind
            <WhatsAppButton mobile={customer.mobile} name={customer.name} pending={pending} />
          </span>
        )}
        <Button type="button" variant="ghost" className="h-11 px-3 text-destructive" onClick={() => setCancelling(true)}>
          Cancel bill
        </Button>
      </span>
      {pending > 0.01 && (
        <MarkPaidButton billId={bill.id} pending={pending} className="h-12 w-full text-base">
          <CircleCheck aria-hidden className="size-5" />
          Mark as Paid
        </MarkPaidButton>
      )}
      <Dialog open={cancelling} onOpenChange={setCancelling}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Cancel this bill?</DialogTitle>
          </DialogHeader>
          <p>The bill keeps its number and stays in the list as cancelled. The work on it can be billed again. This can&apos;t be undone.</p>
          <form
            className="flex flex-col gap-3"
            onSubmit={async (e) => {
              e.preventDefault();
              if (await cancel.run(String(new FormData(e.currentTarget).get("reason")))) setCancelling(false);
            }}
          >
            <Field label="Reason">{(id) => <Input id={id} name="reason" required minLength={3} maxLength={500} className="h-11" />}</Field>
            {cancel.error && <FormAlert>{cancel.error}</FormAlert>}
            <div className="grid grid-cols-2 gap-2">
              <Button type="button" variant="outline" className="h-12" onClick={() => setCancelling(false)}>
                Keep bill
              </Button>
              <Button type="submit" variant="destructive" className="h-12" disabled={cancel.pending}>
                {cancel.pending ? "Cancelling..." : "Cancel bill"}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
