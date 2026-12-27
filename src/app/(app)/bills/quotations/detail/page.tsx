"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Pencil, Trash2 } from "lucide-react";
import useSWR, { mutate } from "swr";
import type { QuotationDetail } from "@/lib/services/quotations";
import { apiFetch, swrFetcher } from "@/lib/api-client";
import { quotationDoc } from "@/lib/bill-doc";
import type { Plain } from "@/lib/plain";
import { useApiForm } from "@/lib/use-api-form";
import { formatCurrency } from "@/lib/utils/currency";
import { formatDate, todayLocal } from "@/lib/utils/dates";
import { DocActions, DocSheet } from "@/components/bill/doc-sheet";
import { ChoiceChip, FormAlert } from "@/components/bill/editor/form-parts";
import { useIdempotencyKey } from "@/components/bill/use-idempotency-key";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { QUOTATION_STATUS } from "../status";
import Loading from "../../../loading";

const refresh = () => mutate((k) => typeof k === "string" && (k.startsWith("/api/quotations") || k.startsWith("/api/bills")));

export default function QuotationPage() {
  const router = useRouter();
  const id = useSearchParams().get("id") ?? "";
  const { data } = useSWR<{ quotation: Plain<QuotationDetail> }>(id ? `/api/quotations/${id}` : null, swrFetcher);
  const idem = useIdempotencyKey();
  const { error, pending, run } = useApiForm(async (action: "convert" | "delete" | "ACCEPTED" | "REJECTED" | "SENT") => {
    if (action === "convert") {
      const { billId } = await idem.submit((idempotencyKey) =>
        apiFetch<{ billId: string }>(`/api/quotations/${id}/convert`, { method: "POST", body: JSON.stringify({ billDate: todayLocal() }), idempotencyKey }),
      );
      await refresh();
      router.push(`/bills/detail?id=${billId}`);
    } else if (action === "delete") {
      await apiFetch(`/api/quotations/${id}`, { method: "DELETE" });
      router.push("/bills/quotations");
      await mutate((k) => typeof k === "string" && k.startsWith("/api/quotations?"));
    } else {
      await apiFetch(`/api/quotations/${id}/status`, { method: "POST", body: JSON.stringify({ status: action }) });
      await refresh();
    }
  });
  if (!data) return <Loading />;
  const q = data.quotation;
  const doc = quotationDoc(q);
  const converted = q.status === "CONVERTED";
  const expired = !converted && !!q.validUntil && q.validUntil.toISOString().slice(0, 10) < todayLocal();

  return (
    <div>
      <PageHeader
        title={q.number}
        backHref="/bills/quotations"
        action={
          <div className="flex flex-wrap gap-2">
            {!converted && (
              <Button variant="outline" size="lg" className="h-11" nativeButton={false} render={<Link href={`/bills/quotations/edit?id=${q.id}`} />}>
                <Pencil aria-hidden className="size-4" />
                Edit
              </Button>
            )}
            <Button
              variant="outline"
              size="icon-lg"
              className="h-11 w-11 text-destructive"
              aria-label="Delete quotation"
              disabled={pending}
              onClick={() => window.confirm("Delete this quotation? This cannot be undone.") && void run("delete")}
            >
              <Trash2 className="size-4" />
            </Button>
            <DocActions
              doc={doc}
              name="Quotation"
              mobile={q.letterhead.customer?.mobile ?? null}
              text={`${doc.letterhead.businessName}\nQuotation ${q.number}\nTotal: ${formatCurrency(q.totalAmount)}`}
            />
          </div>
        }
      />
      <div className="flex flex-col gap-4 px-4 pb-6 md:px-8">
        <div className="print-hidden flex flex-col gap-3 rounded-lg border p-3">
          <p className="text-sm">
            <b>{QUOTATION_STATUS[q.status].label}</b>
            {expired && <span className="text-destructive">, expired on {formatDate(q.validUntil!)}</span>}
          </p>
          {converted && q.convertedBillId ? (
            <Button size="lg" className="h-12" nativeButton={false} render={<Link href={`/bills/detail?id=${q.convertedBillId}`} />}>
              Open the bill
            </Button>
          ) : (
            <>
              <div role="group" aria-label="Status" className="flex flex-wrap gap-2">
                {(["SENT", "ACCEPTED", "REJECTED"] as const).map((s) => (
                  <ChoiceChip key={s} selected={q.status === s} onClick={() => q.status !== s && !pending && void run(s)}>
                    {QUOTATION_STATUS[s].label}
                  </ChoiceChip>
                ))}
              </div>
              <Button type="button" size="lg" className="h-12 text-base" disabled={pending} onClick={() => void run("convert")}>
                {pending ? "Please wait..." : "Make a bill from this"}
              </Button>
              <p className="text-xs text-muted-foreground">It opens as a draft bill. You can check and change it before issuing.</p>
            </>
          )}
          {error && <FormAlert>{error}</FormAlert>}
        </div>
        <DocSheet doc={doc} branding={q.branding} editLinks />
      </div>
    </div>
  );
}
