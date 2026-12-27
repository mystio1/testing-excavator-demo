"use client";

import { useState } from "react";
import { useSearchParams } from "next/navigation";
import useSWR, { useSWRConfig } from "swr";
import type { getBillDetail } from "@/lib/services/bills";
import { swrFetcher } from "@/lib/api-client";
import type { Plain } from "@/lib/plain";
import { readOtherTools } from "@/lib/direct-tools";
import { isLegacyGstBill, savedTaxes, valueOfSaved, type TaxLine } from "@/lib/tax";
import { PageHeader } from "@/components/page-header";
import { BillEditorForm, type BillFormInitial, type BillFormOptions } from "@/components/bill/bill-editor-form";
import { customRowsFrom } from "@/components/bill/bill-extras";
import { readCustomItems } from "@/lib/custom-items";
import { DEDUCT_DEFAULTS } from "@/components/bill/editor/form-parts";
import Loading from "../../loading";

type BillDetail = Plain<NonNullable<Awaited<ReturnType<typeof getBillDetail>>>>;

const day = (d: string | Date | null | undefined) => (d ? new Date(d).toISOString().slice(0, 10) : "");

export default function EditBillPage() {
  const searchParams = useSearchParams();
  const id = searchParams.get("id") ?? "";

  const { data: options } = useSWR<BillFormOptions>("/api/bills/new/summary", swrFetcher);
  const { data: detail } = useSWR<{ bill: BillDetail }>(id ? `/api/bills/${id}` : null, swrFetcher);
  const { mutate } = useSWRConfig();
  // Bumping the key restarts the form from freshly loaded data (used after a
  // "changed by someone else" conflict).
  const [formKey, setFormKey] = useState(0);

  async function reloadLatest() {
    await mutate(`/api/bills/${id}`);
    setFormKey((k) => k + 1);
  }

  if (!options || !detail) return <Loading />;
  const { bill } = detail;
  if (bill.lifecycle === "CANCELLED") {
    return (
      <div>
        <PageHeader title={bill.billNumber} backHref={`/bills/detail?id=${bill.id}`} />
        <p className="px-4 md:px-8">This bill is cancelled, so it can&apos;t be changed.</p>
      </div>
    );
  }

  // The bill's own taxes, exactly as saved. A GST bill from before the tax list
  // has one percentage for everything.
  const saved = savedTaxes(bill).map((t) => ({ ...t, value: valueOfSaved(t) }));
  const isGst = bill.billType === "GST";
  const legacyValue = isLegacyGstBill(bill) ? saved[0]?.value : undefined;
  const savedValue = (tax: unknown) => (isGst ? (legacyValue ?? valueOfSaved(tax)) : undefined);

  const initial: BillFormInitial = {
    // The version this data was loaded at; the form sends it back as
    // expectedVersion so a change made elsewhere is reported, not overwritten.
    version: bill.version,
    customerId: bill.customerId,
    billDate: day(bill.billDate),
    billNumber: bill.billNumber,
    billType: bill.billType === "GST" ? "GST" : "NON_GST",
    savedTaxes: saved,
    taxId: savedValue(
      bill.isDirect ? (bill.taxLines as TaxLine[] | null)?.[0] : (bill.items[0] ?? readCustomItems(bill.customItems)[0])?.tax,
    ),
    chargesTaxId: bill.chargesTax ? savedValue(bill.chargesTax) : undefined,
    buyerGstin: bill.buyerGstin ?? "",
    bankAccountId: bill.bankAccountId ?? "",
    showQr: bill.showQr,
    notes: bill.notes ?? "",
    showCustomerPhone: bill.showCustomerPhone,
    transportCharges: bill.transportCharges,
    fuelCharges: bill.fuelCharges,
    extraCharges: bill.extraCharges,
    // A charge the bill does not have opens with a new bill's tick.
    deductTransport: bill.transportCharges > 0 ? bill.deductTransport : DEDUCT_DEFAULTS.deductTransport,
    deductFuel: bill.fuelCharges > 0 ? bill.deductFuel : DEDUCT_DEFAULTS.deductFuel,
    deductExtra: bill.extraCharges > 0 ? bill.deductExtra : DEDUCT_DEFAULTS.deductExtra,
    bucketCharge: bill.bucketCharge,
    breakerCharge: bill.breakerCharge,
    discount: bill.discount,
    kind: bill.kind === "TRANSPORT" ? "TRANSPORT" : "EXCAVATOR",
    siteName: bill.siteName ?? "",
    dueDate: day(bill.dueDate),
    roundToRupee: bill.roundToRupee,
    customRows: customRowsFrom(readCustomItems(bill.customItems), savedValue),
    items: bill.items.map((i) => ({
      id: i.id,
      attachment: i.attachment ?? "",
      excavatorId: i.excavatorId,
      siteName: i.siteName,
      fromDate: day(i.fromDate),
      toDate: day(i.toDate),
      hours: i.hours,
      ratePerHour: i.ratePerHour,
      taxId: savedValue(i.tax),
    })),
    excavatorId: bill.excavatorId ?? "",
    fromDate: day(bill.fromDate),
    toDate: day(bill.toDate),
    bucketHours: bill.bucketHours ?? 0,
    bucketRate: bill.bucketRate ?? 0,
    breakerHours: bill.breakerHours ?? 0,
    breakerRate: bill.breakerRate ?? 0,
    otherTools: readOtherTools(bill.otherTools),
    startMeter: bill.startMeter,
    endMeter: bill.endMeter,
    dieselLiters: bill.dieselLiters ?? 0,
    dieselPricePerLiter: bill.dieselPricePerLiter ?? 0,
    // A deduction is recorded as a non-zero advance; a bill with no diesel at
    // all opens with the tick on, like a new bill.
    deductDiesel: (bill.dieselLiters ?? 0) === 0 || (bill.dieselAdvance ?? 0) > 0,
  };

  return (
    <div>
      <PageHeader title={`Edit ${bill.billNumber}`} backHref={`/bills/detail?id=${bill.id}`} />
      <div className="px-4 pb-6 md:px-8">
        <BillEditorForm
          key={formKey}
          options={options}
          mode="edit"
          billId={bill.id}
          isDirect={bill.isDirect}
          initial={initial}
          onReloadLatest={reloadLatest}
        />
      </div>
    </div>
  );
}
