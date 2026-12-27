import { billDay, billMoney, billRows, billTotalRows, billWords, chargesOf, customNote, placeOfSupply } from "@/lib/bill-layout";
import type { BillPreviewData } from "@/components/bill/bill-preview";
import { qtyText, type BillCustomItem } from "@/lib/custom-items";
import type { BillLetterhead } from "@/lib/services/bills";
import { taxRows, type TaxLine } from "@/lib/tax";

/**
 * What a themed document says. Bills, transport bills, quotations, work slips and payment receipts
 * are all turned into this one shape, so every theme can print every document.
 */
export type DocType = "excavator" | "transport" | "quotation" | "worklog" | "receipt";
export type DocLine = { text: string; kind?: "phone" | "gstin" };
export type DocFact = { label: string; value: string };
export type DocRow = {
  /** group = a machine's heading; note = a line under it; item = a priced line. */
  kind: "item" | "group" | "note";
  cells: string[];
  note?: string;
};
export type DocSignature = { imageUrl: string; signedBy: string; signedAt: Date | string | null };

export type DocData = {
  type: DocType;
  title: string;
  number: string;
  /** Printed across the page: a draft or a cancelled bill must never pass for a real one. */
  stamp?: "DRAFT" | "CANCELLED";
  letterhead: BillLetterhead;
  party: { label: string; name: string; lines: DocLine[] };
  facts: DocFact[];
  machine: { name: string; facts: DocFact[] } | null;
  /** The description is always column 1; the last column is the amount (or hours). */
  columns: string[];
  rows: DocRow[];
  totals: (DocFact & { detail?: string })[];
  grand: DocFact | null;
  after: DocFact[];
  words: string | null;
  notes: string | null;
  showPayment: boolean;
  customerSignature: DocSignature | null;
};

const rupees = (v: number) => `₹ ${billMoney(v)}`;
const range = (from: Date, to: Date) => (billDay(from) === billDay(to) ? billDay(from) : `${billDay(from)} to ${billDay(to)}`);
const facts = (...rows: (DocFact | false | null | undefined | "")[]): DocFact[] => rows.filter((r): r is DocFact => !!r && r.value !== "");
const cents = (v: number) => Math.round(v * 100) / 100;

const partyLines = (c: { address?: string | null; mobile?: string | null; state?: string | null; gstin?: string | null }): DocLine[] => [
  ...(c.address ? [{ text: c.address }] : []),
  ...(c.state ? [{ text: `State: ${c.state}` }] : []),
  ...(c.mobile ? [{ text: `Mob: ${c.mobile}`, kind: "phone" as const }] : []),
  ...(c.gstin ? [{ text: `GSTIN: ${c.gstin}`, kind: "gstin" as const }] : []),
];

const itemRow = (sr: number, i: BillCustomItem): DocRow => ({
  kind: "item",
  cells: [String(sr), i.description, qtyText(i.qty, i.unit), billMoney(i.rate), billMoney(i.amount)],
  note: customNote(i) || undefined,
});

const PRICED = ["No.", "Description", "Qty", "Rate", "Amount"];

