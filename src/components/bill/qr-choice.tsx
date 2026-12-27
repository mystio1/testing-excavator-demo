"use client";

import Link from "next/link";
import { CheckboxField } from "./editor/form-parts";

/** The saved payment QR and which new bills print it (paymentQrOptions in services/settings). */
export type PaymentQrOptions = { saved: boolean; gst: boolean; nonGst: boolean };

/** Whether a new bill of this type starts with the QR ticked (Settings > Payment QR Code). */
export const qrDefault = (qr: PaymentQrOptions, billType: "GST" | "NON_GST") => qr.saved && (billType === "GST" ? qr.gst : qr.nonGst);

/** "Add my QR code" on every bill form; says where to save one when there is none. */
export function QrChoice({ saved, checked, onChange }: { saved: boolean; checked: boolean; onChange: (checked: boolean) => void }) {
  if (!saved) {
    return (
      <p className="text-sm text-muted-foreground">
        To print your payment QR code on bills, add it in{" "}
        <Link href="/settings" className="font-semibold text-primary-text underline">
          Settings
        </Link>
        .
      </p>
    );
  }
  return (
    <CheckboxField checked={checked} onChange={onChange}>
      Add my QR code
    </CheckboxField>
  );
}
