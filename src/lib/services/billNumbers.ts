import { randomBytes } from "node:crypto";
import type { Tx } from "@/lib/tx";

/**
 * Document numbers. Each series is one BillNumberSequence row; the upsert locks it until the
 * transaction ends, so two people can never be given the same number, and a rolled-back bill does
 * not use one up.
 */

const pad = (n: number) => String(n).padStart(4, "0");

/** "26-27": the Indian financial year (1 April to 31 March) of a stored (UTC midnight) date. */
export function financialYear(date: Date): string {
  const start = date.getUTCMonth() >= 3 ? date.getUTCFullYear() : date.getUTCFullYear() - 1;
  return `${pad2(start)}-${pad2(start + 1)}`;
}
const pad2 = (y: number) => String(y % 100).padStart(2, "0");

export const NON_GST_SERIES = { type: "NON_GST", prefix: "NG-" };
export const QUOTATION_SERIES = { type: "QUOTATION", prefix: "QT-" };
/** GST invoices restart at 0001 every financial year. */
export const gstSeries = (billDate: Date) => {
  const fy = financialYear(billDate);
  return { type: `GST-${fy}`, prefix: `INV/${fy}/` };
};

export const seriesNumber = (prefix: string, n: number) => `${prefix}${pad(n)}`;

/** The next free number of a series; one already used by hand is skipped. null after 50 taken in a row. */
export async function nextNumber(
  tx: Tx,
  businessId: string,
  series: { type: string; prefix: string },
  taken: (candidate: string) => Promise<boolean>,
): Promise<string | null> {
  for (let attempt = 0; attempt < 50; attempt++) {
    const seq = await tx.billNumberSequence.upsert({
      where: { businessId_type: { businessId, type: series.type } },
      create: { businessId, ...series, lastNumber: 1 },
      update: { lastNumber: { increment: 1 } },
    });
    const candidate = seriesNumber(seq.prefix, seq.lastNumber);
    if (!(await taken(candidate))) return candidate;
  }
  return null;
}

/** A draft has a stand-in number; the real one is given when the bill is issued, so an abandoned
 * draft never leaves a hole in the series. */
export const draftNumber = () => `DRAFT-${randomBytes(4).toString("hex").toUpperCase()}`;
export const isDraftNumber = (n: string) => /^DRAFT-[0-9A-F]{8}$/.test(n);
