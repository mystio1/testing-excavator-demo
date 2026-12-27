"use client";

import { useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import useSWR, { mutate } from "swr";
import type { QuotationDetail } from "@/lib/services/quotations";
import { apiFetch, swrFetcher } from "@/lib/api-client";
import { isInterState } from "@/lib/indian-states";
import type { Plain } from "@/lib/plain";
import { savedTaxValue, taxRows, type TaxOption } from "@/lib/tax";
import { useApiForm } from "@/lib/use-api-form";
import { formatCurrency } from "@/lib/utils/currency";
import { todayLocal } from "@/lib/utils/dates";
import { CustomItemsFields, DueAndRounding, customPaise, customParts, customPayload, customProblem, customRow, customRowsFrom, roundPaise } from "@/components/bill/bill-extras";
import { BillHeader } from "@/components/bill/editor/bill-header";
import { ChoiceChip, Field, MoneyField } from "@/components/bill/editor/form-parts";
import { SubmitBar } from "@/components/bill/editor/submit-bar";
import type { BillFormOptions } from "@/components/bill/editor/types";
import { fromPaise, toPaise } from "@/components/bill/money-preview";
import { defaultTaxId, optionsForEdit, previewTax, taxIdForServer } from "@/components/bill/tax-preview";
import { BillTaxFields } from "@/components/bill/tax-select";
import { useIdempotencyKey } from "@/components/bill/use-idempotency-key";
import { PageHeader } from "@/components/page-header";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import Loading from "../../../loading";

type Quotation = Plain<QuotationDetail>;
const day = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : "");

/** New quotation, or with ?id= an existing one. */
export default function EditQuotationPage() {
  const id = useSearchParams().get("id");
  const { data: options } = useSWR<BillFormOptions>("/api/bills/new/summary", swrFetcher);
  const { data } = useSWR<{ quotation: Quotation }>(id ? `/api/quotations/${id}` : null, swrFetcher);
  if (!options || (id && !data)) return <Loading />;
  const quotation = data?.quotation;
  return (
    <div>
      <PageHeader title={quotation ? `Edit ${quotation.number}` : "New Quotation"} backHref={quotation ? `/bills/quotations/detail?id=${quotation.id}` : "/bills/quotations"} />
      <div className="px-4 pb-6 md:px-8">
        <QuotationForm options={options} quotation={quotation} />
      </div>
    </div>
  );
}

