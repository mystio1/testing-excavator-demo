"use client";

import type { DocData } from "@/lib/bill-doc";
import type { BillBranding } from "@/lib/bill-themes";
import { Card, CardContent } from "@/components/ui/card";
import { PrintButton } from "@/app/(app)/bills/detail/print-button";
import { BILL_PDF_AREA_ID, ShareBillButton } from "@/app/(app)/bills/detail/share-bill-button";
import { DocFrame } from "./doc-frame";
import { ThemedDoc } from "./themed-doc";

/** The document itself, as print and PDF take it. */
export function DocSheet({ doc, branding, editLinks }: { doc: DocData; branding: BillBranding; editLinks?: boolean }) {
  return (
    <Card className="overflow-hidden p-0 print:rounded-none print:border-0! print:shadow-none!">
      <CardContent className="p-0" id={BILL_PDF_AREA_ID}>
        <DocFrame>
          <ThemedDoc doc={doc} branding={branding} editLinks={editLinks} />
        </DocFrame>
      </CardContent>
    </Card>
  );
}

export function DocActions({ doc, name, mobile, text }: { doc: DocData; name: string; mobile: string | null; text: string }) {
  return (
    <>
      <ShareBillButton
        billNumber={doc.number}
        businessName={doc.letterhead.businessName}
        customerMobile={mobile}
        total={0}
        pending={0}
        other={{ name, text }}
      />
      <PrintButton />
    </>
  );
}
