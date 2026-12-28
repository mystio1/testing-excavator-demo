import ExcelJS from "exceljs";
import type { BillPreviewData } from "@/components/bill/bill-preview";
import type { BillListRow } from "@/lib/services/bills";
import { billDay, billMoney, billRows, billTotalRows, billWords, placeOfSupply } from "@/lib/bill-layout";
import { dec, sum } from "@/lib/money";
import { formatCurrency } from "@/lib/utils/currency";
import { formatDate } from "@/lib/utils/dates";

const LAST_COL = 5;
const MUTED = "FF64748B";
const BLUE = "FF0B4EA6";
const RED = "FFA61B1B";

function argb(hex: string) {
  return `FF${hex.replace("#", "").toUpperCase()}`;
}

function solidFill(color: string): ExcelJS.Fill {
  return { type: "pattern", pattern: "solid", fgColor: { argb: color } };
}

function thinBorder(): Partial<ExcelJS.Borders> {
  const side: ExcelJS.Border = { style: "thin", color: { argb: "FFCBD5E1" } };
  return { top: side, bottom: side, left: side, right: side };
}

const DATA_URI_RE = /^data:image\/(png|jpe?g|gif);base64,(.+)$/i;

/** logoLeftUrl/logoRightUrl/signatureUrl are data: URIs stored directly on
 * Business (see ImageUploadField) — same source BillPreview reads for the
 * on-screen/print version, just floated onto the sheet instead of laid out
 * with flex/img. `ext` is a fixed pixel size (not tied to row/col size), so
 * placement doesn't depend on getting column widths to line up. */
function addLetterheadImage(
  workbook: ExcelJS.Workbook,
  sheet: ExcelJS.Worksheet,
  dataUri: string | null | undefined,
  tl: { col: number; row: number },
  ext: { width: number; height: number },
) {
  const match = dataUri?.match(DATA_URI_RE);
  if (!match) return;
  const extension = match[1].toLowerCase() === "jpg" ? "jpeg" : (match[1].toLowerCase() as "png" | "jpeg" | "gif");
  const imageId = workbook.addImage({ base64: match[2], extension });
  sheet.addImage(imageId, { tl, ext, editAs: "oneCell" });
}

const BLACK: ExcelJS.Border = { style: "thin", color: { argb: "FF000000" } };
const SIDES: Partial<ExcelJS.Borders> = { left: BLACK, right: BLACK };
const BOX: Partial<ExcelJS.Borders> = { ...SIDES, top: BLACK, bottom: BLACK };

/** The same "Machine Bill" as BillPreview (print / PDF): both print the rows
 * of src/lib/bill-layout.ts. Everything is written as text, never as a formula. */
