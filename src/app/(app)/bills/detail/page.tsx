"use client";

import { useState } from "react";
import { CircleCheck, ZoomIn, ZoomOut } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import useSWR, { mutate } from "swr";
import type { getBillDetail, toBillPreviewData } from "@/lib/services/bills";
import { ApiError, apiFetch, swrFetcher } from "@/lib/api-client";
import type { Plain } from "@/lib/plain";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { FormAlert } from "@/components/bill/editor/form-parts";
import { BillPreview } from "@/components/bill/bill-preview";
import { BillTemplatePicker } from "@/components/bill/bill-template-picker";
import { ORIGINAL_LOOK } from "@/lib/bill-themes";
import { fromPaise, toPaise } from "@/components/bill/money-preview";
import { formatCurrency } from "@/lib/utils/currency";
import { formatDate } from "@/lib/utils/dates";
import { cn } from "@/lib/utils";
import { BILL_PDF_AREA_ID } from "./share-bill-button";
import { MarkPaidButton, PaymentSection } from "./payment-section";
import { BillActions } from "./bill-actions";
import { BillStatus } from "./bill-status";
import Loading from "../../loading";

type BillDetail = Plain<NonNullable<Awaited<ReturnType<typeof getBillDetail>>>>;
type PreviewData = ReturnType<typeof toBillPreviewData>;

/** A card whose edge is drawn inside its box, so a border never pushes its contents off the grid. */
const PANEL = "border-0 ring-1 ring-border/70 ring-inset";

export default function BillDetailPage() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const id = searchParams.get("id") ?? "";
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [zoomed, setZoomed] = useState(false);

  const { data } = useSWR<{ bill: BillDetail; previewData: PreviewData }>(
    id ? `/api/bills/${id}` : null,
    swrFetcher,
  );

  async function onDelete(version: number) {
    if (!window.confirm("Delete this bill and its payments? This cannot be undone.")) return;
    setDeleteError(null);
    try {
      // The version this page was showing: a payment recorded or an edit made
      // elsewhere in the meantime is reported instead of deleted blindly.
      await apiFetch(`/api/bills/${id}?expectedVersion=${version}`, { method: "DELETE" });
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : "Could not delete the bill");
      if (err instanceof ApiError && err.code === "RESOURCE_MODIFIED") await mutate(`/api/bills/${id}`);
      return;
    }
    await mutate((k) => typeof k === "string" && (k.startsWith("/api/bills") || k.startsWith("/api/dashboard")));
    router.push("/bills");
  }

  if (!data) return <Loading />;
  const { bill, previewData } = data;
  // Whole paise, so the prefilled payment amount is always a valid 2-dp value.
  const original = !bill.branding || previewData.branding?.themeId === ORIGINAL_LOOK;
  const pending = fromPaise(toPaise(bill.totalAmount) - toPaise(bill.paidAmount));

  return (
    // An 8-point grid: one spacing step is exactly 4px here (elsewhere it follows the 17.5px root
    // size), and every gap, padding and height on the page is a multiple of 8.
    <div className="mx-auto w-full max-w-[1344px] [--spacing:4px] print:max-w-none">
      <PageHeader title={bill.billNumber} backHref="/bills" action={<ZoomButton className="hidden sm:inline-flex" zoomed={zoomed} onZoom={setZoomed} />} />
      <div className="flex flex-col gap-4 px-4 pb-8 md:px-8">
        {deleteError && <FormAlert className="print-hidden">{deleteError}</FormAlert>}
        {/* The bill comes first and fits the screen whole. With room for both, everything about it stands
            in one column beside it; otherwise that follows below. */}
        <div className="@container">
          <div className="grid grid-cols-1 items-start gap-4 print:block @min-[1000px]:grid-cols-[minmax(0,1fr)_312px] @min-[1000px]:grid-rows-[auto_1fr] @min-[1000px]:gap-x-6">
            <div className="flex min-w-0 flex-col gap-2">
              {/* The document keeps its own spacing: Print and PDF are made from it. */}
              <div className="[--spacing:0.25rem]" id={BILL_PDF_AREA_ID}>
                <BillPreview bill={previewData} editLinks={!original} whole={{ zoomed, onZoom: setZoomed }} />
              </div>
              <ZoomButton className="print-hidden sm:hidden" zoomed={zoomed} onZoom={setZoomed} />
            </div>

            <div className="print-hidden flex min-w-0 flex-col gap-4 @min-[1000px]:col-start-2 @min-[1000px]:row-span-2 @min-[1000px]:row-start-1">
              <Card className={PANEL}>
                <CardContent className="@container flex flex-col gap-4">
                  <BillStatus bill={bill} pending={pending} />
                  {/* Three figures side by side when there is room for a lakh-sized amount in
                      each, otherwise one labelled row per figure. */}
                  <dl className="grid grid-cols-1 divide-y rounded-xl ring-1 ring-border ring-inset @min-[420px]:grid-cols-3 @min-[420px]:divide-x @min-[420px]:divide-y-0 @min-[420px]:text-center">
                    <Figure label="Total" value={bill.totalAmount} />
                    <Figure label="Paid" value={bill.paidAmount} tone="text-emerald-700 dark:text-working" />
                    <Figure label="Pending" value={pending} tone="text-red-700 dark:text-red-400" />
                  </dl>
                  {bill.lifecycle === "ISSUED" && pending > 0.01 && (
                    <MarkPaidButton billId={bill.id} pending={pending} className="h-12 w-full gap-2 px-4 text-sm font-semibold">
                      <CircleCheck aria-hidden />
                      Mark as Paid
                    </MarkPaidButton>
                  )}
                </CardContent>
              </Card>
              <Card className={PANEL}>
                <CardContent>
                  <BillActions bill={bill} preview={previewData} pending={pending} onDelete={() => onDelete(bill.version)} />
                </CardContent>
              </Card>
              {/* Per-day or per-machine lines; the Machine Bill look is one of the themes. */}
              <BillTemplatePicker className={cn(PANEL, "rounded-2xl p-4")} />
            </div>

            <div className="print-hidden flex min-w-0 flex-col gap-4">
              {bill.lifecycle === "ISSUED" && <PaymentSection billId={bill.id} pending={pending} payments={bill.payments} />}

              <p className="text-center text-xs leading-6 text-muted-foreground">
                Bill generated {formatDate(bill.createdAt)}
              </p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function ZoomButton({ zoomed, onZoom, className }: { zoomed: boolean; onZoom: (zoomed: boolean) => void; className: string }) {
  return (
    <Button type="button" variant="outline" className={cn("h-10 gap-2 px-4", className)} onClick={() => onZoom(!zoomed)}>
      {zoomed ? <ZoomOut aria-hidden /> : <ZoomIn aria-hidden />}
      {zoomed ? "Fit to screen" : "Zoom in to read"}
    </Button>
  );
}

function Figure({ label, value, tone }: { label: string; value: number; tone?: string }) {
  return (
    <div className="flex h-12 items-center justify-between gap-2 px-4 leading-6 @min-[420px]:h-16 @min-[420px]:flex-col @min-[420px]:justify-center @min-[420px]:gap-0">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className={cn("text-lg leading-6 font-bold tabular-nums", tone)}>{formatCurrency(value)}</dd>
    </div>
  );
}
