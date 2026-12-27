import { PaymentQr } from "./payment-qr";
import { billDay, billMoney, billRows, billTotalRows, billWords, placeOfSupply } from "@/lib/bill-layout";
import { billDoc } from "@/lib/bill-doc";
import { ORIGINAL_LOOK, type BillBranding } from "@/lib/bill-themes";
import type { BillCustomItem } from "@/lib/custom-items";
import type { DirectTool } from "@/lib/direct-tools";
import type { TaxLine } from "@/lib/tax";
import type { BillLetterhead } from "@/lib/services/bills";
import { DocFrame, type WholePage } from "./doc-frame";
import { SummarySheet } from "./summary-sheet";
import type { BillTemplate, SummaryRow } from "./summary-rows";
import { ThemedDoc } from "./themed-doc";

export type BillPreviewItem = {
  excavatorName: string;
  machineNumber: string | null;
  attachment?: string | null;
  siteName: string;
  fromDate: Date;
  toDate: Date;
  hours: number;
  ratePerHour: number;
  amount: number;
  /** Hours actually worked, when the machine's minimum hours raised `hours`. */
  workedHours?: number | null;
  /** Name of the line's tax, printed when a bill uses more than one. */
  taxName?: string | null;
};

export type BillPreviewData = {
  billNumber: string;
  billType: string;
  billDate: Date;
  customerName: string;
  customerAddress?: string | null;
  customerMobile?: string | null;
  showCustomerPhone?: boolean;
  buyerGstin?: string | null;
  items: BillPreviewItem[];
  subtotal: number;
  transportCharges: number;
  fuelCharges: number;
  extraCharges: number;
  /** true = that charge comes off the total after tax instead of being added. */
  deductTransport?: boolean;
  deductFuel?: boolean;
  deductExtra?: boolean;
  bucketCharge: number;
  breakerCharge: number;
  discount: number;
  gstPercentage?: number | null;
  cgst?: number | null;
  sgst?: number | null;
  igst?: number | null;
  /** What each tax on the bill came to; null on bills made before the tax list. */
  taxLines?: TaxLine[] | null;
  totalAmount: number;
  lifecycle?: "DRAFT" | "ISSUED" | "CANCELLED";
  kind?: "EXCAVATOR" | "TRANSPORT";
  siteName?: string | null;
  dueDate?: Date | null;
  paidAmount?: number;
  customItems?: BillCustomItem[];
  roundOff?: number;
  /** The look; null = the Machine Bill / Daily Summary layout below. */
  branding?: BillBranding | null;
  customerState?: string | null;
  /** From the logged work: hour-meter range and the customer's signature. */
  workStartMeter?: number;
  workEndMeter?: number;
  customerSignature?: { imageUrl: string; signedBy: string; signedAt: Date | null } | null;
  notes?: string | null;
  letterhead: BillLetterhead;
  // Direct bill — a standalone invoice for bucket/breaker hours hired
  // directly, entered by hand instead of picked from logged work sessions.
  // When set, the items table renders a "Hiring Of <machine>" line plus
  // Bucket/Breaker Hours rows instead of bill.items. dieselAdvance is
  // deducted from the total on ANY bill (diesel the customer supplied counts as an
  // advance payment, not a charge).
  isDirect?: boolean;
  excavatorName?: string | null;
  machineNumber?: string | null;
  fromDate?: Date | null;
  toDate?: Date | null;
  bucketHours?: number | null;
  bucketRate?: number | null;
  breakerHours?: number | null;
  breakerRate?: number | null;
  /** Direct bills: tools other than Bucket / Breaker, and the hour-meter readings. */
  otherTools?: DirectTool[] | null;
  startMeter?: number | null;
  endMeter?: number | null;
  dieselLiters?: number | null;
  dieselPricePerLiter?: number | null;
  dieselAdvance?: number | null;
  /** Layout: STANDARD (machine-wise lines) or DAILY_SUMMARY (day rows — needs summaryRows). */
  template?: BillTemplate;
  summaryRows?: SummaryRow[] | null;
};

/** Six columns, as on the owner's own bill: Bill to spans 1-2, Place of Supply 3-4. */
const Cols = () => (
  <colgroup>
    {[7, 34, 11, 18, 13, 17].map((w, i) => (
      <col key={i} style={{ width: `${w}%` }} />
    ))}
  </colgroup>
);
const box = "border border-black px-1.5 py-1.5 print:py-1";
/** Item rows: black verticals, faint lines between rows. */
const item = "border-x border-black border-t border-t-slate-300 px-1.5 py-1 print:py-0.5";

