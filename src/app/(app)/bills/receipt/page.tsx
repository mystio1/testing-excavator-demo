"use client";

import { useSearchParams } from "next/navigation";
import useSWR from "swr";
import type { getBillDetail, toBillPreviewData } from "@/lib/services/bills";
import { swrFetcher } from "@/lib/api-client";
import { receiptDoc } from "@/lib/bill-doc";
import { DEFAULT_BRANDING } from "@/lib/bill-themes";
import type { Plain } from "@/lib/plain";
import { formatCurrency } from "@/lib/utils/currency";
import { DocActions, DocSheet } from "@/components/bill/doc-sheet";
import { PageHeader } from "@/components/page-header";
import Loading from "../../loading";

type Data = {
  bill: Plain<NonNullable<Awaited<ReturnType<typeof getBillDetail>>>>;
  previewData: ReturnType<typeof toBillPreviewData>;
};

/** Receipt for one payment, in the look of its bill. */
export default function ReceiptPage() {
  const params = useSearchParams();
  const id = params.get("id") ?? "";
  const { data } = useSWR<Data>(id ? `/api/bills/${id}` : null, swrFetcher);
  if (!data) return <Loading />;
  const { bill, previewData } = data;
  const payment = bill.payments.find((p) => p.id === params.get("payment"));
  const backHref = `/bills/detail?id=${bill.id}`;
  if (!payment) {
    return (
      <div>
        <PageHeader title="Receipt" backHref={backHref} />
        <p className="px-4 md:px-8">This payment was removed.</p>
      </div>
    );
  }
  const doc = receiptDoc(previewData, payment);
  return (
    <div>
      <PageHeader
        title={`Receipt ${doc.number}`}
        backHref={backHref}
        action={
          <div className="flex flex-wrap gap-2">
            <DocActions
              doc={doc}
              name="Receipt"
              mobile={previewData.customerMobile ?? null}
              text={`${doc.letterhead.businessName}\nReceived ${formatCurrency(payment.amount)} for bill ${bill.billNumber}. Thank you.`}
            />
          </div>
        }
      />
      <div className="px-4 pb-6 md:px-8">
        <DocSheet doc={doc} branding={previewData.branding ?? DEFAULT_BRANDING} />
      </div>
    </div>
  );
}
