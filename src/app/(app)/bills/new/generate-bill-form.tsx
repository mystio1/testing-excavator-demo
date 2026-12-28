"use client";

import { useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { FileText, Receipt } from "lucide-react";
import { apiFetch } from "@/lib/api-client";
import { useApiForm } from "@/lib/use-api-form";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/native-select";
import { formatCurrency } from "@/lib/utils/currency";
import { formatDate } from "@/lib/utils/dates";
import { cn } from "@/lib/utils";
import { taxRows, type TaxOption } from "@/lib/tax";
import { defaultTaxId, previewTax, taxIdForServer, taxNameOf } from "@/components/bill/tax-preview";
import { BillTaxFields, TaxSelect } from "@/components/bill/tax-select";
import { fromPaise, lineAmountPaise, toPaise } from "@/components/bill/money-preview";
import { useIdempotencyKey } from "@/components/bill/use-idempotency-key";
import { CheckboxField, DEDUCT_DEFAULTS, DeductCheckbox, Field } from "@/components/bill/editor/form-parts";
import { CustomItemsFields, DueAndRounding, customPaise, customParts, customPayload, customPreview, customProblem, roundPaise, type CustomRow } from "@/components/bill/bill-extras";
import { SubmitBar } from "@/components/bill/editor/submit-bar";
import { DieselDeduction } from "@/components/bill/editor/diesel-fields";
import { QrChoice, qrDefault, type PaymentQrOptions } from "@/components/bill/qr-choice";
import { BillPreviewDialog } from "@/components/bill/bill-preview-dialog";
import { todayLocal } from "@/lib/utils/dates";
import type { ToolRates } from "@/lib/attachments";
import { siteRateFor } from "@/components/bill/site-defaults";
type Session = {
  id: string;
  excavatorName: string;
  machineNumber: string | null;
  siteId: string;
  siteName: string;
  bucketRate: number;
  breakerRate: number;
  toolRates?: ToolRates;
  attachment: string | null;
  startDate: string;
  endDate: string;
  totalHours: number;
  /** Hours really worked, when the machine's minimum raised totalHours. */
  workedHours?: number | null;
  overtimeHours?: number;
  signed?: boolean;
  /** The machine's own rate per tool, used when the site has none. */
  machineRates?: Record<string, number>;
  dieselLiters: number;
};

type BankAccount = {
  id: string;
  label: string;
  isDefaultForGst: boolean;
  isDefaultForNonGst: boolean;
};

export function GenerateBillForm({
  customerId,
  sessions,
  bankAccounts,
  paymentQr,
  businessGstNumber,
  nextNonGstNumber,
  taxes,
  interState,
}: {
  customerId: string;
  sessions: Session[];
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
      apiFetch<{ bill: { id: string } }>("/api/bills", {
        method: "POST",
        body: JSON.stringify(body),
        idempotencyKey,
      }),
    );
    router.push(`/bills/detail?id=${bill.id}`);
  });

  const [selected, setSelected] = useState<Record<string, boolean>>(
    Object.fromEntries(sessions.map((s) => [s.id, true])),
  );
  const [siteName, setSiteName] = useState(new Set(sessions.map(s => s.siteId)).size === 1 ? sessions[0].siteName : "");
  const [tools, setTools] = useState<Record<string, string>>({});
  const [rates, setRates] = useState<Record<string, string>>({});
  const [transportCharges, setTransportCharges] = useState(0);
  const [fuelCharges, setFuelCharges] = useState(0);
  const [extraCharges, setExtraCharges] = useState(0);
  const formRef = useRef<HTMLFormElement>(null);
  const [preview, setPreview] = useState<null | {
    billDate: string;
    billNumber: string;
    buyerGstin: string;
    notes: string;
    bankAccountId: string;
  }>(null);
  const [deduct, setDeduct] = useState(DEDUCT_DEFAULTS);
  const [discount, setDiscount] = useState(0);
  const [custom, setCustom] = useState<CustomRow[]>([]);
  const [dueDate, setDueDate] = useState("");
  const [roundToRupee, setRoundToRupee] = useState(false);
  const [dieselRate, setDieselRate] = useState("");
  const [deductDiesel, setDeductDiesel] = useState(true);
  const [billType, setBillType] = useState<"GST" | "NON_GST">("NON_GST");
  // Tax of every line, unless a site + tool group has its own; charges follow the first line.
  const [taxId, setTaxId] = useState(() => defaultTaxId(taxes));
  const [groupTaxes, setGroupTaxes] = useState<Record<string, string>>({});
  const [chargesTax, setChargesTax] = useState<string>();
  const [manualNonGstNumber, setManualNonGstNumber] = useState(false);
  const [showCustomerPhone, setShowCustomerPhone] = useState(true);
  // Follows Settings for the bill type until the owner ticks or unticks it.
  const [qrChoice, setQrChoice] = useState<boolean>();
  const showQr = qrChoice ?? qrDefault(paymentQr, billType);

  const defaultBankId =
    bankAccounts.find((b) => (billType === "GST" ? b.isDefaultForGst : b.isDefaultForNonGst))?.id ?? "";

  const selectedSessions = useMemo(() => sessions.filter(s => selected[s.id]).map(s => {
    const attachment = s.attachment?.trim() || tools[s.id] || "";
    const saved = siteRateFor(s, attachment) ?? 0;
    const own = Object.entries(s.machineRates ?? {}).find(([tool]) => tool.toLowerCase() === attachment.toLowerCase())?.[1] ?? 0;
    const group = JSON.stringify([s.siteId, attachment, saved]);
    return { ...s, attachment, group, ratePerHour: Number(rates[group] ?? (saved || own)) || 0, taxId: groupTaxes[group] ?? taxId };
  }), [sessions, selected, tools, rates, groupTaxes, taxId]);
  const usedTaxes = new Set([...selectedSessions, ...custom.map((r) => ({ taxId: r.taxId ?? taxId }))].map((s) => s.taxId));
  const commonTax = usedTaxes.size > 1 ? null : ([...usedTaxes][0] ?? taxId);
  const chargesTaxValue = chargesTax ?? selectedSessions[0]?.taxId ?? taxId;
  // Each charge is added to the bill, or (ticked) taken off its total after tax.
  const chargeLines = [
    { label: "Transport", paise: toPaise(transportCharges), deduct: deduct.deductTransport },
    { label: "Fuel", paise: toPaise(fuelCharges), deduct: deduct.deductFuel },
    { label: "Extra", paise: toPaise(extraCharges), deduct: deduct.deductExtra },
  ].filter((c) => c.paise !== 0);
  const deductions = chargeLines.filter((c) => c.deduct);
  const addedPaise = chargeLines.reduce((s, c) => s + (c.deduct ? 0 : c.paise), 0);
  const deductedPaise = deductions.reduce((s, c) => s + c.paise, 0);
  const hasCharges = addedPaise !== 0 || toPaise(discount) !== 0;
  const groups = new Map<string, { row: typeof selectedSessions[number]; hours: number }>();
  for (const row of selectedSessions) {
    if (!row.attachment) continue;
    const group = groups.get(row.group) ?? { row, hours: 0 };
    group.hours += toPaise(row.totalHours);
    groups.set(row.group, group);
  }
  // Hours are summed in hundredths so 8.1 + 8.2 reads 16.3, not 16.299999999999997.
  const totalHours = fromPaise(selectedSessions.reduce((sum, s) => sum + toPaise(s.totalHours), 0));
  // Diesel already recorded against the selected work — the owner only prices it.
  const dieselLiters = fromPaise(selectedSessions.reduce((sum, s) => sum + toPaise(s.dieselLiters), 0));

  // Preview of what the server will store: each line is hours × rate rounded to
  // paise and the lines are summed (exact integer paise, see money-preview.ts).
  const totals = (() => {
    const machine = selectedSessions.reduce((sum, s) => sum + lineAmountPaise(s.totalHours, s.ratePerHour), 0);
    const subtotal = machine + customPaise(custom);
    const taxable = subtotal + addedPaise - toPaise(discount);
    const parts = [...selectedSessions.map((s) => ({ taxId: s.taxId, paise: lineAmountPaise(s.totalHours, s.ratePerHour) })), ...customParts(custom, taxId)];
    if (hasCharges) parts.push({ taxId: chargesTaxValue, paise: taxable - subtotal });
    const { taxPaise: tax, lines: taxLines, problem: taxProblem } = previewTax(billType, parts, taxes, interState);
    // Diesel the customer supplied is an advance, so it comes off after tax.
    const dieselAdvance = deductDiesel ? lineAmountPaise(dieselLiters, Number(dieselRate) || 0) : 0;
    const { total, roundOff } = roundPaise(taxable + tax - dieselAdvance - deductedPaise, roundToRupee);
    return {
      machine: fromPaise(machine),
      custom: fromPaise(subtotal - machine),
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
  const blocker = selectedSessions.length === 0 ? "Select at least one work record" : (customProblem(custom) ?? totals.taxProblem);
  const overtimeHours = fromPaise(selectedSessions.reduce((sum, s) => sum + toPaise(s.overtimeHours ?? 0), 0));

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    await save(e.currentTarget, false);
  }

  async function save(form: HTMLFormElement, draft: boolean) {
    const fd = new FormData(form);
    await run({
      draft: draft || undefined,
      customItems: customPayload(custom, billType === "GST", taxId),
      dueDate: dueDate || undefined,
      roundToRupee,
      customerId,
      workSessionIds: fd.getAll("workSessionIds"),
      billDate: fd.get("billDate"),
      sessionPrices: Object.fromEntries(selectedSessions.map(s => [s.id, { attachment: s.attachment, ratePerHour: s.ratePerHour, taxId: billType === "GST" ? taxIdForServer(s.taxId) : undefined }])),
      transportCharges: Number(fd.get("transportCharges")) || 0,
      fuelCharges: Number(fd.get("fuelCharges")) || 0,
      extraCharges: Number(fd.get("extraCharges")) || 0,
      ...deduct,
      siteName: siteName.trim() || undefined,
      discount: Number(fd.get("discount")) || 0,
      dieselLiters,
      dieselPricePerLiter: Number(dieselRate) || 0,
      deductDiesel,
      billType,
      billNumber: fd.get("billNumber") || undefined,
      chargesTaxId: billType === "GST" && hasCharges ? taxIdForServer(chargesTaxValue) : undefined,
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
        <CardContent className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
            <h2 className="text-base font-semibold">Select Work Records</h2>
            {sessions.length > 0 && (
              <div className="flex gap-1 text-sm font-semibold text-amber-800 dark:text-primary">
                <button
                  type="button"
                  onClick={() => setSelected(Object.fromEntries(sessions.map((s) => [s.id, true])))}
                  disabled={selectedSessions.length === sessions.length}
                  className="min-h-11 rounded-lg px-2 outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50"
                >
                  Select All
                </button>
                <button
                  type="button"
                  onClick={() => setSelected({})}
                  disabled={selectedSessions.length === 0}
                  className="min-h-11 rounded-lg px-2 outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50"
                >
                  Deselect All
                </button>
              </div>
            )}
          </div>
          {sessions.length === 0 && (
            <p className="text-sm text-muted-foreground">
              No completed, unbilled work found for this customer yet.
            </p>
          )}
          {sessions.map((s) => (
            <label
              key={s.id}
              className="flex min-h-11 cursor-pointer items-start gap-3 rounded-lg border p-3 text-sm has-[:checked]:border-primary has-[:checked]:bg-accent/40"
            >
              <input
                type="checkbox"
                name="workSessionIds"
                value={s.id}
                checked={!!selected[s.id]}
                onChange={(e) => setSelected((prev) => ({ ...prev, [s.id]: e.target.checked }))}
                className="mt-0.5 size-5 shrink-0"
              />
              <span className="min-w-0 flex-1 break-words">
                <span className="block font-semibold">
                  {s.excavatorName}
                  {s.machineNumber ? ` (${s.machineNumber})` : ""}
                </span>
                <span className="block text-muted-foreground">
                  {s.siteName} · {s.attachment || tools[s.id] || "Select tool"} · {formatDate(new Date(s.startDate))} – {formatDate(new Date(s.endDate))}
                </span>
              </span>
              <span className="shrink-0 text-right">
                <span className="block font-semibold whitespace-nowrap">{s.totalHours} hrs</span>
                {s.workedHours != null && <span className="block text-xs text-muted-foreground">worked {s.workedHours}, minimum applied</span>}
                {s.signed && <span className="block text-xs font-semibold text-emerald-700 dark:text-working">Signed</span>}
              </span>
            </label>
          ))}
        </CardContent>
      </Card>

      <Card>
        <CardContent className="flex flex-col gap-4">
          <h2 className="text-base font-semibold">Rate &amp; Charges</h2>
          <div className="@container">
            <div className="grid grid-cols-2 gap-x-3 gap-y-4">
              {selectedSessions.filter(s => !s.attachment?.trim() || tools[s.id] !== undefined).map(s => (
                <Field key={s.id} label={`Tool - ${s.excavatorName}, ${formatDate(new Date(s.startDate))}, ${s.totalHours} hrs`} className="col-span-2">
                  {id => <NativeSelect id={id} required value={tools[s.id] ?? ""}
                    onChange={e => setTools({ ...tools, [s.id]: e.target.value })}>
                    <option value="">Select tool</option>
                    <option>Bucket</option><option>Breaker</option><option>Chaining</option><option>Other</option>
                  </NativeSelect>}
                </Field>
              ))}
              {Array.from(groups.values(), ({ row, hours }) => (
                <div key={row.group} className="col-span-2 flex flex-col gap-2 sm:flex-row sm:items-end">
                <Field className="flex-1"
                  label={`${row.siteName} / ${row.attachment} - ${fromPaise(hours)} hrs - Rate per hour`}>
                  {id => <Input id={id} type="number" required min="0.01" step="0.01" inputMode="decimal"
                    value={rates[row.group] ?? (row.ratePerHour || "")}
                    onChange={e => setRates({ ...rates, [row.group]: e.target.value })} />}
                </Field>
                {billType === "GST" && (
                  <Field label="Tax" className="sm:w-44">
                    {id => <TaxSelect id={id} label={`Tax, ${row.siteName} ${row.attachment}`} value={row.taxId} taxes={taxes}
                      onChange={v => setGroupTaxes({ ...groupTaxes, [row.group]: v })} />}
                  </Field>
                )}
                </div>
              ))}
              <Field label="Site Name on Bill" className="col-span-2">
                {(id) => (
                  <Input
                    id={id}
                    value={siteName}
                    onChange={(e) => setSiteName(e.target.value)}
                    placeholder="Each work record's own site"
                    className="h-11"
                  />
                )}
              </Field>
              <Field label="Bill Date" className="col-span-2 justify-start @min-[302px]:col-span-1">
                {(id) => <Input id={id} name="billDate" type="date" defaultValue={today} required className="h-11 px-2" />}
              </Field>
              <div className="flex min-w-0 flex-col">
                <Field label="Transport Charges">
                  {(id) => (
                    <Input
                      id={id}
                      name="transportCharges"
                      type="number"
                      min="0"
                      inputMode="decimal"
                      value={transportCharges || ""}
                      onChange={(e) => setTransportCharges(Number(e.target.value) || 0)}
                      className="h-11"
                    />
                  )}
                </Field>
                <DeductCheckbox
                  charge="transport"
                  checked={deduct.deductTransport}
                  onChange={(v) => setDeduct({ ...deduct, deductTransport: v })}
                />
              </div>
              <div className="flex min-w-0 flex-col">
                <Field label="Fuel Charges">
                  {(id) => (
                    <Input
                      id={id}
                      name="fuelCharges"
                      type="number"
                      min="0"
                      inputMode="decimal"
                      value={fuelCharges || ""}
                      onChange={(e) => setFuelCharges(Number(e.target.value) || 0)}
                      className="h-11"
                    />
                  )}
                </Field>
                <DeductCheckbox
                  charge="fuel"
                  checked={deduct.deductFuel}
                  onChange={(v) => setDeduct({ ...deduct, deductFuel: v })}
                />
              </div>
              <div className="flex min-w-0 flex-col">
                <Field label="Extra Charges">
                  {(id) => (
                    <Input
                      id={id}
                      name="extraCharges"
                      type="number"
                      min="0"
                      inputMode="decimal"
                      value={extraCharges || ""}
                      onChange={(e) => setExtraCharges(Number(e.target.value) || 0)}
                      className="h-11"
                    />
                  )}
                </Field>
                <DeductCheckbox
                  charge="extra"
                  checked={deduct.deductExtra}
                  onChange={(v) => setDeduct({ ...deduct, deductExtra: v })}
                />
              </div>
              <Field label="Discount" className="justify-start">
                {(id) => (
                  <Input
                    id={id}
                    name="discount"
                    type="number"
                    min="0"
                    inputMode="decimal"
                    value={discount || ""}
                    onChange={(e) => setDiscount(Number(e.target.value) || 0)}
                    className="h-11"
                  />
                )}
              </Field>
            </div>
          </div>
        </CardContent>
      </Card>

      <CustomItemsFields
        rows={custom}
        onChange={setCustom}
        tax={billType === "GST" ? { taxes, fallback: taxId } : null}
        overtimeHours={overtimeHours}
      />

      <Card>
        <CardContent className="flex flex-col gap-4">
          <h2 className="text-base font-semibold">Diesel Supplied by Customer</h2>
          <DieselDeduction
            liters={String(dieselLiters)}
            rate={dieselRate}
            deduct={deductDiesel}
            advance={totals.dieselAdvance}
            onRateChange={setDieselRate}
            onDeductChange={setDeductDiesel}
            litersNote="Totalled from the diesel recorded on the selected work records."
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
                label="Tax for all lines"
                value={commonTax}
                onChange={(v) => {
                  setTaxId(v);
                  setGroupTaxes({});
                  setCustom(custom.map((r) => ({ ...r, taxId: undefined })));
                  setChargesTax(undefined);
                }}
                charges={hasCharges ? { value: chargesTaxValue, onChange: setChargesTax } : null}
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
            <div className="flex justify-between gap-3 text-muted-foreground">
              <dt>Hours × Rate ({totalHours} hrs)</dt>
              <dd className="shrink-0 tabular-nums">{formatCurrency(totals.machine)}</dd>
            </div>
            {totals.custom > 0 && (
              <div className="flex justify-between gap-3 text-muted-foreground">
                <dt>Other items</dt>
                <dd className="shrink-0 tabular-nums">{formatCurrency(totals.custom)}</dd>
              </div>
            )}
            {addedPaise > 0 && (
              <div className="flex justify-between gap-3 text-muted-foreground">
                <dt>{chargeLines.filter((c) => !c.deduct).map((c) => c.label).join(" + ")}</dt>
                <dd className="shrink-0 tabular-nums">{formatCurrency(fromPaise(addedPaise))}</dd>
              </div>
            )}
            {discount > 0 && (
              <div className="flex justify-between gap-3 text-muted-foreground">
                <dt>Discount</dt>
                <dd className="shrink-0 tabular-nums">-{formatCurrency(discount)}</dd>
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
                <dt>Diesel ({dieselLiters} L)</dt>
                <dd className="shrink-0 tabular-nums">-{formatCurrency(totals.dieselAdvance)}</dd>
              </div>
            )}
            {deductions.map((d) => (
              <div key={d.label} className="flex justify-between gap-3 text-muted-foreground">
                <dt>{d.label} (deducted)</dt>
                <dd className="shrink-0 tabular-nums">-{formatCurrency(fromPaise(d.paise))}</dd>
              </div>
            ))}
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
          const fd = new FormData(form);
          setPreview({
            billDate: String(fd.get("billDate") ?? today),
            billNumber: String(fd.get("billNumber") ?? ""),
            buyerGstin: String(fd.get("buyerGstin") ?? ""),
            notes: String(fd.get("notes") ?? ""),
            bankAccountId: String(fd.get("bankAccountId") ?? ""),
          });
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
        bill={{
          billNumber: billType === "NON_GST" && !manualNonGstNumber ? nextNonGstNumber : (preview?.billNumber ?? ""),
          billType,
          billDate: new Date(`${preview?.billDate ?? today}T00:00:00`),
          showCustomerPhone,
          buyerGstin: preview?.buyerGstin || null,
          items: selectedSessions.map((s) => ({
            excavatorName: s.excavatorName,
            machineNumber: s.machineNumber,
            attachment: s.attachment,
            siteName: siteName.trim() || s.siteName,
            fromDate: new Date(s.startDate),
            toDate: new Date(s.endDate),
            hours: s.totalHours,
            workedHours: s.workedHours,
            ratePerHour: s.ratePerHour,
            amount: fromPaise(lineAmountPaise(s.totalHours, s.ratePerHour)),
            taxName: taxNameOf(taxes, s.taxId),
          })),
          subtotal: totals.subtotal,
          customItems: customPreview(custom),
          dueDate: dueDate ? new Date(`${dueDate}T00:00:00`) : null,
          roundOff: totals.roundOff,
          transportCharges,
          fuelCharges,
          extraCharges,
          ...deduct,
          bucketCharge: 0,
          breakerCharge: 0,
          discount,
          taxLines: billType === "GST" ? totals.taxLines : null,
          totalAmount: totals.total,
          notes: preview?.notes || null,
          dieselLiters,
          dieselPricePerLiter: Number(dieselRate) || 0,
          dieselAdvance: totals.dieselAdvance,
        }}
      />
    </form>
  );
}
