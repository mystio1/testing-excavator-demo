import { Prisma } from "@/generated/prisma/client";
import { db } from "@/lib/db";
import { entriesCte, parseRange } from "@/lib/services/siteAnalysis";
import { MAX_BILL_ROWS } from "@/lib/validation/bill";

/** One machine's unbilled work on one day with one tool, ready to be a Summary Bill row. */
export type RecordedLine = {
  excavatorId: string;
  siteName: string;
  /** yyyy-MM-dd */
  date: string;
  /** "" when the work was recorded without a tool. */
  attachment: string;
  hours: number;
  /** The site's rate in force that day; null when it has none for this tool. */
  rate: number | null;
};

export type RecordedLines = {
  lines: RecordedLine[];
  /** Diesel litres recorded per machine and day. */
  diesel: { excavatorId: string; date: string; litres: number }[];
  /** Hand-made bills (Summary / Direct) already covering these machines and dates. They are not
   * linked to the recorded work, so its hours still look unbilled. */
  otherBills: string[];
};

export async function getRecordedLinesForBilling(
  businessId: string,
  f: { customerId: string; machineIds: string[]; from: string; to: string; billId?: string },
): Promise<RecordedLines> {
  const { from, to } = parseRange(f.from, f.to);
  const where = Prisma.sql`"customerId" = ${f.customerId} AND "excavatorId" IN (${Prisma.join(f.machineIds)})
    AND date >= ${from}::timestamp AND date <= ${to}::timestamp AND NOT billed
    -- work held by a draft bill is spoken for, though it is not billed yet
    AND NOT EXISTS (SELECT 1 FROM "BillItem" di WHERE di."workSessionId" = val."sessionId")`;
  const overlaps = { fromDate: { lte: to }, toDate: { gte: from } };
  const [lines, diesel, bills] = await Promise.all([
    db.$queryRaw<RecordedLine[]>(Prisma.sql`
      ${entriesCte({ businessId })},
      work AS (
        SELECT "excavatorId", "siteId", to_char(date, 'YYYY-MM-DD') AS day, hours, rate::float8 AS rate,
               (CASE wtype WHEN 'BUCKET' THEN 'Bucket' WHEN 'BREAKER' THEN 'Breaker'
                           ELSE initcap(trim(COALESCE(attachment, ''))) END) AS tool
        FROM val WHERE ${where} AND hours > 0
      )
      SELECT w."excavatorId", min(s.name) AS "siteName", w.day AS date, w.tool AS attachment,
             sum(w.hours)::float8 AS hours, w.rate
      FROM work w JOIN "Site" s ON s.id = w."siteId"
      GROUP BY w."excavatorId", w."siteId", w.day, w.tool, w.rate
      ORDER BY w.day, w."excavatorId", w.tool
      LIMIT ${MAX_BILL_ROWS}`),
    db.$queryRaw<RecordedLines["diesel"]>(Prisma.sql`
      ${entriesCte({ businessId })}
      SELECT "excavatorId", to_char(date, 'YYYY-MM-DD') AS date, sum(diesel)::float8 AS litres
      FROM val WHERE ${where} AND diesel > 0 GROUP BY 1, 2 ORDER BY 2, 1`),
    db.bill.findMany({
      where: {
        businessId,
        customerId: f.customerId,
        lifecycle: { not: "CANCELLED" },
        ...(f.billId ? { id: { not: f.billId } } : {}),
        OR: [
          { isDirect: true, excavatorId: { in: f.machineIds }, ...overlaps },
          { items: { some: { workSessionId: null, excavatorId: { in: f.machineIds }, ...overlaps } } },
        ],
      },
      select: { billNumber: true },
      orderBy: { billDate: "desc" },
      take: 5,
    }),
  ]);
  return { lines, diesel, otherBills: bills.map((b) => b.billNumber) };
}
