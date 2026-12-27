"use client";

import { useState } from "react";
import { useSWRConfig } from "swr";
import Link from "next/link";
import { Pencil, Plus, ReceiptText, Trash2 } from "lucide-react";
import { ApiError, apiFetch } from "@/lib/api-client";
import { useApiForm } from "@/lib/use-api-form";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { fromPaise, toPaise } from "@/components/bill/money-preview";
import { CheckboxField, Field, FormAlert } from "@/components/bill/editor/form-parts";
import { useIdempotencyKey } from "@/components/bill/use-idempotency-key";
import { formatCurrency } from "@/lib/utils/currency";
import { formatDate } from "@/lib/utils/dates";

import { todayLocal } from "@/lib/utils/dates";
type Payment = {
  id: string;
  /** The version this row was loaded at — sent back as expectedVersion so an
   * edit made elsewhere in the meantime is reported instead of overwritten. */
  version: number;
  amount: number;
  date: Date;
  method: string | null;
  notes: string | null;
  reference: string | null;
};

/** After a conflict (someone else changed the bill/payment, or paid it off)
 * reload what is on screen so the next attempt starts from the truth. */
const REFRESH_ON = new Set(["RESOURCE_MODIFIED", "PAYMENT_EXCEEDS_BALANCE", "NOT_FOUND"]);

/** Payment fields. Date sits beside the amount only when there is room for both
 * (a native date field needs ~145px). */
function PaymentFields({
  defaults,
  amount,
}: {
  defaults: { amount?: number; date: string; method: string; reference: string; notes: string };
  /** The amount, when the form around these fields keeps it. */
  amount?: { value: string; onChange: (value: string) => void; max: number };
}) {
  return (
    <div className="grid grid-cols-1 gap-x-3 gap-y-3 @min-[302px]:grid-cols-2">
      <Field label="Amount">
        {(id) => (
          <Input
            id={id}
            name="amount"
            type="number"
            min="0.01"
            step="0.01"
            max={amount?.max}
            inputMode="decimal"
            {...(amount ? { value: amount.value, onChange: (e) => amount.onChange(e.target.value) } : { defaultValue: defaults.amount })}
            required
            className="h-11"
          />
        )}
      </Field>
      <Field label="Date">
        {(id) => <Input id={id} name="date" type="date" defaultValue={defaults.date} required className="h-11 px-2" />}
      </Field>
      <Field label="Method (Optional)">
        {(id) => (
          <Input id={id} name="method" placeholder="Cash / UPI / Bank" defaultValue={defaults.method} className="h-11" />
        )}
      </Field>
      <Field label="Reference No. (Optional)">
        {(id) => <Input id={id} name="reference" placeholder="UPI / cheque no." maxLength={100} defaultValue={defaults.reference} className="h-11" />}
      </Field>
      <Field label="Note (Optional)" className="@min-[302px]:col-span-2">
        {(id) => <Input id={id} name="notes" placeholder="e.g. Received in HDFC Bank A/c" defaultValue={defaults.notes} className="h-11" />}
      </Field>
    </div>
  );
}

/** Records money received: the full pending amount, or whatever amount is typed. */
export function MarkPaidButton({
  billId,
  pending,
  className,
  variant,
  children,
}: {
  billId: string;
  pending: number;
  className: string;
  variant?: "outline";
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button type="button" variant={variant} className={className} />}>{children}</DialogTrigger>
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Mark as Paid</DialogTitle>
        </DialogHeader>
        <MarkPaidForm key={pending} billId={billId} pending={pending} onDone={() => setOpen(false)} />
      </DialogContent>
    </Dialog>
  );
}

function MarkPaidForm({ billId, pending, onDone }: { billId: string; pending: number; onDone: () => void }) {
  const { mutate } = useSWRConfig();
  const [amount, setAmount] = useState(String(pending));
  const typed = toPaise(Number(amount) || 0);
  const full = typed === toPaise(pending);
  const left = fromPaise(toPaise(pending) - typed);
  const refresh = () =>
    mutate((k) => typeof k === "string" && (k.startsWith("/api/bills") || k.startsWith("/api/dashboard")));
  // One key per submission: tapping Save again after a timeout re-sends it and
  // the server replays the first result instead of recording the money twice.
  const idem = useIdempotencyKey();
  const { error, pending: submitting, run } = useApiForm(async (body: Record<string, unknown>) => {
    try {
      await idem.submit((idempotencyKey) =>
        apiFetch(`/api/bills/${billId}/payments`, { method: "POST", body: JSON.stringify(body), idempotencyKey }),
      );
    } catch (err) {
      if (err instanceof ApiError && err.code && REFRESH_ON.has(err.code)) await refresh();
      throw err;
    }
    onDone();
    await refresh();
  });

  function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    void run({
      amount: Number(amount),
      date: fd.get("date"),
      method: fd.get("method") || undefined,
      reference: fd.get("reference") || undefined,
      notes: fd.get("notes") || undefined,
    });
  }

  return (
    <form onSubmit={onSubmit} className="@container flex flex-col gap-3">
      <div className="rounded-lg border px-3">
        <CheckboxField checked={full} onChange={(v) => setAmount(v ? String(pending) : "")}>
          Full payment ({formatCurrency(pending)})
        </CheckboxField>
      </div>
      <PaymentFields
        defaults={{ date: todayLocal(), method: "", reference: "", notes: "" }}
        amount={{ value: amount, onChange: setAmount, max: pending }}
      />
      {typed > 0 && left > 0 && <p className="text-sm text-muted-foreground">{formatCurrency(left)} will still be pending.</p>}
      {error && <FormAlert>{error}</FormAlert>}
      <Button type="submit" size="lg" className="h-12 text-base" disabled={submitting}>
        {submitting ? "Saving..." : "Save Payment"}
      </Button>
    </form>
  );
}