function QuotationForm({ options, quotation: q }: { options: BillFormOptions; quotation?: Quotation }) {
  const router = useRouter();
  const idem = useIdempotencyKey();
  // The version being edited, fixed for the life of the form.
  const [version] = useState(q?.version);
  const [taxes] = useState<TaxOption[]>(() => {
    const saved = new Map<string, TaxOption>();
    for (const i of q?.items ?? []) if (i.tax) saved.set(savedTaxValue(i.tax), { ...i.tax, value: savedTaxValue(i.tax) });
    return optionsForEdit([...saved.values()], options.taxes);
  });
  const [customerId, setCustomer] = useState(q?.customerId ?? "");
  const [date, setDate] = useState(q ? day(q.date) : todayLocal());
  const [validUntil, setValidUntil] = useState(day(q?.validUntil ?? null));
  const [siteName, setSiteName] = useState(q?.siteName ?? "");
  const [kind, setKind] = useState(q?.kind === "TRANSPORT" ? "TRANSPORT" : "EXCAVATOR");
  const [isGst, setGst] = useState(q?.billType === "GST");
  const [taxId, setTaxId] = useState(() => defaultTaxId(taxes));
  const [rows, setRows] = useState(() =>
    q ? customRowsFrom(q.items, (t) => (q.billType === "GST" ? (t ? savedTaxValue(t) : "NONE") : undefined)) : [customRow(1, { unit: "hour" })],
  );
  const [discount, setDiscount] = useState(String(q?.discount || ""));
  const [round, setRound] = useState(q?.roundToRupee ?? false);
  const [notes, setNotes] = useState(q?.notes ?? "");

  const billType = isGst ? "GST" : "NON_GST";
  const interState = isInterState(options.businessState, options.customers.find((c) => c.id === customerId)?.state);
  const subtotal = customPaise(rows);
  const off = toPaise(Number(discount) || 0);
  const parts = customParts(rows, taxId);
  // The server taxes the discount with the first item's tax.
  if (off) parts.push({ taxId: parts[0]?.taxId ?? taxId, paise: -off });
  const tax = previewTax(billType, parts, taxes, interState);
  const { total, roundOff } = roundPaise(subtotal - off + tax.taxPaise, round);
  const lines = [
    { label: "Items", amount: fromPaise(subtotal) },
    ...(off ? [{ label: "Discount", amount: -fromPaise(off) }] : []),
    ...taxRows({ billType, taxLines: tax.lines }),
    ...(roundOff ? [{ label: "Round off", amount: fromPaise(roundOff) }] : []),
  ];
  const used = new Set(rows.map((r) => r.taxId ?? taxId));

  const { error, pending, run } = useApiForm(async (body: Record<string, unknown>) => {
    const { id } = q
      ? await apiFetch<{ id: string }>(`/api/quotations/${q.id}`, { method: "PATCH", body: JSON.stringify({ ...body, expectedVersion: version }) })
      : await idem.submit((idempotencyKey) => apiFetch<{ id: string }>("/api/quotations", { method: "POST", body: JSON.stringify(body), idempotencyKey }));
    await mutate((k) => typeof k === "string" && k.startsWith("/api/quotations"));
    router.push(`/bills/quotations/detail?id=${id}`);
  });

  const blocker = !customerId
    ? "Choose a customer"
    : rows.length === 0
      ? "Add at least one item"
      : (customProblem(rows) ?? (validUntil && validUntil < date ? "The quotation can't expire before its date" : tax.problem));

  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        void run({
          customerId,
          kind,
          siteName: siteName.trim(),
          date,
          validUntil: validUntil || null,
          billType,
          taxId: isGst ? taxIdForServer(taxId) : undefined,
          items: customPayload(rows, isGst, taxId),
          discount: Number(discount) || 0,
          roundToRupee: round,
          notes: notes.trim(),
        });
      }}
    >
      <BillHeader customers={options.customers} customerId={customerId} billDate={date} onCustomerChange={setCustomer} onDateChange={setDate} dateLabel="Quotation Date" />
      <Card>
        <CardContent className="flex flex-col gap-4">
          <div role="group" aria-label="Kind of work" className="grid grid-cols-2 gap-2">
            <ChoiceChip selected={kind === "EXCAVATOR"} onClick={() => setKind("EXCAVATOR")}>
              Machine work
            </ChoiceChip>
            <ChoiceChip selected={kind === "TRANSPORT"} onClick={() => setKind("TRANSPORT")}>
              Transport trips
            </ChoiceChip>
          </div>
          <Field label="Site (Optional)">{(id) => <Input id={id} value={siteName} maxLength={200} onChange={(e) => setSiteName(e.target.value)} className="h-11" />}</Field>
          <Field label="Valid Until (Optional)">{(id) => <Input id={id} type="date" value={validUntil} min={date} onChange={(e) => setValidUntil(e.target.value)} className="h-11 px-2" />}</Field>
        </CardContent>
      </Card>
      <CustomItemsFields rows={rows} onChange={setRows} trips={kind === "TRANSPORT"} title={kind === "TRANSPORT" ? "Trips" : "Items"} tax={isGst ? { taxes, fallback: taxId } : null} />
      <Card>
        <CardContent className="flex flex-col gap-4">
          <h2 className="text-base font-semibold">Tax and Total</h2>
          <div role="group" aria-label="Tax" className="grid grid-cols-2 gap-2">
            <ChoiceChip selected={!isGst} onClick={() => setGst(false)}>
              Without GST
            </ChoiceChip>
            <ChoiceChip selected={isGst} onClick={() => setGst(true)}>
              With GST
            </ChoiceChip>
          </div>
          {isGst && (
            <BillTaxFields
              label="Tax for all items"
              value={used.size > 1 ? null : ([...used][0] ?? taxId)}
              onChange={(v) => {
                setTaxId(v);
                setRows(rows.map((r) => ({ ...r, taxId: undefined })));
              }}
              taxes={taxes}
              rows={[]}
              problem={tax.problem}
            />
          )}
          <MoneyField label="Discount" value={discount} onChange={setDiscount} />
          <DueAndRounding round={round} onRound={setRound} />
          <Field label="Notes (Optional)">{(id) => <Textarea id={id} value={notes} maxLength={2000} rows={3} onChange={(e) => setNotes(e.target.value)} />}</Field>
          <dl className="flex flex-col gap-1.5 text-sm">
            {lines.map((l) => (
              <div key={l.label} className="flex justify-between gap-3 text-muted-foreground">
                <dt>{l.label}</dt>
                <dd className="shrink-0 tabular-nums">{formatCurrency(l.amount)}</dd>
              </div>
            ))}
            <div className="mt-2 flex justify-between gap-3 border-t pt-2 text-lg font-bold">
              <dt>Total</dt>
              <dd className="tabular-nums">{formatCurrency(fromPaise(total))}</dd>
            </div>
          </dl>
        </CardContent>
      </Card>
      <SubmitBar mode={q ? "edit" : "create"} pending={pending} blocker={blocker} error={error} total={fromPaise(total)} idleLabel="Save Quotation" />
    </form>
  );
}