export function buildBillWorkbook(bill: BillPreviewData): ExcelJS.Workbook {
  const workbook = new ExcelJS.Workbook();
  const lh = bill.letterhead;
  const isGst = bill.billType === "GST";
  workbook.creator = lh.businessName;
  workbook.created = new Date();
  const sheet = workbook.addWorksheet("Bill", {
    views: [{ showGridLines: false }],
    pageSetup: { fitToPage: true, fitToWidth: 1, fitToHeight: 0, orientation: "portrait" },
  });
  // Sr.No. | Description | Total Hours (Place of Supply above) | Rate | Amount
  sheet.columns = [{ width: 8 }, { width: 44 }, { width: 28 }, { width: 16 }, { width: 18 }];

  let row = 1;
  /** Writes one cell, merged over columns `from`..`to` of the current row. */
  const put = (
    from: number,
    to: number,
    value: string,
    opts: { bold?: boolean; size?: number; italic?: boolean; color?: string; align?: "left" | "center" | "right"; border?: Partial<ExcelJS.Borders>; toRow?: number } = {},
  ) => {
    const lastRow = opts.toRow ?? row;
    if (to > from || lastRow > row) sheet.mergeCells(row, from, lastRow, to);
    const cell = sheet.getCell(row, from);
    cell.value = value;
    cell.font = { bold: opts.bold, italic: opts.italic, size: opts.size ?? 11, color: opts.color ? { argb: opts.color } : undefined };
    cell.alignment = { horizontal: opts.align ?? "left", vertical: lastRow > row ? "top" : "middle", wrapText: true };
    if (opts.border) for (let r = row; r <= lastRow; r++) for (let c = from; c <= to; c++) sheet.getCell(r, c).border = opts.border;
  };

  // Letterhead
  sheet.getRow(row).height = 40;
  put(1, LAST_COL, lh.businessName, { bold: true, italic: true, size: 26, align: "center", color: argb(lh.accentColor || "#0B2B5E") });
  addLetterheadImage(workbook, sheet, lh.logoLeftUrl, { col: 0.05, row: 0.1 }, { width: 64, height: 64 });
  addLetterheadImage(workbook, sheet, lh.logoRightUrl, { col: LAST_COL - 0.6, row: 0.1 }, { width: 64, height: 64 });
  row++;
  if (lh.businessTagline) {
    put(1, LAST_COL, lh.businessTagline, { size: 10, align: "center" });
    row++;
  }
  if (lh.businessAddress) {
    put(2, LAST_COL, lh.businessAddress, { bold: true, size: 12 });
    row++;
  }
  if (isGst && lh.businessGstin) put(1, 2, `GSTIN : ${lh.businessGstin}`, { bold: true });
  if (lh.businessPhone) put(3, LAST_COL, `Contact : ${lh.businessPhone}`, { bold: true, align: "right" });
  row++;
  put(1, LAST_COL, "MACHINE BILL", { bold: true, size: 13, align: "center", border: BOX });
  row++;

  // Bill to | Place of Supply | Invoice No | Dated
  put(4, 4, "INVOICE No", { bold: true, align: "center", border: BOX });
  put(5, 5, "Dated", { bold: true, align: "center", border: BOX });
  const billTo = [
    "Bill to",
    `M/s ${bill.customerName}`,
    bill.customerAddress,
    bill.showCustomerPhone !== false && bill.customerMobile ? `Mob.: ${bill.customerMobile}` : "",
    isGst ? `GSTIN: ${bill.buyerGstin || "—"}` : "",
  ];
  put(1, 2, billTo.filter(Boolean).join("\n"), { bold: true, border: BOX, toRow: row + 1 });
  put(3, 3, ["Place of Supply", `M/s ${bill.customerName}`, placeOfSupply(bill)].filter(Boolean).join("\n"), { border: BOX, toRow: row + 1 });
  row++;
  sheet.getRow(row).height = 72;
  put(4, 4, bill.billNumber, { bold: true, align: "center", border: BOX });
  put(5, 5, billDay(bill.billDate), { bold: true, align: "center", border: BOX });
  row++;

  // Work
  ["Sr.No.", "Description", "Total Hours", "RATE", "Amount"].forEach((h, i) => put(i + 1, i + 1, h, { bold: true, align: "center", border: BOX }));
  row++;
  for (const r of billRows(bill)) {
    put(1, 1, r.sr, { align: "center", border: SIDES });
    put(2, 2, r.note ? `${r.text}\n${r.note}` : r.text, { border: SIDES });
    put(3, 3, r.hours ?? "", { align: "center", border: SIDES });
    put(4, 4, r.rate ?? "", { bold: true, align: "right", border: SIDES });
    put(5, 5, r.amount ?? "", { bold: true, align: "right", border: SIDES });
    if (r.note) sheet.getRow(row).height = 32;
    row++;
  }
  for (const t of billTotalRows(bill)) {
    put(1, 2, "", { border: BOX });
    put(3, 3, t.detail ?? "", { align: "right", border: BOX });
    put(4, 4, t.label, { bold: true, align: "right", border: BOX });
    put(5, 5, t.value, { bold: true, align: "right", border: BOX });
    if (t.label.length > 16) sheet.getRow(row).height = 32;
    row++;
  }
  put(1, 4, "GRAND TOTAL", { bold: true, align: "center", border: BOX });
  put(5, 5, billMoney(bill.totalAmount), { bold: true, align: "right", border: BOX });
  row++;

  // Words, bank and notes on the left; signature on the right
  const bank = lh.bankAccount;
  const left: [string, boolean][] = [
    ["Amount Chargeable (in words)", false],
    [`₹ ${billWords(bill.totalAmount)}`, true],
    ...(bank
      ? ([
          [`Bank: ${bank.bankName}${bank.branch ? `, ${bank.branch}` : ""}`, false],
          [`A/c No: ${bank.accountNumber}   IFSC: ${bank.ifsc}`, true],
        ] as [string, boolean][])
      : []),
    ...(bill.notes ? ([[bill.notes, false]] as [string, boolean][]) : []),
  ];
  while (left.length < 5) left.push(["", false]);
  // Below the text, with empty rows tall enough to hold it. (Excel takes no WebP pictures.)
  const qrAt = lh.paymentQrUrl?.match(DATA_URI_RE) ? left.push(["Scan to pay", true]) : -1;
  if (qrAt > 0) for (let i = 0; i < 6; i++) left.push(["", false]);
  left.forEach(([text, bold], i) => {
    put(1, 3, text, { bold, border: SIDES });
    if (i === 0) put(4, 5, `For- ${lh.businessName}`, { bold: true, align: "center", border: SIDES });
    else if (i === left.length - 1) put(4, 5, "Authorised Signatory", { bold: true, align: "center", border: SIDES });
    else put(4, 5, "", { border: SIDES });
    if (i === 1) addLetterheadImage(workbook, sheet, lh.signatureUrl, { col: 3.5, row: row - 1 + 0.2 }, { width: 110, height: 40 });
    if (i === qrAt) addLetterheadImage(workbook, sheet, lh.paymentQrUrl, { col: 0.2, row: row - 1 + 0.1 }, { width: 110, height: 110 });
    row++;
  });
  for (let c = 1; c <= LAST_COL; c++) sheet.getCell(row, c).border = { top: BLACK };

  return workbook;
}