export function billDoc(bill: BillPreviewData): DocData {
  const transport = bill.kind === "TRANSPORT";
  const daily = bill.template === "DAILY_SUMMARY" && !!bill.summaryRows?.length;

  const rows: DocRow[] = daily
    ? []
    : billRows(bill).map((r) => ({
        kind: r.sr === "*" ? "group" : r.amount === undefined ? "note" : "item",
        // Machine lines carry plain hours; other items already name their unit.
        cells: [r.sr === "*" || r.sr === "." ? "" : r.sr, r.text, r.hours && /^[\d.]+$/.test(r.hours) ? `${r.hours} hrs` : (r.hours ?? ""), r.rate ?? "", r.amount ?? ""],
        note: r.note,
      }));
  if (daily) {
    for (const r of bill.summaryRows!) {
      const from = new Date(`${r.date}T00:00:00`);
      const meter = r.start != null && r.stop != null ? `Meter ${r.start} to ${r.stop}` : "";
      rows.push({
        kind: "item",
        cells: [String(rows.length + 1), `${range(from, r.toDate ? new Date(`${r.toDate}T00:00:00`) : from)}  ${r.machine}${r.type ? ` - ${r.type}` : ""}`, `${r.hours} hrs`, billMoney(r.rate), billMoney(r.amount)],
        note: [meter, r.diesel ? `Diesel ${r.diesel} L` : ""].filter(Boolean).join(" · ") || undefined,
      });
    }
    for (const i of bill.customItems ?? []) rows.push(itemRow(rows.length + 1, i));
    for (const c of chargesOf(bill)) rows.push({ kind: "item", cells: [String(rows.length + 1), c.label, "", "", billMoney(c.amount)] });
  }

  // What the bill covers, from its own lines.
  const from = bill.isDirect ? bill.fromDate : bill.items.length ? new Date(Math.min(...bill.items.map((i) => +i.fromDate))) : null;
  const to = bill.isDirect ? bill.toDate : bill.items.length ? new Date(Math.max(...bill.items.map((i) => +i.toDate))) : null;
  const names = new Map(bill.items.map((i) => [`${i.excavatorName}|${i.machineNumber ?? ""}`, i]));
  const only = names.size === 1 ? [...names.values()][0] : null;
  const machineName = bill.isDirect ? bill.excavatorName : only?.excavatorName;
  const machineNumber = bill.isDirect ? bill.machineNumber : only?.machineNumber;
  const start = bill.startMeter ?? bill.workStartMeter;
  const end = bill.endMeter ?? bill.workEndMeter;
  const hours = cents(
    bill.isDirect
      ? (bill.bucketHours ?? 0) + (bill.breakerHours ?? 0) + (bill.otherTools ?? []).reduce((s, t) => s + t.hours, 0)
      : bill.items.reduce((s, i) => s + i.hours, 0),
  );
  const site = bill.items.length || bill.siteName ? placeOfSupply({ ...bill, customerAddress: null }) : "";
  const work = facts(
    from && to && { label: "Work dates", value: range(from, to) },
    start != null && end != null && { label: "Hour meter", value: `${start} to ${end}` },
    hours > 0 && { label: "Total hours", value: String(hours) },
  );

  const totals = billTotalRows(bill);
  const paid = bill.paidAmount ?? 0;
  return {
    type: transport ? "transport" : "excavator",
    title: bill.billType === "GST" ? "Tax Invoice" : transport ? "Transport Bill" : "Bill",
    number: bill.billNumber,
    stamp: bill.lifecycle === "DRAFT" || bill.lifecycle === "CANCELLED" ? bill.lifecycle : undefined,
    letterhead: bill.letterhead,
    party: {
      label: "Bill to",
      name: bill.customerName,
      lines: partyLines({
        address: bill.customerAddress,
        state: bill.customerState,
        mobile: bill.showCustomerPhone === false ? null : bill.customerMobile,
        gstin: bill.buyerGstin,
      }),
    },
    facts: facts(
      { label: "Date", value: billDay(bill.billDate) },
      bill.dueDate && { label: "Due date", value: billDay(bill.dueDate) },
      site && { label: "Site", value: site },
      machineName && { label: "Machine", value: `${machineName}${machineNumber ? ` (${machineNumber})` : ""}` },
      ...work,
    ),
    machine: machineName
      ? { name: machineName, facts: facts(machineNumber && { label: "Registration no.", value: machineNumber }, ...work) }
      : null,
    columns: PRICED,
    rows,
    // The first line is the sum of the rows; alone it would only repeat the total.
    totals: totals.length > 1 ? totals.map((t, i) => (i === 0 ? { ...t, label: "Subtotal" } : t)) : [],
    grand: { label: "Total", value: rupees(bill.totalAmount) },
    after: paid > 0 ? [{ label: "Paid", value: rupees(paid) }, { label: "Balance", value: rupees(cents(bill.totalAmount - paid)) }] : [],
    words: billWords(bill.totalAmount),
    notes: bill.notes ?? null,
    showPayment: true,
    customerSignature: bill.customerSignature ?? null,
  };
}

export type QuotationDocInput = {
  number: string;
  kind: string;
  siteName: string | null;
  date: Date;
  validUntil: Date | null;
  billType: string;
  items: BillCustomItem[];
  subtotal: number;
  discount: number;
  taxLines: unknown;
  roundOff: number;
  totalAmount: number;
  notes: string | null;
  letterhead: BillLetterhead;
};

export function quotationDoc(q: QuotationDocInput): DocData {
  const c = q.letterhead.customer;
  const taxes = taxRows({ billType: q.billType, taxLines: q.taxLines as TaxLine[] | null });
  const totals = [
    { label: "Subtotal", value: billMoney(q.subtotal) },
    ...(q.discount > 0 ? [{ label: "Discount", value: `- ${billMoney(q.discount)}` }] : []),
    ...taxes.map((t) => ({ label: t.label, value: billMoney(t.amount) })),
    ...(q.roundOff ? [{ label: "Round Off", value: `${q.roundOff < 0 ? "- " : ""}${billMoney(Math.abs(q.roundOff))}` }] : []),
  ];
  return {
    type: "quotation",
    title: "Quotation",
    number: q.number,
    letterhead: q.letterhead,
    party: { label: "Quotation for", name: c?.name ?? "", lines: partyLines(c ?? {}) },
    facts: facts(
      { label: "Date", value: billDay(q.date) },
      q.validUntil && { label: "Valid until", value: billDay(q.validUntil) },
      q.siteName && { label: "Site", value: q.siteName },
    ),
    machine: null,
    columns: PRICED,
    rows: q.items.map((i, n) => itemRow(n + 1, i)),
    totals: totals.length > 1 ? totals : [],
    grand: { label: "Total", value: rupees(q.totalAmount) },
    after: [],
    words: billWords(q.totalAmount),
    notes: q.notes,
    showPayment: false,
    customerSignature: null,
  };
}

