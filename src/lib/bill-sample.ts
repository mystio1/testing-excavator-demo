import type { BillPreviewData } from "@/components/bill/bill-preview";
import { billDoc, quotationDoc, receiptDoc, workSlipDoc, type DocData, type DocType } from "@/lib/bill-doc";
import type { BillCustomItem } from "@/lib/custom-items";
import type { BillLetterhead } from "@/lib/services/bills";

/** Made-up bills for trying a theme. Only the business's own letterhead is real. */
export const DOC_TYPES: { id: DocType; label: string }[] = [
  { id: "excavator", label: "Bill" },
  { id: "transport", label: "Transport" },
  { id: "quotation", label: "Quotation" },
  { id: "worklog", label: "Work slip" },
  { id: "receipt", label: "Receipt" },
];

const day = (d: number) => new Date(Date.UTC(2026, 9, d));
const CUSTOMER = { name: "Shree Ganesh Constructions", address: "Plot 14, MIDC Road, Nashik", mobile: "9800000000", gstin: "27AAAAA0000A1Z5", state: "Maharashtra" };
const item = (description: string, qty: number, unit: BillCustomItem["unit"], rate: number, more?: Partial<BillCustomItem>): BillCustomItem => ({
  description, qty, unit, rate, amount: qty * rate, tax: null, ...more,
});

export function sampleLetterhead(lh: BillLetterhead): BillLetterhead {
  return {
    ...lh,
    customer: CUSTOMER,
    bankAccount: lh.bankAccount ?? {
      label: "Sample", accountHolderName: lh.businessName, accountNumber: "0000 1234 5678", ifsc: "BANK0001234", bankName: "Sample Bank", branch: "Main Branch",
    },
    terms: lh.terms || "Payment due within 15 days.",
  };
}

/** 18% GST on a round subtotal: CGST and SGST are 9% each. */
const taxed = (subtotal: number) => ({
  billType: "GST",
  subtotal,
  taxLines: [
    {
      id: "sample", name: "GST@18%", kind: "GROUP" as const, rate: 18, cgstRate: 9, sgstRate: 9, igstRate: null,
      taxable: subtotal, tax: (subtotal * 18) / 100, cgst: (subtotal * 9) / 100, sgst: (subtotal * 9) / 100, igst: null,
    },
  ],
  totalAmount: (subtotal * 118) / 100,
});

export function sampleBill(type: "excavator" | "transport", letterhead: BillLetterhead): BillPreviewData {
  const lh = sampleLetterhead(letterhead);
  const base = {
    billNumber: "INV/26-27/0042",
    billDate: day(8),
    dueDate: day(23),
    customerName: CUSTOMER.name,
    customerAddress: CUSTOMER.address,
    customerMobile: CUSTOMER.mobile,
    customerState: CUSTOMER.state,
    buyerGstin: CUSTOMER.gstin,
    siteName: "Ring Road Site",
    transportCharges: 0, fuelCharges: 0, extraCharges: 0, bucketCharge: 0, breakerCharge: 0, discount: 0,
    lifecycle: "ISSUED" as const,
    letterhead: lh,
  };
  if (type === "transport") {
    return {
      ...base,
      kind: "TRANSPORT",
      items: [],
      customItems: [
        item("Sand", 3, "trip", 4000, { date: "2026-10-03", from: "Godavari Ghat", to: "Ring Road Site" }),
        item("Murum", 4, "trip", 3500, { date: "2026-10-04", from: "Trimbak Quarry", to: "Ring Road Site" }),
        item("Machine transport to site", 1, "trip", 4000, { date: "2026-10-05", from: "Yard", to: "Ring Road Site" }),
      ],
      ...taxed(30000),
    };
  }
  const line = (attachment: string, hours: number, ratePerHour: number) => ({
    excavatorName: "Tata Hitachi EX 200", machineNumber: "MH15AB1234", attachment, siteName: "Ring Road Site",
    fromDate: day(1), toDate: day(4), hours, ratePerHour, amount: hours * ratePerHour,
  });
  return {
    ...base,
    kind: "EXCAVATOR",
    items: [line("Bucket", 18, 1500), line("Breaker", 8, 2000)],
    customItems: [item("Machine transport to site", 1, "trip", 4000), item("Waiting", 2, "hour", 500), item("Operator overtime", 4, "hour", 500)],
    workStartMeter: 1204,
    workEndMeter: 1230,
    ...taxed(50000),
    paidAmount: 20000,
  };
}

export function sampleDoc(type: DocType, letterhead: BillLetterhead): DocData {
  const lh = sampleLetterhead(letterhead);
  if (type === "excavator" || type === "transport") return billDoc(sampleBill(type, letterhead));
  if (type === "receipt") {
    return receiptDoc(sampleBill("excavator", letterhead), {
      id: "sample0042", amount: 20000, date: day(12), method: "UPI", reference: "628400001234", notes: null,
    });
  }
  if (type === "quotation") {
    const { billType, subtotal, taxLines, totalAmount } = taxed(50000);
    return quotationDoc({
      number: "QT-0007", kind: "EXCAVATOR", siteName: "Ring Road Site", date: day(1), validUntil: day(16),
      billType, subtotal, taxLines, totalAmount, discount: 0, roundOff: 0, notes: null, letterhead: lh,
      items: [item("Excavator with bucket", 20, "hour", 1500), item("Rock breaker", 8, "hour", 2000), item("Machine transport to site", 1, "trip", 4000)],
    });
  }
  const log = (d: number, from: number, to: number, attachment: string) => ({
    date: day(d), startHourMeter: from, endHourMeter: to, startTime: null, stopTime: null, breakMinutes: 60,
    hoursWorked: to - from - 1, attachment, status: "APPROVED", kind: "WORK",
  });
  return workSlipDoc(
    {
      number: "WS-0031", startDate: day(1), endDate: day(3), startHourMeter: 1204, endHourMeter: 1231, totalHours: 24,
      overtimeHours: 2, dieselBy: "OWNER", attachment: "Bucket", notes: null, signedBy: null, signedAt: null,
      excavator: { name: "Tata Hitachi EX 200", machineNumber: "MH15AB1234" }, site: { name: "Ring Road Site" }, operator: { name: "Sample Operator" },
      dailyLogs: [log(1, 1204, 1213, "Bucket"), log(2, 1213, 1222, "Bucket"), log(3, 1222, 1231, "Breaker")],
    },
    lh,
    null,
  );
}
