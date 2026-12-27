import { format } from "date-fns";
import type { BillPreviewData } from "@/components/bill/bill-preview";
import { lineAmountRupees } from "@/components/bill/money-preview";
import { qtyText, type BillCustomItem } from "@/lib/custom-items";
import { directTools } from "@/lib/direct-tools";
import { taxRows } from "@/lib/tax";
import { amountInWords } from "@/lib/utils/numberToWords";

/**
 * What the "Machine Bill" layout prints, row by row. The one source for the
 * on-screen bill, print / PDF (BillPreview) and Excel (billExcel.ts).
 */
export type BillRow = {
  sr: string;
  text: string;
  /** Smaller second line: site, tax. */
  note?: string;
  hours?: string;
  rate?: string;
  amount?: string;
};
export type BillTotalRow = { label: string; detail?: string; value: string };

type Bill = Omit<BillPreviewData, "letterhead">;

/** 1,23,456.00 */
export const billMoney = (v: number) => v.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
/** 20-Dec-26 */
export const billDay = (d: Date) => format(d, "dd-MMM-yy");

const dmy = (d: Date) => format(d, "dd-MM-yyyy");
const period = (from: Date, to: Date) => (dmy(from) === dmy(to) ? `(${dmy(from)})` : `(${dmy(from)} To ${dmy(to)})`);
const cents = (v: number) => Math.round(v * 100) / 100;

const hiring = (name?: string | null, number?: string | null) =>
  `Hiring Of ${name ?? ""}${/machine$/i.test(name ?? "") ? "" : " Machine"}${number ? ` (${number})` : ""}`;

/** The charges on a bill: those added to it, or those deducted from its total. */
export const chargesOf = (b: Omit<Bill, "items">, deducted = false) =>
  [
    { label: "Transportation Charges", amount: b.transportCharges, deduct: b.deductTransport },
    { label: "Fuel Charges", amount: b.fuelCharges, deduct: b.deductFuel },
    { label: "Extra Charges", amount: b.extraCharges, deduct: b.deductExtra },
    { label: "Bucket Charge", amount: b.bucketCharge, deduct: false },
    { label: "Breaker Charge", amount: b.breakerCharge, deduct: false },
  ].filter((c) => c.amount > 0 && !!c.deduct === deducted);

const joined = (names: (string | null | undefined)[]) => [...new Set(names.filter(Boolean))].join(", ");

/** "5 Dec 2026 · Pune to Satara" for a trip; "" for an item without them. */
export const customNote = (i: BillCustomItem): string =>
  [i.date && dmy(new Date(`${i.date}T00:00:00`)), i.from && i.to ? `${i.from} to ${i.to}` : i.from || i.to].filter(Boolean).join(" · ");

/** Says so when the machine's minimum hours raised what is billed. */
export function minimumNote(items: Bill["items"], tool: string): string {
  const raised = items.filter((i) => i.workedHours != null && (i.attachment || "Other") === tool);
  return raised.length
    ? `Minimum hours applied: worked ${cents(raised.reduce((s, i) => s + i.workedHours!, 0))} hrs, billed ${cents(raised.reduce((s, i) => s + i.hours, 0))} hrs`
    : "";
}

/** One machine's work as an overview: a line per tool with its total hours (split only where the
 * rate or the printed tax differs). Day-by-day rows belong to the Daily Summary template. */
function toolTotals(items: Bill["items"], byTax: boolean) {
  const groups = new Map<string, Bill["items"]>();
  for (const i of items) {
    const key = JSON.stringify([(i.attachment || "Other").trim().toLowerCase(), i.ratePerHour, byTax ? (i.taxName ?? null) : null]);
    groups.set(key, [...(groups.get(key) ?? []), i]);
  }
  return [...groups.values()].map((g) => ({
    tool: g[0].attachment || "Other",
    rate: g[0].ratePerHour,
    taxName: g[0].taxName,
    sites: joined(g.map((i) => i.siteName)),
    hours: cents(g.reduce((s, i) => s + i.hours, 0)),
    // The saved line amounts, so the lines always add up to the bill's total.
    amount: cents(g.reduce((s, i) => s + i.amount, 0)),
  }));
}

