"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Camera, X } from "lucide-react";
import useSWR, { mutate } from "swr";
import type { getWorkSlip } from "@/lib/services/workSlips";
import { apiFetch, swrFetcher } from "@/lib/api-client";
import { workSlipDoc } from "@/lib/bill-doc";
import type { Plain } from "@/lib/plain";
import { useApiForm } from "@/lib/use-api-form";
import { formatDate, formatDateTime } from "@/lib/utils/dates";
import { DocActions, DocSheet } from "@/components/bill/doc-sheet";
import { Field, FormAlert } from "@/components/bill/editor/form-parts";
import { SignaturePad } from "@/components/bill/signature-pad";
import { prepareImage } from "@/components/image-upload-field";
import { NativeSelect } from "@/components/native-select";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import Loading from "../../../loading";

type Data = Plain<NonNullable<Awaited<ReturnType<typeof getWorkSlip>>>>;
const MAX_PHOTOS = 5;

/** One work record as a slip: check it, let the customer sign it on the screen, print or share it. */
export default function WorkSlipPage() {
  const params = useSearchParams();
  const id = params.get("id") ?? "";
  const base = `/api/work-sessions/${id}`;
  const { data } = useSWR<Data>(id ? `${base}/slip` : null, swrFetcher);
  const [signature, setSignature] = useState("");
  const [signRound, setSignRound] = useState(0);
  const fileRef = useRef<HTMLInputElement>(null);
  const { error, pending, run } = useApiForm(async (send: () => Promise<unknown>) => {
    try {
      await send();
    } finally {
      await mutate((k) => typeof k === "string" && (k.startsWith(base) || k.startsWith("/api/excavators") || k.startsWith("/api/bills/new")));
    }
  });
  if (!data) return <Loading />;
  const { slip, photos, bill } = data;
  const machine = params.get("machine") ?? slip.excavatorId;
  const signed = !!slip.signedAt;
  const doc = workSlipDoc({ ...slip, number: `WS-${slip.id.slice(-6).toUpperCase()}` }, data.letterhead, data.signature);
  const send = (path: string, method: string, body?: unknown) => () =>
    apiFetch(`${base}${path}`, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });

  return (
    <div>
      <PageHeader
        title="Work Slip"
        backHref={`/excavators/detail?id=${machine}&tab=history`}
        action={
          <div className="flex flex-wrap gap-2">
            <DocActions
              doc={doc}
              name="Work-Slip"
              mobile={data.letterhead.customer?.mobile ?? null}
              text={`${doc.letterhead.businessName}\nWork slip ${doc.number}\n${slip.site.name}: ${slip.totalHours} hrs`}
            />
          </div>
        }
      />
      <div className="flex flex-col gap-4 px-4 pb-6 md:px-8">
        {error && <FormAlert className="print-hidden">{error}</FormAlert>}
        {bill && (
          <p className="print-hidden text-sm">
            On bill{" "}
            <Link href={`/bills/detail?id=${bill.id}`} className="font-semibold text-primary-text underline">
              {bill.billNumber}
            </Link>
          </p>
        )}

        <Card className="print-hidden">
          <CardContent className="flex flex-col gap-3">
            <h2 className="text-base font-semibold">Customer signature</h2>
            {signed ? (
              <>
                <p className="text-sm">
                  Signed by <b>{slip.signedBy}</b> on {formatDateTime(slip.signedAt!)}. This record is locked. To change it, remove the
                  signature and let the customer sign again.
                </p>
                <Button
                  type="button"
                  variant="outline"
                  className="h-11 self-start px-3"
                  disabled={pending}
                  onClick={() => window.confirm("Remove the signature? The customer will have to sign again.") && void run(send("/signature", "DELETE"))}
                >
                  Remove signature
                </Button>
              </>
            ) : slip.status !== "COMPLETED" ? (
              <p className="text-sm text-muted-foreground">Finish this work first (Stop Work). Then the customer can sign it.</p>
            ) : (
              <form
                className="flex flex-col gap-3"
                onSubmit={async (e) => {
                  e.preventDefault();
                  const signedBy = String(new FormData(e.currentTarget).get("signedBy"));
                  if (await run(send("/signature", "POST", { signedBy, imageUrl: signature, expectedVersion: slip.version }))) {
                    setSignature("");
                    setSignRound((n) => n + 1);
                  }
                }}
              >
                <p className="text-sm text-muted-foreground">
                  {slip.site.name}, {formatDate(slip.startDate)}, {slip.totalHours} hrs. After signing, the hours can&apos;t be changed.
                </p>
                <Field label="Name of the person signing">{(id) => <Input id={id} name="signedBy" required maxLength={120} className="h-11" />}</Field>
                <SignaturePad key={signRound} onChange={setSignature} label="The customer signs here" />
                <Button type="submit" size="lg" className="h-12 text-base" disabled={pending || !signature}>
                  {pending ? "Saving..." : "Save signature"}
                </Button>
              </form>
            )}
          </CardContent>
        </Card>

        <Card className="print-hidden">
          <CardContent className="flex flex-col gap-3">
            <h2 className="text-base font-semibold">Overtime, diesel and photos</h2>
            <form
              key={slip.version}
              className="grid grid-cols-1 gap-3 sm:grid-cols-3"
              onSubmit={(e) => {
                e.preventDefault();
                const fd = new FormData(e.currentTarget);
                void run(
                  send("/slip", "PATCH", {
                    overtimeHours: fd.get("overtimeHours") ? Number(fd.get("overtimeHours")) : null,
                    dieselBy: fd.get("dieselBy") || null,
                    expectedVersion: slip.version,
                  }),
                );
              }}
            >
              <Field label="Overtime Hours">
                {(id) => <Input id={id} name="overtimeHours" type="number" min="0" step="0.1" inputMode="decimal" defaultValue={slip.overtimeHours ?? ""} disabled={signed} className="h-11" />}
              </Field>
              <Field label="Diesel By">
                {(id) => (
                  <NativeSelect id={id} name="dieselBy" defaultValue={slip.dieselBy ?? ""} disabled={signed} className="h-11">
                    <option value="">Not set</option>
                    <option value="OWNER">Machine owner</option>
                    <option value="CUSTOMER">Customer</option>
                  </NativeSelect>
                )}
              </Field>
              <Button type="submit" className="h-11 self-end" disabled={pending || signed}>
                Save
              </Button>
            </form>
            <div className="flex flex-wrap gap-3">
              {photos.map((p, i) => (
                <div key={p.id} className="relative">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={p.dataUrl} alt={`Work photo ${i + 1}`} className="size-24 rounded-lg border object-cover" />
                  {!signed && (
                    <button
                      type="button"
                      aria-label={`Delete photo ${i + 1}`}
                      disabled={pending}
                      onClick={() => window.confirm("Delete this photo?") && void run(send(`/photos/${p.id}`, "DELETE"))}
                      className="absolute -top-2 -right-2 flex size-8 items-center justify-center rounded-full bg-red-600 text-white"
                    >
                      <X aria-hidden className="size-4" />
                    </button>
                  )}
                </div>
              ))}
              {!signed && photos.length < MAX_PHOTOS && (
                <Button type="button" variant="outline" className="size-24 flex-col" disabled={pending} onClick={() => fileRef.current?.click()}>
                  <Camera aria-hidden className="size-5" />
                  Add photo
                </Button>
              )}
              <input
                ref={fileRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                className="hidden"
                tabIndex={-1}
                aria-hidden="true"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = "";
                  if (file) void run(async () => send("/photos", "POST", { imageUrl: await prepareImage(file) })());
                }}
              />
            </div>
          </CardContent>
        </Card>

        <DocSheet doc={doc} branding={data.branding} />
      </div>
    </div>
  );
}
