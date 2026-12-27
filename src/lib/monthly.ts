export type Hire = { start: Date; end: Date | null; rate: number };
export function businessDay() {
  return new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
}

// Round cumulative paise, so daily shares sum exactly to the contractual rate.
export function earned(hire: Hire, from: Date, to: Date, today = businessDay()) {
  const first = new Date(Math.max(+hire.start, +from));
  const last = Math.min(+(hire.end ?? to), +to, Date.parse(today));
  let paise = 0;
  const rate = Math.round(hire.rate * 100);
  while (+first <= last) {
    const next = Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 1);
    const days = new Date(next - 1).getUTCDate();
    const through = new Date(Math.min(last, next - 1)).getUTCDate();
    paise += Math.round(rate * through / days) - Math.round(rate * (first.getUTCDate() - 1) / days);
    first.setTime(next);
  }
  return paise / 100;
}

const DAY = 86_400_000;
/** `start` moved on by n months, keeping its day (31 Jan + 1 month = 28/29 Feb). */
function addMonths(start: Date, n: number) {
  const y = start.getUTCFullYear(), m = start.getUTCMonth() + n;
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m, Math.min(start.getUTCDate(), last)));
}

export type HireMonth = { start: Date; end: Date };
/**
 * The oldest finished hire month that still needs its hour-meter reading, or null.
 * Hire months run from the start date (10 Jan - 9 Feb); a month is due the day after it ends, and
 * the last one as soon as the hire is ended. A hire from before readings existed has no opening
 * meter, so only its latest finished month is asked for: nobody can know the older readings.
 */
export function dueMonth(
  hire: { start: Date; end: Date | null; startMeter: number | null },
  lastReadingEnd: Date | null,
  today = businessDay(),
): HireMonth | null {
  if (!lastReadingEnd && hire.startMeter === null && hire.end) return null;
  const now = Date.parse(today);
  let latest: HireMonth | null = null;
  for (let k = 0; ; k++) {
    const start = addMonths(hire.start, k);
    let end = new Date(+addMonths(hire.start, k + 1) - DAY);
    const closing = !!hire.end && +end >= +hire.end;
    if (closing) end = hire.end!;
    if (+start > +end || !(closing ? +end <= now : +end < now)) return latest;
    if (!lastReadingEnd || +start > +lastReadingEnd) {
      latest = { start, end };
      if (lastReadingEnd || hire.startMeter !== null) return latest;
    }
    if (closing) return latest;
  }
}
