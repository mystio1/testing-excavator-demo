/** The one rule for where a day's reading starts: at the last ending reading of the job.
 * The entry forms fill it in and the server refuses anything else. */

type Reading = {
  date: string | Date;
  status: string;
  kind?: string;
  startHourMeter: number | null;
  endHourMeter: number | null;
};

const dayOf = (date: string | Date) => (typeof date === "string" ? date : date.toISOString()).slice(0, 10);

export type LastReading = {
  /** Where the reading for this day starts. */
  reading: number;
  /** False after days entered by clock time: the meter ran on since `reading`, nobody knows how far. */
  exact: boolean;
  /** Entering a missed day: the later reading it has to end before. */
  next: { date: string; reading: number } | null;
};

/** `readings` is everything on the job. Rejected readings and diesel-only entries do not count;
 * readings waiting for approval do. */
export function lastReadingFor(job: { startHourMeter: number }, readings: Reading[], date: string): LastReading {
  const day = dayOf(date);
  const work = readings
    .filter((r) => r.status !== "REJECTED" && r.kind !== "DIESEL_ONLY")
    .map((r) => ({ ...r, day: dayOf(r.date) }))
    .sort((a, b) => a.day.localeCompare(b.day));
  const earlier = work.filter((r) => r.day < day);
  const last = earlier.findLast((r) => r.endHourMeter != null);
  const later = work.find((r) => r.day > day && r.startHourMeter != null);
  return {
    reading: last?.endHourMeter ?? job.startHourMeter,
    exact: earlier.length === 0 || earlier.at(-1) === last,
    next: later ? { date: later.day, reading: later.startHourMeter! } : null,
  };
}