/** A bill in its chosen look: one of the themes, or the Machine Bill / Daily Summary layout. */
export function BillPreview({ bill, preview, editLinks, whole }: { bill: BillPreviewData; preview?: boolean; editLinks?: boolean; whole?: WholePage }) {
  if (bill.branding && bill.branding.themeId !== ORIGINAL_LOOK) {
    return (
      <DocFrame whole={whole}>
        <ThemedDoc doc={billDoc(bill)} branding={bill.branding} preview={preview} editLinks={editLinks} />
      </DocFrame>
    );
  }
  return (
    <DocFrame whole={whole}>
      <MachineBill bill={bill} />
    </DocFrame>
  );
}

/** The "Machine Bill". What it says comes from src/lib/bill-layout.ts, shared with Excel. */
function MachineBill({ bill }: { bill: BillPreviewData }) {
  const { letterhead: lh } = bill;
  const accent = lh.accentColor || "#0B2B5E";
  const isGst = bill.billType === "GST";
  const daily = bill.template === "DAILY_SUMMARY" && !!bill.summaryRows?.length;

  return (
    // One fixed width, the one its PDF is made at (CAPTURE_WIDTH in lib/bill-pdf.ts); DocFrame scales it to the screen.
    <div className="bill-print-area relative w-[820px] overflow-hidden bg-white text-black print:w-auto">
      <div className="bill-print-body p-8">
        <div>
          <div className="border-2 border-black text-[13px]">
            <div className="flex items-start gap-3 px-3 pt-4 pb-3">
              {lh.logoLeftUrl && (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={lh.logoLeftUrl} alt="" className="max-h-20 max-w-24 shrink-0 object-contain" />
              )}
              <div className="min-w-0 flex-1">
                <p
                  className="text-center text-4xl leading-tight font-black tracking-wide uppercase italic"
                  style={{ color: accent, fontFamily: "Georgia, 'Times New Roman', serif" }}
                >
                  {lh.businessName}
                </p>
                {lh.businessTagline && <p className="text-center text-xs font-semibold">{lh.businessTagline}</p>}
                {lh.businessAddress && <p className="mt-4 px-4 text-base font-bold">{lh.businessAddress}</p>}
                <div className="mt-2 flex flex-wrap justify-between gap-x-4 px-4 font-bold">
                  <span>{isGst && lh.businessGstin ? `GSTIN : ${lh.businessGstin}` : ""}</span>
                  {lh.businessPhone && <span>Contact : {lh.businessPhone}</span>}
                </div>
              </div>
              {lh.logoRightUrl && (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={lh.logoRightUrl} alt="" className="max-h-20 max-w-24 shrink-0 object-contain" />
              )}
            </div>

            {(bill.lifecycle === "DRAFT" || bill.lifecycle === "CANCELLED") && (
              <p className="pb-1 text-center text-base font-bold text-red-700">{bill.lifecycle}</p>
            )}
            <p className="border-t-2 border-black py-1 text-center text-base font-bold">MACHINE BILL</p>

            <table className="w-full table-fixed border-collapse">
              <Cols />
              <tbody>
                <tr>
                  <td colSpan={2} rowSpan={2} className={box + " align-top"}>
                    <p className="font-bold">Bill to</p>
                    <p className="mt-3 font-bold">M/s {bill.customerName}</p>
                    {bill.customerAddress && <p className="mt-3 whitespace-pre-line">{bill.customerAddress}</p>}
                    {bill.showCustomerPhone !== false && bill.customerMobile && <p>Mob.: {bill.customerMobile}</p>}
                    {isGst && <p>GSTIN: {bill.buyerGstin || "—"}</p>}
                  </td>
                  <td colSpan={2} rowSpan={2} className={box + " align-top"}>
                    <p className="font-bold">Place of Supply</p>
                    <p className="mt-3">M/s {bill.customerName}</p>
                    <p className="mt-3 whitespace-pre-line">{placeOfSupply(bill)}</p>
                  </td>
                  <th className="h-10 border border-black text-center text-xs whitespace-nowrap">INVOICE No</th>
                  <th className={box + " text-center"}>Dated</th>
                </tr>
                <tr>
                  <td className={box + " h-20 print:h-16 text-center font-bold break-words"}>{bill.billNumber}</td>
                  <td className={box + " text-center font-bold"}>{billDay(bill.billDate)}</td>
                </tr>
              </tbody>
            </table>

            {daily ? (
              <div className="border-y border-black p-2">
                <SummarySheet bill={bill} rows={bill.summaryRows!} accent={accent} />
              </div>
            ) : (
              <table className="w-full table-fixed border-collapse">
                <Cols />
                <thead>
                  <tr>
                    <th className="border border-black py-3 text-center text-xs whitespace-nowrap">Sr.No.</th>
                    <th colSpan={2} className={box + " text-center"}>Description</th>
                    <th className={box + " text-center"}>Total Hours</th>
                    <th className={box + " text-center"}>RATE</th>
                    <th className={box + " text-center"}>Amount</th>
                  </tr>
                </thead>
                <tbody>
                  <Gap />
                  {billRows(bill).map((r, i) => (
                    <tr key={i} className="break-inside-avoid">
                      <td className={item + " text-center"}>{r.sr}</td>
                      <td colSpan={2} className={item + " text-[15px]"}>
                        {r.text}
                        {r.note && <span className="block text-[11px]">{r.note}</span>}
                      </td>
                      <td className={item + " text-center tabular-nums"}>{r.hours}</td>
                      <td className={item + " text-right font-bold tabular-nums"}>{r.rate}</td>
                      <td className={item + " text-right font-bold tabular-nums"}>{r.amount}</td>
                    </tr>
                  ))}
                  <Gap />
                  {billTotalRows(bill).map((r, i) => (
                    <tr key={r.label}>
                      <td className={box} />
                      <td colSpan={2} className={box + " font-bold"}>{i === 0 ? r.label : ""}</td>
                      <td colSpan={2} className={box + " text-right font-semibold"}>
                        {r.label}
                        {r.detail && <span className="block text-[11px] font-normal">{r.detail}</span>}
                      </td>
                      <td className={box + " text-right font-bold tabular-nums"}>{r.value}</td>
                    </tr>
                  ))}
                  <tr>
                    <td colSpan={5} className={box + " text-center font-bold tracking-wide"}>GRAND TOTAL</td>
                    <td className={box + " text-right text-sm font-bold tabular-nums"}>{billMoney(bill.totalAmount)}</td>
                  </tr>
                </tbody>
              </table>
            )}

            <div className="flex break-inside-avoid">
              <div className="min-w-0 flex-1 p-2">
                <p>Amount Chargeable (in words)</p>
                <p className="mt-2 font-bold">₹ {billWords(bill.totalAmount)}</p>
                {lh.bankAccount && (
                  <div className="mt-3 text-xs">
                    <p className="font-bold">Bank Details</p>
                    <p>
                      {lh.bankAccount.bankName}
                      {lh.bankAccount.branch ? `, ${lh.bankAccount.branch}` : ""}
                    </p>
                    <p>
                      A/c No: <strong>{lh.bankAccount.accountNumber}</strong> · IFSC: <strong>{lh.bankAccount.ifsc}</strong>
                    </p>
                  </div>
                )}
                {lh.paymentQrUrl && (
                <div className="mt-3">
                  <PaymentQr src={lh.paymentQrUrl} />
                </div>
              )}
              {bill.notes && <p className="mt-3 text-xs whitespace-pre-line">{bill.notes}</p>}
              </div>
              <div className="flex w-[30%] shrink-0 flex-col items-center justify-between gap-2 border-l border-black p-3 text-center font-bold">
                <p>For- {lh.businessName}</p>
                {lh.signatureUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={lh.signatureUrl} alt="Signature" className="max-h-16 max-w-[140px] object-contain" />
                ) : (
                  <div className="h-14" />
                )}
                <p>Authorised Signatory</p>
              </div>
            </div>
          </div>
        </div>
        {/* Replaces the URL Chrome would otherwise print at the foot of the page
            (see @page in globals.css), and rides along in the shared PDF too. */}
        <p className="mt-2 text-center text-[10px] text-slate-500">This Bill is Generated By Trackmarg - Excavator Manager</p>
      </div>
    </div>
  );
}

/** An empty line of the items table. */
const Gap = () => (
  <tr aria-hidden>
    <td className={item + " h-6 print:h-4"} />
    <td colSpan={2} className={item} />
    <td className={item} />
    <td className={item} />
    <td className={item} />
  </tr>
);
