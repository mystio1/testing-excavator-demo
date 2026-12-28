"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import useSWR from "swr";
import { FileText, Receipt } from "lucide-react";
import { apiFetch, swrFetcher } from "@/lib/api-client";
import { formatHours } from "@/lib/utils/hours";
import type { RecordedHours } from "@/lib/services/siteAnalysis";
import { useApiForm } from "@/lib/use-api-form";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/native-select";
import { formatCurrency } from "@/lib/utils/currency";
import { cn } from "@/lib/utils";
import { taxRows, type TaxOption } from "@/lib/tax";
import { defaultTaxId, previewTax, taxIdForServer } from "@/components/bill/tax-preview";
import { MeterFields, OtherToolsFields, billedTools, meterProblem, meterValue, type OtherToolRow } from "@/components/bill/other-tools";
import { otherToolsProblem } from "@/lib/direct-tools";
import { BillTaxFields } from "@/components/bill/tax-select";
import { fromPaise, lineAmountPaise, toPaise } from "@/components/bill/money-preview";
import { useIdempotencyKey } from "@/components/bill/use-idempotency-key";
import { CheckboxField, DEDUCT_DEFAULTS, DeductCheckbox, Field } from "@/components/bill/editor/form-parts";
import { DieselDeduction } from "@/components/bill/editor/diesel-fields";
import { DueAndRounding, roundPaise } from "@/components/bill/bill-extras";
import { SubmitBar } from "@/components/bill/editor/submit-bar";
import { QrChoice, qrDefault, type PaymentQrOptions } from "@/components/bill/qr-choice";
import { BillPreviewDialog } from "@/components/bill/bill-preview-dialog";
import { siteRateFor, sitesForCustomer, type SiteOption } from "@/components/bill/site-defaults";

import { todayLocal } from "@/lib/utils/dates";
type Excavator = {
  id: string;
  name: string;
  machineNumber: string | null;
};

type BankAccount = {
  id: string;
  label: string;
  isDefaultForGst: boolean;
  isDefaultForNonGst: boolean;
};

