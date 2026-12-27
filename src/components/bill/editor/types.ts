/** Shapes shared by the bill editor's hook, math and components. */

import type { TaxLine, TaxOption } from "@/lib/tax";
import type { DirectTool } from "@/lib/direct-tools";
import type { CustomRow } from "../bill-extras";
import type { OtherToolRow } from "../other-tools";
import type { PaymentQrOptions } from "../qr-choice";
import type { SiteOption } from "../site-defaults";

export type BillType = "GST" | "NON_GST";

export type BillFormOptions = {
  customers: { id: string; name: string; companyName: string | null; state?: string | null }[];
  /** With the customer they belong to and their saved rates (Site Analysis). */
  sites: SiteOption[];
  excavators: {
    id: string;
    name: string;
    machineNumber: string | null;
    currentSite?: { name: string } | null;
  }[];
  bankAccounts: { id: string; label: string; isDefaultForGst: boolean; isDefaultForNonGst: boolean }[];
  paymentQr: PaymentQrOptions;
  businessGstNumber: string | null;
  businessState?: string | null;
  nextNonGstNumber: string;
  /** The taxes a GST bill may use (Settings > GST Tax List). */
  taxes: TaxOption[];
};

export type BillFormInitial = {
  /** Version of the bill this form was loaded from (optimistic concurrency). */
  version: number;
  customerId: string;
  billDate: string;
  billNumber: string;
  billType: BillType;
  /** Taxes saved inside this bill; they stay available even if since changed or turned off. */
  savedTaxes: TaxOption[];
  /** Direct bills: the one tax. Other bills: undefined. */
  taxId?: string;
  chargesTaxId?: string;
  buyerGstin: string;
  bankAccountId: string;
  showQr: boolean;
  notes: string;
  showCustomerPhone: boolean;
  transportCharges: number;
  fuelCharges: number;
  extraCharges: number;
  deductTransport: boolean;
  deductFuel: boolean;
  deductExtra: boolean;
  bucketCharge: number;
  breakerCharge: number;
  discount: number;
  dieselLiters: number;
  dieselPricePerLiter: number;
  deductDiesel: boolean;
  kind: "EXCAVATOR" | "TRANSPORT";
  siteName: string;
  dueDate: string;
  roundToRupee: boolean;
  customRows: CustomRow[];
  items: {
    id: string;
    attachment: string;
    excavatorId: string;
    siteName: string;
    fromDate: string;
    toDate: string;
    hours: number;
    ratePerHour: number;
    taxId?: string;
  }[];
  // Direct bills only
  excavatorId: string;
  fromDate: string;
  toDate: string;
  bucketHours: number;
  bucketRate: number;
  breakerHours: number;
  breakerRate: number;
  otherTools: DirectTool[];
  startMeter: number | null;
  endMeter: number | null;
};

/** One line of the grid. Numbers are kept as the strings the user typed. */
export type Row = {
  /** Stable React key (not the database id, which new rows do not have). */
  key: number;
  /** Database id of an existing bill line; absent on new/duplicated rows. */
  id?: string;
  excavatorId: string;
  siteName: string;
  fromDate: string;
  toDate: string;
  hours: string;
  rate: string;
  attachment: string;
  /** This row's tax; absent = the bill's tax (`fields.taxId`). */
  taxId?: string;
};

/** Grid columns that take part in Enter-to-move-down. */
export type Col = "machine" | "site" | "from" | "to" | "hours" | "rate";

/** Bill-level fields shared by every kind of bill. Money is typed text. */
export type BillFields = {
  customerId: string;
  billDate: string;
  transport: string;
  fuel: string;
  extra: string;
  /** Ticked: the charge comes off the total after tax instead of being added. */
  deductTransport: boolean;
  deductFuel: boolean;
  deductExtra: boolean;
  bucket: string;
  breaker: string;
  discount: string;
  billType: BillType;
  /** Tax of every row that has none of its own (dropdown value). */
  taxId: string;
  /** Tax on charges and discount; absent = the first row's tax. */
  chargesTaxId?: string;
  manualNumber: boolean;
  billNumber: string;
  buyerGstin: string;
  bankAccountId: string;
  /** Print the payment QR code. */
  showQr: boolean;
  notes: string;
  showCustomerPhone: boolean;
  /** Diesel the customer supplied — deducted from the total, not charged. */
  dieselLiters: string;
  dieselRate: string;
  deductDiesel: boolean;
  /** Transport bills are made of trips (custom rows) and need no machine rows. */
  kind: "EXCAVATOR" | "TRANSPORT";
  siteName: string;
  dueDate: string;
  roundToRupee: boolean;
};

/** Fields that only direct bills have. */
export type DirectFields = {
  excavatorId: string;
  fromDate: string;
  toDate: string;
  bucketHours: string;
  bucketRate: string;
  breakerHours: string;
  breakerRate: string;
  otherTools: OtherToolRow[];
  startMeter: string;
  endMeter: string;
};

/** Everything below is in rupees (hours for `hours`), already rounded to paise. */
export type BillTotals = {
  subtotal: number;
  /** Added transport + fuel + extra + bucket + breaker charges. */
  charges: number;
  /** Charges taken off the total instead, by name. */
  deductions: { label: string; amount: number }[];
  discount: number;
  taxable: number;
  tax: number;
  taxLines: TaxLine[];
  /** Why the tax can't be saved yet, or null. */
  taxProblem: string | null;
  hours: number;
  /** Items that are not machine hours; part of `subtotal`. */
  custom: number;
  dieselAdvance: number;
  roundOff: number;
  total: number;
};

export type QuickFillParams = {
  machineIds: string[];
  from: string;
  to: string;
  hours: string;
  rate: string;
  site: string;
  attachment: string;
  perDay: boolean;
};

/** GST bills: the taxes on offer and the tax of rows without their own. null = no Tax column. */
export type RowTax = { taxes: TaxOption[]; fallback: string } | null;

export type RowOps = {
  update: (key: number, patch: Partial<Row>) => void;
  setMachine: (key: number, excavatorId: string) => void;
  setFromDate: (key: number, fromDate: string) => void;
  add: () => void;
  duplicate: (key: number) => void;
  remove: (key: number) => void;
  applyRateToAll: (rate: string) => void;
  onCellKeyDown: (e: React.KeyboardEvent, rowIndex: number, col: Col) => void;
  onNumberPaste: (e: React.ClipboardEvent<HTMLInputElement>, rowIndex: number, col: "hours" | "rate") => void;
};
