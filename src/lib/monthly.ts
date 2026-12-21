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