export function GenerateDirectBillForm({
  customerId,
  excavators,
  sites = [],
  bankAccounts,
  paymentQr,
  businessGstNumber,
  nextNonGstNumber,
  taxes,
  interState,
}: {
  customerId: string;
  excavators: Excavator[];
  /** The customer's sites; the first (ongoing) one's saved rates pre-fill Bucket / Breaker. */
  sites?: SiteOption[];
  bankAccounts: BankAccount[];
  paymentQr: PaymentQrOptions;
  businessGstNumber: string | null;
  nextNonGstNumber: string;
  taxes: TaxOption[];
  interState: boolean | null;
}) {
  const router = useRouter();
  // One key per submission: a retry after a timeout re-sends it, so the server
  // returns the original bill instead of creating a duplicate.
  const idem = useIdempotencyKey();
  const { error, pending, run } = useApiForm(async (body: Record<string, unknown>) => {
    const { bill } = await idem.submit((idempotencyKey) =>
      apiFetch<{ bill: { id: string } }>("/api/bills/direct", {
        method: "POST",
        body: JSON.stringify(body),
        idempotencyKey,
      }),
    );
    router.push(`/bills/detail?id=${bill.id}`);
  });

  // Machine and period drive the recorded-hours lookup, so they are controlled.
  const [initialDay] = useState(todayLocal);
  const [excavatorId, setExcavatorId] = useState("");
  const [fromDate, setFromDate] = useState(initialDay);
  const [toDate, setToDate] = useState(initialDay);
  const periodOk = !!excavatorId && !!fromDate && !!toDate && fromDate <= toDate;
  const { data: recorded, isLoading: recordedLoading } = useSWR<RecordedHours>(
    periodOk
      ? `/api/bills/direct/hours?${new URLSearchParams({ customerId, excavatorId, from: fromDate, to: toDate })}`
      : null,
    swrFetcher,
  );
  // Hours follow what Site Analysis recorded until the owner types their own (null = follow).
  const [bucketManual, setBucketManual] = useState<number | null>(null);
  const [breakerManual, setBreakerManual] = useState<number | null>(null);
  const bucketHours = bucketManual ?? recorded?.bucket ?? 0;
  const breakerHours = breakerManual ?? recorded?.breaker ?? 0;
  const setBucketHours = (v: number) => setBucketManual(v);
  const setBreakerHours = (v: number) => setBreakerManual(v);
  const site = sitesForCustomer(sites, customerId)[0];
  // Other tools (e.g. Chaining) work the same way: the recorded ones appear by themselves.
  const [otherManual, setOtherManual] = useState<OtherToolRow[] | null>(null);
  const [otherRates, setOtherRates] = useState<Record<string, string>>({});
  const otherRows: OtherToolRow[] =
    otherManual ??
    (recorded?.otherTools ?? []).map((t, key) => ({
      key,
      name: t.name,
      hours: String(t.hours),
      rate: otherRates[t.name.toLowerCase()] ?? String(siteRateFor(site, t.name) ?? ""),
    }));
  const changeOther = (rows: OtherToolRow[]) => {
    setOtherManual(rows);
    // Remembered, so another period does not ask for the same rate again.
    setOtherRates((r) => ({ ...r, ...Object.fromEntries(rows.map((x) => [x.name.trim().toLowerCase(), x.rate])) }));
  };
  const otherTools = billedTools(otherRows);
  const otherPaise = otherTools.reduce((s, t) => s + lineAmountPaise(t.hours, t.rate), 0);
  const [startMeterManual, setStartMeter] = useState<string | null>(null);
  const [endMeterManual, setEndMeter] = useState<string | null>(null);
  const startMeter = startMeterManual ?? String(recorded?.startMeter ?? "");
  const endMeter = endMeterManual ?? String(recorded?.endMeter ?? "");
  /** A new machine or period starts again from its recorded hours. */
  const followRecorded = () => {
    setBucketManual(null);
    setBreakerManual(null);
    setOtherManual(null);
    setStartMeter(null);
    setEndMeter(null);
  };
  const [bucketRate, setBucketRate] = useState(Number(site?.bucketRate) || 0);
  const [breakerRate, setBreakerRate] = useState(Number(site?.breakerRate) || 0);
  const formRef = useRef<HTMLFormElement>(null);
  const [preview, setPreview] = useState<null | Record<string, string>>(null);
  const [transportCharges, setTransportCharges] = useState(0);
  const [deductTransport, setDeductTransport] = useState(DEDUCT_DEFAULTS.deductTransport);
  const [dieselLitersText, setDieselLiters] = useState("");
  const [dieselRateText, setDieselRate] = useState("");
  const [deductDiesel, setDeductDiesel] = useState(true);
  const dieselLiters = Number(dieselLitersText) || 0;
  const dieselPricePerLiter = Number(dieselRateText) || 0;
  const [billType, setBillType] = useState<"GST" | "NON_GST">("NON_GST");
  const [taxId, setTaxId] = useState(() => defaultTaxId(taxes));
  const [manualNonGstNumber, setManualNonGstNumber] = useState(false);
  const [showCustomerPhone, setShowCustomerPhone] = useState(true);
  const [dueDate, setDueDate] = useState("");
  const [roundToRupee, setRoundToRupee] = useState(false);
  // Follows Settings for the bill type until the owner ticks or unticks it.
  const [qrChoice, setQrChoice] = useState<boolean>();
  const showQr = qrChoice ?? qrDefault(paymentQr, billType);

  const defaultBankId =
    bankAccounts.find((b) => (billType === "GST" ? b.isDefaultForGst : b.isDefaultForNonGst))?.id ?? "";

  // Preview of what the server will store, in exact integer paise (see money-preview.ts).
  const totals = (() => {
    const bucketAmount = lineAmountPaise(bucketHours, bucketRate);
    const breakerAmount = lineAmountPaise(breakerHours, breakerRate);
    const subtotal = bucketAmount + breakerAmount + otherPaise;
    const taxable = subtotal + (deductTransport ? 0 : toPaise(transportCharges));
    const { taxPaise: tax, lines: taxLines, problem: taxProblem } = previewTax(billType, [{ taxId, paise: taxable }], taxes, interState);
    const dieselAdvance = deductDiesel ? lineAmountPaise(dieselLiters, dieselPricePerLiter) : 0;
    const { total, roundOff } = roundPaise(taxable + tax - dieselAdvance - (deductTransport ? toPaise(transportCharges) : 0), roundToRupee);
    return {
      bucketAmount: fromPaise(bucketAmount),
      breakerAmount: fromPaise(breakerAmount),
      subtotal: fromPaise(subtotal),
      taxable: fromPaise(taxable),
      taxLines,
      taxProblem,
      dieselAdvance: fromPaise(dieselAdvance),
      roundOff: fromPaise(roundOff),
      total: fromPaise(total),
    };
  })();

  const taxLineRows = taxRows({ billType, taxLines: totals.taxLines });
  const today = todayLocal();
  const missingRate = (bucketHours > 0 && bucketRate <= 0) || (breakerHours > 0 && breakerRate <= 0);
  const nothingBillable = totals.taxable <= 0;
  const blocker = missingRate
    ? "Enter a rate for every tool with hours"
    : (otherToolsProblem(otherTools) ??
      (nothingBillable ? "Enter hours for a tool, or transport" : (meterProblem(startMeter, endMeter) ?? totals.taxProblem)));

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    await save(e.currentTarget, false);
  }

  async function save(form: HTMLFormElement, draft: boolean) {
    const fd = new FormData(form);
    await run({
      draft: draft || undefined,
      dueDate: dueDate || undefined,
      roundToRupee,
      customerId,
      excavatorId: fd.get("excavatorId"),
      billDate: fd.get("billDate"),
      fromDate: fd.get("fromDate"),
      toDate: fd.get("toDate"),
      bucketHours: bucketHours || 0,
      bucketRate: bucketRate || 0,
      breakerHours: breakerHours || 0,
      breakerRate: breakerRate || 0,
      otherTools,
      startMeter: meterValue(startMeter),
      endMeter: meterValue(endMeter),
      transportCharges: transportCharges || 0,
      deductTransport,
      dieselLiters: dieselLiters || 0,
      dieselPricePerLiter: dieselPricePerLiter || 0,
      deductDiesel,
      billType,
      billNumber: fd.get("billNumber") || undefined,
      taxId: billType === "GST" ? taxIdForServer(taxId) : undefined,
      buyerGstin: fd.get("buyerGstin") || undefined,
      bankAccountId: fd.get("bankAccountId") || undefined,
      showQr,
      notes: fd.get("notes") || undefined,
      showCustomerPhone,
    });
  }

  return (
    <form ref={formRef} onSubmit={onSubmit} className="flex flex-col gap-4">
      <Card>
        <CardContent className="@container flex flex-col gap-4">
          <h2 className="text-base font-semibold">Machine &amp; Period</h2>
          {excavators.length === 0 ? (
            <p className="text-sm text-muted-foreground">Add a machine first.</p>
          ) : (
            <Field label="Machine">
              {(id) => (
                <NativeSelect
                  id={id}
                  name="excavatorId"
                  required
                  value={excavatorId}
                  onChange={(e) => {
                    setExcavatorId(e.target.value);
                    followRecorded();
                  }}
                  className="h-11 min-w-0"
                >
                  <option value="" disabled>
                    Choose a machine
                  </option>
                  {excavators.map((e) => (
                    <option key={e.id} value={e.id}>
                      {e.name}
                      {e.machineNumber ? ` (${e.machineNumber})` : ""}
                    </option>
                  ))}
                </NativeSelect>
              )}
            </Field>
          )}
          <div className="grid grid-cols-1 gap-4 @min-[480px]:grid-cols-3">
            <Field label="Bill Date">
              {(id) => <Input id={id} name="billDate" type="date" defaultValue={today} required className="h-11 px-2" />}
            </Field>
            <Field label="From Date">
              {(id) => (
                <Input
                  id={id}
                  name="fromDate"
                  type="date"
                  value={fromDate}
                  max={toDate || undefined}
                  onChange={(e) => {
                    setFromDate(e.target.value);
                    followRecorded();
                  }}
                  required
                  className="h-11 px-2"
                />
              )}
            </Field>
            <Field label="To Date">
              {(id) => (
                <Input
                  id={id}
                  name="toDate"
                  type="date"
                  value={toDate}
                  min={fromDate || undefined}
                  onChange={(e) => {
                    setToDate(e.target.value);
                    followRecorded();
                  }}
                  required
                  className="h-11 px-2"
                />
              )}
            </Field>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardContent className="flex flex-col gap-4">
          <h2 className="text-base font-semibold">Tools &amp; Hours</h2>
          <RecordedHoursNote
            periodOk={periodOk}
            loading={recordedLoading}
            recorded={recorded}
            edited={[bucketManual, breakerManual, otherManual, startMeterManual, endMeterManual].some((v) => v !== null)}
            onUseRecorded={followRecorded}
          />
          <div className="grid grid-cols-2 gap-4">
            <Field label="Bucket Hours">
              {(id) => (
                <Input
                  id={id}
                  name="bucketHours"
                  type="number"
                  min="0"
                  step="0.1"
                  inputMode="decimal"
                  value={bucketHours || ""}
                  onChange={(e) => setBucketHours(Number(e.target.value) || 0)}
                  className="h-11"
                />
              )}
            </Field>
            <Field label="Bucket Rate / Hour">
              {(id) => (
                <Input
                  id={id}
                  name="bucketRate"
                  type="number"
                  min="0"
                  inputMode="decimal"
                  value={bucketRate || ""}
                  onChange={(e) => setBucketRate(Number(e.target.value) || 0)}
                  className="h-11"
                />
              )}
            </Field>
            <Field label="Breaker Hours">
              {(id) => (
                <Input
                  id={id}
                  name="breakerHours"
                  type="number"
                  min="0"
                  step="0.1"
                  inputMode="decimal"
                  value={breakerHours || ""}
                  onChange={(e) => setBreakerHours(Number(e.target.value) || 0)}
                  className="h-11"
                />
              )}
            </Field>
            <Field label="Breaker Rate / Hour">
              {(id) => (
                <Input
                  id={id}
                  name="breakerRate"
                  type="number"
                  min="0"
                  inputMode="decimal"
                  value={breakerRate || ""}
                  onChange={(e) => setBreakerRate(Number(e.target.value) || 0)}
                  className="h-11"
                />
              )}
            </Field>
          </div>
          <OtherToolsFields rows={otherRows} onChange={changeOther} />
          <MeterFields start={startMeter} end={endMeter} onStartChange={setStartMeter} onEndChange={setEndMeter} />
        </CardContent>
      </Card>

      <Card>
        <CardContent className="flex flex-col gap-4">
          <h2 className="text-base font-semibold">Transport &amp; Diesel</h2>
          <div className="flex flex-col">
            <Field label="Transport Charges (if applicable)">
              {(id) => (
                <Input
                  id={id}
                  name="transportCharges"
                  type="number"
                  min="0"
                  inputMode="decimal"
                  placeholder="Leave blank if not applicable"
                  value={transportCharges || ""}
                  onChange={(e) => setTransportCharges(Number(e.target.value) || 0)}
                  className="h-11"
                />
              )}
            </Field>
            <DeductCheckbox charge="transport" checked={deductTransport} onChange={setDeductTransport} />
          </div>
          <DieselDeduction
            liters={dieselLitersText}
            rate={dieselRateText}
            deduct={deductDiesel}
            advance={totals.dieselAdvance}
            onLitersChange={setDieselLiters}
            onRateChange={setDieselRate}
            onDeductChange={setDeductDiesel}
          />
        </CardContent>
      </Card>

      <Card>
        <CardContent className="flex flex-col gap-4">
          <h2 className="text-base font-semibold">Bill Type</h2>
          <div role="group" aria-label="Bill type" className="grid grid-cols-2 gap-2 rounded-xl bg-muted p-1">
            <button
              type="button"
              aria-pressed={billType === "NON_GST"}
              onClick={() => setBillType("NON_GST")}
              className={cn(
                "flex min-h-11 items-center justify-center gap-2 rounded-lg px-2 py-2.5 text-sm font-semibold outline-none transition-colors focus-visible:ring-3 focus-visible:ring-ring/50",
                billType === "NON_GST" ? "bg-card shadow-sm" : "text-foreground/70",
              )}
            >
              <Receipt aria-hidden className="size-4 shrink-0" /> Non-GST
            </button>
            <button
              type="button"
              aria-pressed={billType === "GST"}
              onClick={() => setBillType("GST")}
              className={cn(
                "flex min-h-11 items-center justify-center gap-2 rounded-lg px-2 py-2.5 text-sm font-semibold outline-none transition-colors focus-visible:ring-3 focus-visible:ring-ring/50",
                billType === "GST" ? "bg-card shadow-sm" : "text-foreground/70",
              )}
            >
              <FileText aria-hidden className="size-4 shrink-0" /> GST Bill
            </button>
          </div>

          {billType === "NON_GST" ? (
            <div className="flex flex-col gap-2">
              <CheckboxField checked={manualNonGstNumber} onChange={setManualNonGstNumber}>
                Enter bill number manually
              </CheckboxField>
              {manualNonGstNumber ? (
                <Field label="Bill Number">
                  {(id) => <Input id={id} name="billNumber" placeholder="e.g. NG-0059" required className="h-11" />}
                </Field>
              ) : (
                <p className="text-sm text-muted-foreground">
                  Next bill number: <span className="font-semibold text-foreground">{nextNonGstNumber}</span>
                </p>
              )}
            </div>
          ) : (
            <div className="@container flex flex-col gap-4 rounded-xl border border-dashed p-3">
              <Field label="GST Bill Number (Optional)">
                {(id) => <Input id={id} name="billNumber" placeholder="Given automatically" className="h-11" />}
              </Field>
              <BillTaxFields
                label="Tax"
                value={taxId}
                onChange={setTaxId}
                taxes={taxes}
                rows={taxLineRows}
                problem={totals.taxProblem}
              />
              <div className="grid grid-cols-1 gap-4 @min-[420px]:grid-cols-2">
                <Field label="Seller GSTIN">
                  {(id) => <Input id={id} value={businessGstNumber ?? "Set in Settings"} disabled className="h-11" />}
                </Field>
                <Field label="Buyer GSTIN (Optional)">
                  {(id) => <Input id={id} name="buyerGstin" autoCapitalize="characters" className="h-11" />}
                </Field>
              </div>
            </div>
          )}

          <DueAndRounding dueDate={dueDate} onDueDate={setDueDate} round={roundToRupee} onRound={setRoundToRupee} />

          {bankAccounts.length > 0 && (
            <Field label="Bank Account to Print on Bill">
              {(id) => (
                <NativeSelect id={id} name="bankAccountId" defaultValue={defaultBankId} className="h-11 min-w-0">
                  <option value="">None</option>
                  {bankAccounts.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.label}
                    </option>
                  ))}
                </NativeSelect>
              )}
            </Field>
          )}

          <QrChoice saved={paymentQr.saved} checked={showQr} onChange={setQrChoice} />

          <CheckboxField checked={showCustomerPhone} onChange={setShowCustomerPhone}>
            Show customer&rsquo;s phone number on bill
          </CheckboxField>

          <Field label="Notes (Optional)">{(id) => <Input id={id} name="notes" className="h-11" />}</Field>
        </CardContent>
      </Card>

      <Card>
        <CardContent>
          <h2 className="mb-2 text-base font-semibold">Review Amount</h2>
          <dl className="flex flex-col gap-1.5 text-sm">
            {bucketHours > 0 && (
              <div className="flex justify-between gap-3 text-muted-foreground">
                <dt>Bucket Hours ({bucketHours} hrs)</dt>
                <dd className="shrink-0 tabular-nums">{formatCurrency(totals.bucketAmount)}</dd>
              </div>
            )}
            {breakerHours > 0 && (
              <div className="flex justify-between gap-3 text-muted-foreground">
                <dt>Breaker Hours ({breakerHours} hrs)</dt>
                <dd className="shrink-0 tabular-nums">{formatCurrency(totals.breakerAmount)}</dd>
              </div>
            )}
            {otherTools.map((t) => (
              <div key={t.name} className="flex justify-between gap-3 text-muted-foreground">
                <dt>
                  {t.name} Hours ({t.hours} hrs)
                </dt>
                <dd className="shrink-0 tabular-nums">{formatCurrency(fromPaise(lineAmountPaise(t.hours, t.rate)))}</dd>
              </div>
            ))}
            {transportCharges > 0 && !deductTransport && (
              <div className="flex justify-between gap-3 text-muted-foreground">
                <dt>Transport</dt>
                <dd className="shrink-0 tabular-nums">{formatCurrency(transportCharges)}</dd>
              </div>
            )}
            {taxLineRows.map((t) => (
              <div key={t.label} className="flex justify-between gap-3 text-muted-foreground">
                <dt>{t.label}</dt>
                <dd className="shrink-0 tabular-nums">{formatCurrency(t.amount)}</dd>
              </div>
            ))}
            {totals.dieselAdvance > 0 && (
              <div className="flex justify-between gap-3 text-muted-foreground">
                <dt>Diesel Advance</dt>
                <dd className="shrink-0 tabular-nums">-{formatCurrency(totals.dieselAdvance)}</dd>
              </div>
            )}
            {transportCharges > 0 && deductTransport && (
              <div className="flex justify-between gap-3 text-muted-foreground">
                <dt>Transport (deducted)</dt>
                <dd className="shrink-0 tabular-nums">-{formatCurrency(transportCharges)}</dd>
              </div>
            )}
            {totals.roundOff !== 0 && (
              <div className="flex justify-between gap-3 text-muted-foreground">
                <dt>Round off</dt>
                <dd className="shrink-0 tabular-nums">{formatCurrency(totals.roundOff)}</dd>
              </div>
            )}
            <div className="mt-2 flex justify-between gap-3 border-t pt-2 text-lg font-bold">
              <dt>Total</dt>
              <dd className="tabular-nums">{formatCurrency(totals.total)}</dd>
            </div>
          </dl>
        </CardContent>
      </Card>

      <SubmitBar
        mode="create"
        pending={pending}
        onSaveDraft={() => {
          if (formRef.current?.reportValidity()) void save(formRef.current, true);
        }}
        blocker={blocker}
        error={error}
        total={totals.total}
        idleLabel="Generate Bill"
        pendingLabel="Generating..."
        onPreview={() => {
          const form = formRef.current;
          if (!form || !form.reportValidity()) return;
          setPreview(Object.fromEntries([...new FormData(form).entries()].map(([k, v]) => [k, String(v)])));
        }}
      />

      <BillPreviewDialog
        open={preview !== null}
        onOpenChange={(open) => !open && setPreview(null)}
        customerId={customerId}
        bankAccountId={preview?.bankAccountId ?? ""}
        showQr={showQr}
        pending={pending}
        blocker={blocker}
        onGenerate={() => {
          setPreview(null);
          formRef.current?.requestSubmit();
        }}
        bill={(() => {
          const ex = excavators.find((e) => e.id === preview?.excavatorId);
          const day = (v: string | undefined) => new Date(`${v || today}T00:00:00`);
          return {
            billNumber: billType === "NON_GST" && !manualNonGstNumber ? nextNonGstNumber : (preview?.billNumber ?? ""),
            billType,
            billDate: day(preview?.billDate),
            showCustomerPhone,
            buyerGstin: preview?.buyerGstin || null,
            items: [],
            subtotal: totals.subtotal,
            dueDate: dueDate ? day(dueDate) : null,
            roundOff: totals.roundOff,
            transportCharges,
            deductTransport,
            fuelCharges: 0,
            extraCharges: 0,
            bucketCharge: 0,
            breakerCharge: 0,
            discount: 0,
            taxLines: billType === "GST" ? totals.taxLines : null,
            totalAmount: totals.total,
            notes: preview?.notes || null,
            isDirect: true,
            excavatorName: ex?.name ?? null,
            machineNumber: ex?.machineNumber ?? null,
            fromDate: day(preview?.fromDate),
            toDate: day(preview?.toDate),
            bucketHours,
            bucketRate,
            breakerHours,
            breakerRate,
            otherTools,
            startMeter: meterValue(startMeter),
            endMeter: meterValue(endMeter),
            dieselLiters,
            dieselPricePerLiter,
            dieselAdvance: totals.dieselAdvance,
          };
        })()}
      />
    </form>
  );
}