export function PaymentSection({ billId, pending, payments }: { billId: string; pending: number; payments: Payment[] }) {
  return (
    <Card className="border-0 ring-1 ring-border/70 ring-inset">
      <CardContent className="flex flex-col gap-4">
        <div className="flex min-h-12 items-center justify-between gap-2">
          <h2 className="text-base leading-6 font-semibold">Payments</h2>
          {pending > 0.01 && (
            <MarkPaidButton billId={billId} pending={pending} variant="outline" className="h-12 gap-2 px-4">
              <Plus aria-hidden className="size-4" />
              Add Payment
            </MarkPaidButton>
          )}
        </div>
        {payments.length === 0 && <p className="text-sm leading-6 text-muted-foreground">No payments recorded yet.</p>}
        {payments.map((p) => (
          <PaymentRow key={p.id} billId={billId} payment={p} />
        ))}
      </CardContent>
    </Card>
  );
}

function PaymentRow({ billId, payment: p }: { billId: string; payment: Payment }) {
  const { mutate } = useSWRConfig();
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  // The version this row's form was opened at — an edit made elsewhere while
  // the form is open must be reported, not overwritten, even if SWR has since
  // revalidated `p` to the newer row.
  const [openedAtVersion, setOpenedAtVersion] = useState(p.version);
  const refresh = () =>
    mutate((k) => typeof k === "string" && (k.startsWith("/api/bills") || k.startsWith("/api/dashboard")));
  const { error, pending, run } = useApiForm(async (body: Record<string, unknown>) => {
    try {
      await apiFetch(`/api/bills/${billId}/payments/${p.id}`, {
        method: "PATCH",
        body: JSON.stringify({ ...body, expectedVersion: openedAtVersion }),
      });
    } catch (err) {
      if (err instanceof ApiError && err.code && REFRESH_ON.has(err.code)) await refresh();
      throw err;
    }
    await refresh();
  });

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const ok = await run({
      amount: Number(fd.get("amount")),
      date: fd.get("date"),
      method: fd.get("method") || undefined,
      reference: fd.get("reference") ?? "",
      notes: fd.get("notes") || undefined,
    });
    if (ok) setEditing(false);
  }

  async function onDelete() {
    if (!window.confirm("Delete this payment?")) return;
    setBusy(true);
    setDeleteError(null);
    try {
      await apiFetch(`/api/bills/${billId}/payments/${p.id}?expectedVersion=${p.version}`, { method: "DELETE" });
      await refresh();
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : "Could not delete the payment");
      if (err instanceof ApiError && err.code && REFRESH_ON.has(err.code)) await refresh();
    } finally {
      setBusy(false);
    }
  }

  if (editing) {
    return (
      <form onSubmit={onSubmit} className="@container flex flex-col gap-3 rounded-lg border border-dashed p-3">
        <PaymentFields
          defaults={{
            amount: p.amount,
            date: new Date(p.date).toISOString().slice(0, 10),
            method: p.method ?? "",
            reference: p.reference ?? "",
            notes: p.notes ?? "",
          }}
        />
        {error && <FormAlert>{error}</FormAlert>}
        <div className="flex gap-2">
          <Button type="submit" className="h-11 px-4" disabled={pending}>
            {pending ? "Saving..." : "Save"}
          </Button>
          <Button type="button" variant="ghost" className="h-11 px-4" onClick={() => setEditing(false)}>
            Cancel
          </Button>
        </div>
      </form>
    );
  }

  return (
    <div className="border-b py-2 text-sm last:border-0">
      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
        <div className="min-w-0 flex-1 basis-36 break-words">
          <p className="font-medium">{formatDate(p.date)}</p>
          {p.method && <p className="text-muted-foreground">{p.method}</p>}
          {p.reference && <p className="text-muted-foreground">Ref: {p.reference}</p>}
          {p.notes && <p className="text-muted-foreground">{p.notes}</p>}
        </div>
        <div className="ml-auto flex items-center gap-1">
          <Button
            variant="ghost"
            className="size-11 md:size-8"
            nativeButton={false}
            aria-label={`Receipt for payment of ${formatCurrency(p.amount)} on ${formatDate(p.date)}`}
            render={<Link href={`/bills/receipt?id=${billId}&payment=${p.id}`} />}
          >
            <ReceiptText aria-hidden className="size-4" />
          </Button>
          <p className="mr-1 font-semibold text-emerald-700 dark:text-working">{formatCurrency(p.amount)}</p>
          <Button
            type="button"
            variant="ghost"
            className="size-11 md:size-8"
            aria-label={`Edit payment of ${formatCurrency(p.amount)} on ${formatDate(p.date)}`}
            onClick={() => {
              setOpenedAtVersion(p.version);
              setEditing(true);
            }}
          >
            <Pencil aria-hidden className="size-4" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            aria-label={`Delete payment of ${formatCurrency(p.amount)} on ${formatDate(p.date)}`}
            className="size-11 text-muted-foreground hover:text-destructive md:size-8"
            onClick={onDelete}
            disabled={busy}
          >
            <Trash2 aria-hidden className="size-4" />
          </Button>
        </div>
      </div>
      {deleteError && <FormAlert className="mt-1">{deleteError}</FormAlert>}
    </div>
  );
}