type RegisterRow = BillListRow;

const REGISTER_HEADERS = ["Bill No.", "Date", "Customer", "Type", "Site(s)", "Total", "Paid", "Pending", "Status"];
const REGISTER_LAST_COL = REGISTER_HEADERS.length;

/** The whole-business counterpart to buildBillWorkbook — one row per bill
 * instead of one workbook per bill, so an owner can hand a single .xlsx to
 * an accountant instead of downloading every bill individually. */
export function buildBillsRegisterWorkbook(
  bills: RegisterRow[],
  meta: { businessName: string; from?: string; to?: string; truncatedAt?: number },
): ExcelJS.Workbook {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = meta.businessName;
  workbook.created = new Date();

  const sheet = workbook.addWorksheet("Bills Register", {
    views: [{ state: "frozen", ySplit: 4 }],
    pageSetup: { fitToPage: true, fitToWidth: 1, orientation: "landscape" },
  });

  sheet.columns = [
    { width: 16 },
    { width: 12 },
    { width: 26 },
    { width: 10 },
    { width: 28 },
    { width: 14 },
    { width: 14 },
    { width: 14 },
    { width: 14 },
  ];

  sheet.mergeCells(1, 1, 1, REGISTER_LAST_COL);
  const titleCell = sheet.getCell(1, 1);
  titleCell.value = `${meta.businessName} — Bills Register`;
  titleCell.font = { bold: true, size: 14, color: { argb: BLUE } };

  sheet.mergeCells(2, 1, 2, REGISTER_LAST_COL);
  const subtitleCell = sheet.getCell(2, 1);
  const range =
    meta.from || meta.to
      ? `${meta.from ? formatDate(new Date(meta.from)) : "the beginning"} to ${meta.to ? formatDate(new Date(meta.to)) : "now"}`
      : "All bills";
  subtitleCell.value = `${range} — generated ${formatDate(new Date())}`;
  subtitleCell.font = { italic: true, size: 10, color: { argb: MUTED } };

  if (meta.truncatedAt) {
    // A partial register must never look complete.
    sheet.mergeCells(3, 1, 3, REGISTER_LAST_COL);
    const notice = sheet.getCell(3, 1);
    notice.value = `INCOMPLETE: only the first ${meta.truncatedAt} bills are listed. Narrow the date range or filters and export again.`;
    notice.font = { bold: true, size: 10, color: { argb: "FFB91C1C" } };
  }

  const headerRow = 4;
  REGISTER_HEADERS.forEach((h, i) => {
    const cell = sheet.getCell(headerRow, i + 1);
    cell.value = h;
    cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
    cell.fill = solidFill(BLUE);
    cell.alignment = { horizontal: i >= 5 ? "right" : "left", vertical: "middle" };
    cell.border = thinBorder();
  });

  let row = headerRow + 1;

  bills.forEach((bill, i) => {
    // A draft or cancelled bill is listed, but nobody owes it.
    const issued = bill.lifecycle === "ISSUED";
    const status = issued ? bill.status : bill.lifecycle;
    const pending = issued ? dec(bill.totalAmount).minus(bill.paidAmount) : dec(0);
    const sites = [...new Set(bill.items.map((item) => item.siteName))].join(", ");
    const bg = i % 2 === 0 ? "FFFFFFFF" : "FFF8FAFC";

    const values: [number, string | number, "left" | "right"][] = [
      [1, bill.billNumber, "left"],
      [2, formatDate(bill.billDate), "left"],
      [3, bill.customer.companyName ? `${bill.customer.name} (${bill.customer.companyName})` : bill.customer.name, "left"],
      [4, bill.billType === "GST" ? "GST" : "Non-GST", "left"],
      [5, sites || "—", "left"],
      [6, formatCurrency(bill.totalAmount.toNumber()), "right"],
      [7, formatCurrency(bill.paidAmount.toNumber()), "right"],
      [8, issued ? formatCurrency(pending.toNumber()) : "—", "right"],
      [9, status, "right"],
    ];
    values.forEach(([col, value, align]) => {
      const cell = sheet.getCell(row, col);
      cell.value = value;
      cell.alignment = { horizontal: align, vertical: "top" };
      cell.fill = solidFill(bg);
      cell.border = thinBorder();
      if (col === 8 && pending.gt("0.01")) cell.font = { color: { argb: RED } };
      if (!issued) cell.font = { color: { argb: MUTED } };
      else if (col === 9) {
        cell.font = { color: { argb: status === "PAID" ? "FF15803D" : status === "PARTIAL" ? "FFA16207" : RED } };
      }
    });
    row++;
  });

  row++;
  sheet.mergeCells(row, 1, row, 5);
  const totalLabelCell = sheet.getCell(row, 1);
  const live = bills.filter((b) => b.lifecycle === "ISSUED");
  const cancelled = bills.filter((b) => b.lifecycle === "CANCELLED").length;
  const drafts = bills.length - live.length - cancelled;
  const left = [cancelled && `${cancelled} cancelled`, drafts && `${drafts} draft`].filter(Boolean).join(", ");
  totalLabelCell.value = `Total Bills: ${live.length}${left ? ` (not counted: ${left})` : ""}`;
  totalLabelCell.font = { bold: true };
  totalLabelCell.alignment = { horizontal: "right" };

  // Column totals are exact decimal sums (never a running float total).
  const totalAmount = sum(live.map((b) => b.totalAmount));
  const totalPaid = sum(live.map((b) => b.paidAmount));
  const summaryCells: [number, string, string?][] = [
    [6, formatCurrency(totalAmount.toNumber())],
    [7, formatCurrency(totalPaid.toNumber())],
    [8, formatCurrency(totalAmount.minus(totalPaid).toNumber()), RED],
  ];
  summaryCells.forEach(([col, value, color]) => {
    const cell = sheet.getCell(row, col);
    cell.value = value;
    cell.font = { bold: true, color: color ? { argb: color } : undefined };
    cell.alignment = { horizontal: "right" };
  });

  return workbook;
}