/** Where the hours came from: Site Analysis' record of this machine, customer and period. */
function RecordedHoursNote({
  periodOk,
  loading,
  recorded,
  edited,
  onUseRecorded,
}: {
  periodOk: boolean;
  loading: boolean;
  recorded: RecordedHours | undefined;
  edited: boolean;
  onUseRecorded: () => void;
}) {
  if (!periodOk) {
    return <p className="-mt-2 text-xs text-muted-foreground">Pick the machine and dates to fill in the hours recorded in Site Analysis.</p>;
  }
  if (loading || !recorded) return <p className="-mt-2 text-xs text-muted-foreground">Checking recorded hours…</p>;
  const has = recorded.bucket > 0 || recorded.breaker > 0 || recorded.otherTools.length > 0;
  const unnamed = Math.round((recorded.other - recorded.otherTools.reduce((s, t) => s + t.hours, 0)) * 100) / 100;
  return (
    <div className="-mt-2 flex flex-col gap-1 rounded-lg border border-info/30 bg-info/5 px-3 py-2 text-xs">
      {has ? (
        <p>
          <span className="font-semibold">From Site Analysis</span>
          {recorded.sites.length > 0 && <> ({recorded.sites.join(", ")})</>}: Bucket {formatHours(recorded.bucket)} · Breaker{" "}
          {formatHours(recorded.breaker)}
          {recorded.otherTools.map((t) => ` · ${t.name} ${formatHours(t.hours)}`).join("")} over {recorded.days} day{recorded.days === 1 ? "" : "s"}, not billed yet.
        </p>
      ) : (
        <p>No unbilled work recorded for this machine and customer in these dates — enter the hours.</p>
      )}
      {unnamed > 0 && (
        <p className="text-muted-foreground">{formatHours(unnamed)} recorded without a tool is not included.</p>
      )}
      {recorded.billed > 0 && (
        <p className="text-muted-foreground">{formatHours(recorded.billed)} in these dates is already on a bill, so it is left out.</p>
      )}
      {edited && has && (
        <button type="button" onClick={onUseRecorded} className="self-start font-semibold text-primary-text underline">
          Use recorded hours
        </button>
      )}
    </div>
  );
}
