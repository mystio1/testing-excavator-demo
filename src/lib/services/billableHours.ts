import { dec, round2, sum, ZERO, type Decimal, type MoneyInput } from "@/lib/money";

type Log = { date: Date; hoursWorked: number };

/**
 * Hours to bill for a work record. With a minimum set on the machine, every working day counts at
 * least that many hours (a record without daily readings counts as one day). `worked` is set only
 * when the minimum raised the hours, so the bill can say so.
 */
export function billableHours(totalHours: MoneyInput, logs: Log[], minimumHours: MoneyInput | null) {
  const worked = round2(totalHours);
  const minimum = dec(minimumHours);
  if (minimum.lte(0) || worked.lte(0)) return { hours: worked, worked: null as Decimal | null };
  const days = new Map<string, Decimal>();
  for (const l of logs) {
    if (l.hoursWorked <= 0) continue;
    const day = l.date.toISOString().slice(0, 10);
    days.set(day, (days.get(day) ?? ZERO).plus(dec(l.hoursWorked)));
  }
  const parts = days.size > 0 ? [...days.values()] : [worked];
  const hours = round2(sum(parts.map((h) => (h.lt(minimum) ? minimum : h))));
  // Never below what was worked, whatever the readings add up to.
  return hours.gt(worked) ? { hours, worked } : { hours: worked, worked: null };
}

/** The readings billableHours needs (approved work only), for a WorkSession query. */
export const BILLABLE_LOGS = {
  where: { status: "APPROVED", kind: "WORK" },
  select: { date: true, hoursWorked: true },
} as const;