export function billRows(bill: Bill): BillRow[] {
  const rows: BillRow[] = [];
  let sr = 0;
  const line = (text: string, hours: number, rate: number, amount: number, note?: string) =>
    rows.push({ sr: String(++sr), text, note, hours: String(hours), rate: billMoney(rate), amount: billMoney(amount) });

  if (bill.isDirect) {
    rows.push({ sr: "*", text: hiring(bill.excavatorName, bill.machineNumber) });
    for (const t of directTools(bill)) line(`${t.name} Hours`, t.hours, t.rate, lineAmountRupees(t.hours, t.rate));
    if (bill.fromDate && bill.toDate) rows.push({ sr: ".", text: period(bill.fromDate, bill.toDate) });
    if (bill.startMeter != null && bill.endMeter != null) rows.push({ sr: "", text: `(${bill.startMeter} - ${bill.endMeter})` });
  } else {
    const machines = new Map<string, Bill["items"]>();
    for (const i of bill.items) {
      const key = hiring(i.excavatorName, i.machineNumber);
      machines.set(key, [...(machines.get(key) ?? []), i]);
    }
    const manySites = new Set(bill.items.map((i) => i.siteName)).size > 1;
    const manyTaxes = !!bill.taxLines && new Set(bill.items.map((i) => i.taxName ?? null)).size > 1;
    for (const [machine, items] of machines) {
      rows.push({ sr: "*", text: machine });
      for (const t of toolTotals(items, manyTaxes)) {
        const note = [minimumNote(items, t.tool), manySites && t.sites, manyTaxes && (t.taxName ?? "No tax")].filter(Boolean).join(" · ");
        line(`${t.tool} Hours`, t.hours, t.rate, t.amount, note || undefined);
      }
      const from = new Date(Math.min(...items.map((i) => i.fromDate.getTime())));
      const to = new Date(Math.max(...items.map((i) => i.toDate.getTime())));
      rows.push({ sr: ".", text: period(from, to) });
    }
  }
  for (const i of bill.customItems ?? []) {
    rows.push({
      sr: String(++sr),
      text: i.description,
      note: customNote(i) || undefined,
      hours: qtyText(i.qty, i.unit),
      rate: billMoney(i.rate),
      amount: billMoney(i.amount),
    });
  }
  for (const c of chargesOf(bill)) {
    rows.push({ sr: String(++sr), text: c.label, rate: billMoney(c.amount), amount: billMoney(c.amount) });
  }
  return rows;
}

export function billTotalRows(bill: Bill): BillTotalRow[] {
  const total = cents(chargesOf(bill).reduce((s, c) => s + c.amount, bill.subtotal));
  const rows: BillTotalRow[] = [{ label: "Total", value: billMoney(total) }];
  if (bill.discount > 0) rows.push({ label: "Discount", value: `- ${billMoney(bill.discount)}` });
  if (bill.billType === "GST") rows.push({ label: "TAXABLE VALUE", value: billMoney(cents(total - bill.discount)) });
  for (const t of taxRows(bill)) rows.push({ label: t.label, value: billMoney(t.amount) });
  if ((bill.dieselAdvance ?? 0) > 0) {
    rows.push({
      label: "Advance (Diesel)",
      detail: bill.dieselLiters ? `${bill.dieselLiters} L × ${billMoney(bill.dieselPricePerLiter ?? 0)}` : undefined,
      value: `- ${billMoney(bill.dieselAdvance ?? 0)}`,
    });
  }
  for (const c of chargesOf(bill, true)) rows.push({ label: `Less: ${c.label}`, value: `- ${billMoney(c.amount)}` });
  if (bill.roundOff) rows.push({ label: "Round Off", value: `${bill.roundOff < 0 ? "- " : ""}${billMoney(Math.abs(bill.roundOff))}` });
  return rows;
}

/** Where the work was done; a direct bill has no site, so the customer's address. */
export const placeOfSupply = (bill: Bill): string =>
  [...new Set(bill.items.map((i) => i.siteName).filter(Boolean))].join(", ") || bill.siteName || bill.customerAddress || "";

/** "Rupees Thirty One Thousand Four Hundred Eighty Only" */
export const billWords = (total: number) => `Rupees ${amountInWords(total).replace(" Rupees", "")}`;
