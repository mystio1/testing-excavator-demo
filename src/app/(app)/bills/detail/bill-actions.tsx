"use client";

import { useState } from "react";
import Link from "next/link";
import { mutate } from "swr";
import { Ban, Pencil, Trash2 } from "lucide-react";
import { apiFetch } from "@/lib/api-client";
import { useApiForm } from "@/lib/use-api-form";
import type { BillPreviewData } from "@/components/bill/bill-preview";
import { Field, FormAlert } from "@/components/bill/editor/form-parts";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { WhatsAppButton } from "../../customers/whatsapp-button";
import { ChangeThemeButton } from "./change-theme-dialog";
import { DownloadExcelButton } from "./download-excel-button";
import { PrintButton } from "./print-button";
import { ShareBillButton } from "./share-bill-button";

/** One look for every action on a bill, so they line up as a grid of equal buttons. */
export const ACTION_BUTTON = "h-12 w-full gap-2 px-2 text-sm sm:px-2 [&_svg]:size-4";
const DANGER = `${ACTION_BUTTON} text-destructive hover:text-destructive`;

/** Everything that can be done with a bill besides taking its payment. */
export function BillActions({
  bill,
  preview,
  pending,
  onDelete,
}: {
  bill: { id: string; version: number; lifecycle: string; billNumber: string; totalAmount: number };
  preview: BillPreviewData;
  pending: number;
  onDelete: () => void;
}) {
  const mobile = preview.customerMobile ?? null;
  const issued = bill.lifecycle === "ISSUED";
  return (
    <div className="@container">
      <div role="group" aria-label="Bill actions" className="grid grid-cols-2 gap-2 *:last:odd:col-span-2 @min-[560px]:grid-cols-4 @min-[560px]:*:last:odd:col-span-1">
        <PrintButton className={ACTION_BUTTON} />
        <ShareBillButton
          className={ACTION_BUTTON}
          billNumber={bill.billNumber}
          businessName={preview.letterhead.businessName}
          customerMobile={mobile}
          total={bill.totalAmount}
          pending={pending}
        />
        {bill.lifecycle !== "CANCELLED" && (
          <>
            <Button variant="outline" className={ACTION_BUTTON} nativeButton={false} render={<Link href={`/bills/edit?id=${bill.id}`} />}>
              <Pencil aria-hidden />
              Edit
            </Button>
            <ChangeThemeButton className={ACTION_BUTTON} billId={bill.id} version={bill.version} bill={preview} />
          </>
        )}
        <DownloadExcelButton className={ACTION_BUTTON} billId={bill.id} />
        {issued && pending > 0.01 && mobile && (
          <WhatsAppButton label="Remind" className={ACTION_BUTTON} mobile={mobile} name={preview.customerName} unpaid={{ amount: pending, billNumbers: [bill.billNumber], count: 1 }} />
        )}
        {issued && <CancelBillButton id={bill.id} version={bill.version} />}
        <Button type="button" variant="outline" className={DANGER} aria-label="Delete bill" onClick={onDelete}>
          <Trash2 aria-hidden />
          Delete
        </Button>
      </div>
    </div>
  );
}

function CancelBillButton({ id, version }: { id: string; version: number }) {
  const [open, setOpen] = useState(false);
  const cancel = useApiForm(async (reason: string) => {
    await apiFetch(`/api/bills/${id}/cancel`, { method: "POST", body: JSON.stringify({ reason, expectedVersion: version }) });
    await mutate((k) => typeof k === "string" && ["/api/bills", "/api/dashboard", "/api/customers", "/api/quotations"].some((p) => k.startsWith(p)));
  });
  return (
    <>
      <Button type="button" variant="outline" className={DANGER} onClick={() => setOpen(true)}>
        <Ban aria-hidden />
        Cancel bill
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Cancel this bill?</DialogTitle>
          </DialogHeader>
          <p>The bill keeps its number and stays in the list as cancelled. The work on it can be billed again. This can&apos;t be undone.</p>
          <form
            className="flex flex-col gap-3"
            onSubmit={async (e) => {
              e.preventDefault();
              if (await cancel.run(String(new FormData(e.currentTarget).get("reason")))) setOpen(false);
            }}
          >
            <Field label="Reason">{(fieldId) => <Input id={fieldId} name="reason" required minLength={3} maxLength={500} className="h-11" />}</Field>
            {cancel.error && <FormAlert>{cancel.error}</FormAlert>}
            <div className="grid grid-cols-2 gap-2">
              <Button type="button" variant="outline" className="h-12" onClick={() => setOpen(false)}>
                Keep bill
              </Button>
              <Button type="submit" variant="destructive" className="h-12" disabled={cancel.pending}>
                {cancel.pending ? "Cancelling..." : "Cancel bill"}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
