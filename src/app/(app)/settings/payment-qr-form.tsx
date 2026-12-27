"use client";

import { useState } from "react";
import { useSWRConfig } from "swr";
import { apiFetch } from "@/lib/api-client";
import { useApiForm } from "@/lib/use-api-form";
import { CheckboxField, FormAlert } from "@/components/bill/editor/form-parts";
import { ImageUploadField } from "@/components/image-upload-field";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

/** The payment QR printed on bills, and which bills get it without being asked. */
export function PaymentQrForm({
  business,
}: {
  business: { paymentQrUrl: string | null; qrOnGst: boolean; qrOnNonGst: boolean };
}) {
  const { mutate } = useSWRConfig();
  const [qr, setQr] = useState(business.paymentQrUrl ?? "");
  const [onGst, setOnGst] = useState(business.qrOnGst);
  const [onNonGst, setOnNonGst] = useState(business.qrOnNonGst);
  const [saved, setSaved] = useState(false);
  const { error, pending, run } = useApiForm(async () => {
    setSaved(false);
    await apiFetch("/api/settings/payment-qr", {
      method: "PATCH",
      // An untouched picture is left out, so it is not uploaded again.
      body: JSON.stringify({ onGst, onNonGst, ...(qr === (business.paymentQrUrl ?? "") ? {} : { qrUrl: qr }) }),
    });
    await mutate((k) => typeof k === "string" && (k === "/api/settings" || k.startsWith("/api/bills/")));
    setSaved(true);
  });

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Payment QR Code</CardTitle>
      </CardHeader>
      <CardContent>
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            void run(undefined);
          }}
        >
          <p className="text-sm text-muted-foreground">Customers can scan this on your bill to pay you.</p>
          <ImageUploadField name="paymentQrUrl" label="QR code picture" defaultValue={business.paymentQrUrl} onChange={setQr} />
          <p id="qr-always" className="text-sm font-medium">
            {qr ? "Always add it to:" : "Add a picture to choose which bills always get it."}
          </p>
          <fieldset disabled={!qr} aria-labelledby="qr-always" className="-mt-2 flex flex-col disabled:opacity-60">
            <CheckboxField checked={!!qr && onGst} onChange={setOnGst}>
              GST bills
            </CheckboxField>
            <CheckboxField checked={!!qr && onNonGst} onChange={setOnNonGst}>
              Non-GST bills
            </CheckboxField>
          </fieldset>
          <p className="text-sm text-muted-foreground">You can still add or remove it on each bill.</p>
          {error && <FormAlert>{error}</FormAlert>}
          {saved && !error && (
            <p role="status" className="text-sm font-medium text-working">
              Saved.
            </p>
          )}
          <Button type="submit" size="lg" className="h-11 self-start" disabled={pending}>
            {pending ? "Saving..." : "Save QR Code"}
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