export type WorkSlipDocInput = {
  number: string;
  startDate: Date;
  endDate: Date | null;
  startHourMeter: number;
  endHourMeter: number | null;
  totalHours: number;
  overtimeHours: number | null;
  dieselBy: string | null;
  attachment: string | null;
  notes: string | null;
  signedBy: string | null;
  signedAt: Date | null;
  excavator: { name: string; machineNumber: string | null };
  site: { name: string };
  operator: { name: string };
  dailyLogs: { date: Date; startHourMeter: number | null; endHourMeter: number | null; startTime: string | null; stopTime: string | null; breakMinutes: number | null; hoursWorked: number; attachment: string | null; status: string; kind: string }[];
};

export function workSlipDoc(s: WorkSlipDocInput, letterhead: BillLetterhead, signature: string | null): DocData {
  const c = letterhead.customer;
  const logs = s.dailyLogs.filter((l) => l.status === "APPROVED" && l.kind === "WORK");
  const reading = (l: (typeof logs)[number]) =>
    l.startHourMeter != null && l.endHourMeter != null ? `${l.startHourMeter} to ${l.endHourMeter}` : l.startTime && l.stopTime ? `${l.startTime} to ${l.stopTime}` : "";
  const work = facts(
    { label: "Work dates", value: range(s.startDate, s.endDate ?? s.startDate) },
    s.endHourMeter != null && { label: "Hour meter", value: `${s.startHourMeter} to ${s.endHourMeter}` },
    { label: "Total hours", value: String(s.totalHours) },
  );
  const rows: DocRow[] = logs.length
    ? logs.map((l, i) => ({
        kind: "item",
        cells: [String(i + 1), `${billDay(l.date)}${l.attachment ? `  ${l.attachment}` : ""}`, reading(l), l.breakMinutes ? `${l.breakMinutes} min` : "", String(l.hoursWorked)],
      }))
    : [{ kind: "item", cells: ["1", `${range(s.startDate, s.endDate ?? s.startDate)}${s.attachment ? `  ${s.attachment}` : ""}`, s.endHourMeter != null ? `${s.startHourMeter} to ${s.endHourMeter}` : "", "", String(s.totalHours)] }];
  return {
    type: "worklog",
    title: "Work Slip",
    number: s.number,
    letterhead,
    party: { label: "Work done for", name: c?.name ?? "", lines: partyLines(c ?? {}) },
    facts: facts(
      { label: "Site", value: s.site.name },
      { label: "Machine", value: `${s.excavator.name}${s.excavator.machineNumber ? ` (${s.excavator.machineNumber})` : ""}` },
      { label: "Operator", value: s.operator.name },
      ...work,
      s.dieselBy && { label: "Diesel by", value: s.dieselBy === "OWNER" ? "Machine owner" : "Customer" },
    ),
    machine: { name: s.excavator.name, facts: facts(s.excavator.machineNumber && { label: "Registration no.", value: s.excavator.machineNumber }, ...work) },
    columns: ["No.", "Date and work", "Meter / time", "Break", "Hours"],
    rows,
    totals: s.overtimeHours ? [{ label: "Overtime (included or extra as agreed)", value: `${s.overtimeHours} hrs` }] : [],
    grand: { label: "Total hours", value: String(s.totalHours) },
    after: [],
    words: null,
    notes: s.notes,
    showPayment: false,
    customerSignature: signature ? { imageUrl: signature, signedBy: s.signedBy ?? "", signedAt: s.signedAt } : null,
  };
}

export function receiptDoc(
  bill: BillPreviewData,
  payment: { id: string; amount: number; date: Date; method: string | null; reference: string | null; notes: string | null },
): DocData {
  const paid = bill.paidAmount ?? 0;
  const base = billDoc(bill);
  return {
    ...base,
    type: "receipt",
    title: "Payment Receipt",
    number: `RCPT-${payment.id.slice(-6).toUpperCase()}`,
    party: { ...base.party, label: "Received from" },
    facts: facts(
      { label: "Date", value: billDay(payment.date) },
      { label: "Bill", value: bill.billNumber },
      { label: "Bill date", value: billDay(bill.billDate) },
      payment.method && { label: "Paid by", value: payment.method },
      payment.reference && { label: "Reference", value: payment.reference },
    ),
    machine: null,
    columns: ["No.", "Description", "", "", "Amount"],
    rows: [{ kind: "item", cells: ["1", `Payment for bill ${bill.billNumber}`, "", "", billMoney(payment.amount)], note: payment.notes ?? undefined }],
    totals: [],
    grand: { label: "Amount received", value: rupees(payment.amount) },
    after: [
      { label: "Bill total", value: rupees(bill.totalAmount) },
      { label: "Paid so far", value: rupees(paid) },
      { label: "Balance", value: rupees(cents(bill.totalAmount - paid)) },
    ],
    words: billWords(payment.amount),
    notes: null,
    showPayment: false,
    customerSignature: null,
  };
}
