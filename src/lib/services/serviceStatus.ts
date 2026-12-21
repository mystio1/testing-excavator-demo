const DEFAULT_DUE_SOON_THRESHOLD_HOURS = 50;

type ServiceStatusInput = {
  currentHourMeter: number;
  startingHourMeter: number;
  serviceIntervalHrs: number | null;
  businessDefaultIntervalHrs: number;
  lastServiceHourMeter?: number | null;
  dueSoonThresholdHrs?: number;
};

// Only explicit interval completions supply the reference. Component deadlines
// and historical due snapshots do not override today's configured interval.
export const latestBasic = {
  where: { serviceType: "BASIC_INTERVAL" },
  orderBy: [{ createdAt: "desc" as const }, { id: "desc" as const }],
  take: 1,
};

export function computeServiceStatus(input: ServiceStatusInput) {
  const interval = input.serviceIntervalHrs ?? input.businessDefaultIntervalHrs;
  const lastServiceHour = input.lastServiceHourMeter ?? input.startingHourMeter;
  const nextDueHour = Math.round((lastServiceHour + interval) * 100) / 100;
  const dueInHours = Math.round((nextDueHour - input.currentHourMeter) * 100) / 100;
  const threshold = input.dueSoonThresholdHrs ?? DEFAULT_DUE_SOON_THRESHOLD_HOURS;

  return {
    interval,
    lastBasicReading: input.lastServiceHourMeter ?? null,
    nextDueHour,
    dueInHours,
    overdue: dueInHours < 0,
    dueSoon: dueInHours >= 0 && dueInHours <= threshold,
  };
}
