import { getMonthlyAlerts, hiresFor, hireTotal } from "./monthly";
import { db } from "@/lib/db";
import { dec, round2, sum, toNumber } from "@/lib/money";
import { LIVE_BILL } from "@/lib/services/billLifecycle";
import { billTotalsByCustomer } from "@/lib/services/financials";
import { getSiteTotals, getUnbilledWorkByCustomer, getUnpricedWork, getWorkAtSetRates, getWorkTotals } from "@/lib/services/siteAnalysis";
import { computeServiceStatus, latestBasic } from "@/lib/services/serviceStatus";
import { getSalaryCostsForMonth, getTotalSalaryDue } from "@/lib/services/salary";
import { businessDay } from "@/lib/monthly";
import { currentMonthRange } from "@/lib/utils/dates";

const TREND_MONTHS = 6;

/** Registration number is optional — omit the parenthetical entirely
 * rather than printing "(null)" in an alert message. */
/**
 * The dashboard's reporting window (the date filter at the top of the screen). Inclusive at both
 * ends: `from` is the first day's 00:00, `to` the last day's 23:59:59.999 — in UTC, which is how
 * every work / bill / payment date is stored (the UTC midnight of the chosen day).
 * Omitted = the current calendar month, which is what every figure meant before the filter.
 */
export type DashboardRange = { from: Date; to: Date };

const DAY = 86_400_000;

/** yyyy-MM-dd strings -> an inclusive UTC range. */
export function dashboardRangeFromDays(from: string, to: string): DashboardRange {
  return { from: new Date(`${from}T00:00:00.000Z`), to: new Date(`${to}T23:59:59.999Z`) };
}

function resolveRange(range?: DashboardRange): DashboardRange {
  if (range) return range;
  const { start, end } = currentMonthRange();
  return { from: start, to: end };
}

/** The window of the same length immediately before `r` ("vs previous period"). */
function previousRange(r: DashboardRange): DashboardRange {
  const length = r.to.getTime() - r.from.getTime();
  const to = new Date(r.from.getTime() - 1);
  return { from: new Date(to.getTime() - length), to };
}

/** Whole days in the range (a 1-30 Nov window is 30). */
export function rangeDays(r: DashboardRange) {
  return Math.max(1, Math.round((r.to.getTime() - r.from.getTime() + 1) / DAY));
}

function machineLabel(name: string, machineNumber: string | null) {
  return machineNumber ? `${name} (${machineNumber})` : name;
}

const COMPONENT_ALERT_LEAD_HOURS = 15;
const COMPONENT_ALERTS_LIMIT = 8;

/**
 * Per-component predictive maintenance check — cross-references each
 * machine's live hour meter against every catalog component that has a
 * configured interval (see GUIDE_INTERVAL_HOURS in serviceRecords.ts,
 * sourced from the general excavator maintenance interval guide), using
 * whichever service record last actually serviced that specific component
 * (falling back to the machine's starting hour meter if it never has been).
 * Surfaces a warning starting COMPONENT_ALERT_LEAD_HOURS before the
 * projected due hour, and a danger once past it — this is what feeds "tell
 * admin ahead of time this part needs checking" into the alert feed. Always
 * computed live off current data rather than on a fixed schedule, so it's
 * automatically fresh whenever the admin actually looks (dashboard load,
 * machine going idle, evening check-in — all just page views of the same
 * live numbers).
 *
 * A component with no service history at all projects forward from the
 * machine's *current* hour meter, not its starting one — servicing this
 * granular wasn't necessarily tracked in the app before today, so assuming
 * it was neglected since hour 0 would flood a machine with years of
 * untracked history in false "overdue" alerts the moment this feature
 * ships. Once a real service is logged for a component, its actual hour
 * meter takes over and drives the real projection from then on.
 */
async function getComponentMaintenanceAlerts(businessId: string) {
  const [excavators, catalog, serviceRecordItems] = await Promise.all([
    db.excavator.findMany({
      where: { businessId, isArchived: false },
      select: { id: true, name: true, machineNumber: true, currentHourMeter: true },
    }),
    db.serviceItem.findMany({
      where: { businessId, defaultIntervalHours: { not: null } },
      select: { id: true, name: true, defaultIntervalHours: true },
    }),
    db.serviceRecordItem.findMany({
      where: { done: true, serviceRecord: { businessId } },
      select: {
        serviceItemId: true,
        serviceRecord: { select: { excavatorId: true, hourMeterAtService: true, serviceDate: true } },
      },
      orderBy: { serviceRecord: { serviceDate: "desc" } },
    }),
  ]);

  if (excavators.length === 0 || catalog.length === 0) return [];

  // Most recent (first seen, since sorted desc) hour meter this exact
  // component was actually serviced at, per machine.
  const lastServicedHour = new Map<string, number>();
  for (const sri of serviceRecordItems) {
    const key = `${sri.serviceRecord.excavatorId}:${sri.serviceItemId}`;
    if (!lastServicedHour.has(key)) lastServicedHour.set(key, sri.serviceRecord.hourMeterAtService);
  }

  const due: { level: "warning" | "danger"; message: string; href: string; dueInHours: number }[] = [];
  for (const excavator of excavators) {
    for (const item of catalog) {
      if (item.defaultIntervalHours == null) continue;
      const lastHour = lastServicedHour.get(`${excavator.id}:${item.id}`) ?? excavator.currentHourMeter;
      const dueAtHour = lastHour + item.defaultIntervalHours;
      const dueInHours = Math.round((dueAtHour - excavator.currentHourMeter) * 100) / 100;
      if (dueInHours > COMPONENT_ALERT_LEAD_HOURS) continue;

      const label = machineLabel(excavator.name, excavator.machineNumber);
      due.push({
        level: dueInHours < 0 ? "danger" : "warning",
        message:
          dueInHours < 0
            ? `${item.name} on ${label} is overdue for service/inspection by ${Math.abs(dueInHours)} hrs`
            : `${item.name} on ${label} needs service/inspection soon — due in ${dueInHours} hrs`,
        href: `/excavators/detail?id=${excavator.id}&tab=service`,
        dueInHours,
      });
    }
  }

  return due
    .sort((a, b) => a.dueInHours - b.dueInHours)
    .slice(0, COMPONENT_ALERTS_LIMIT)
    .map(({ level, message, href }) => ({ level, message, href }));
}

/** Full alert list for the header bell dropdown — same shape as
 * getDashboardSummary's alerts, but computed standalone (no revenue/payment
 * aggregates) since every page renders the bell, not just the dashboard.
 * Idle-machine notices are deliberately excluded — those live on the
 * machine's own detail page instead, not in the global feed. */
export async function getAlerts(businessId: string) {
  const [business, excavators, pendingLogsCount, pendingWorkRequestsCount, activeWorkRequests, componentAlerts] =
    await Promise.all([
      db.business.findUniqueOrThrow({
        where: { id: businessId },
        select: { defaultServiceIntervalHrs: true, maintenanceAlertThresholdHrs: true },
      }),
      db.excavator.findMany({
        where: { businessId, isArchived: false },
        select: {
          id: true,
          name: true,
          machineNumber: true,
          currentHourMeter: true,
          startingHourMeter: true,
          serviceIntervalHrs: true,
          serviceRecords: latestBasic,
        },
      }),
      db.dailyWorkLog.count({ where: { status: "PENDING", workSession: { businessId } } }),
      db.operatorWorkRequest.count({ where: { status: "PENDING", businessId } }),
      db.operatorWorkRequest.findMany({
        where: { status: "ACTIVE", businessId },
        select: {
          excavatorId: true,
          excavator: { select: { name: true, machineNumber: true } },
          operator: { select: { name: true } },
          startHourMeter: true,
        },
      }),
      // Run alongside the rest instead of after — it doesn't depend on any
      // of these results, so there's no reason to pay for it as a second
      // sequential round-trip.
      getComponentMaintenanceAlerts(businessId),
    ]);

  const alerts: { level: "warning" | "danger"; message: string; href: string }[] = await getMonthlyAlerts(businessId);
  if (pendingLogsCount > 0) {
    alerts.push({
      level: "warning",
      message: `${pendingLogsCount} operator reading${pendingLogsCount === 1 ? "" : "s"} waiting for approval`,
      href: "/operators/approvals",
    });
  }
  if (pendingWorkRequestsCount > 0) {
    alerts.push({
      level: "warning",
      message: `${pendingWorkRequestsCount} operator-reported job${pendingWorkRequestsCount === 1 ? "" : "s"} waiting for approval`,
      href: "/operators/approvals",
    });
  }
  for (const req of activeWorkRequests) {
    alerts.push({
      level: "warning",
      message: `${machineLabel(req.excavator.name, req.excavator.machineNumber)} started by ${req.operator.name} at ${req.startHourMeter} hrs`,
      href: `/excavators/detail?id=${req.excavatorId}`,
    });
  }
  for (const excavator of excavators) {
    const lastService = excavator.serviceRecords[0] ?? null;
    const serviceStatus = computeServiceStatus({
      currentHourMeter: excavator.currentHourMeter,
      startingHourMeter: excavator.startingHourMeter,
      serviceIntervalHrs: excavator.serviceIntervalHrs,
      businessDefaultIntervalHrs: business.defaultServiceIntervalHrs,
      lastServiceHourMeter: lastService?.hourMeterAtService,
      dueSoonThresholdHrs: business.maintenanceAlertThresholdHrs,
    });
    const href = `/excavators/detail?id=${excavator.id}`;
    if (serviceStatus.overdue) {
      alerts.push({
        level: "danger",
        message: `${machineLabel(excavator.name, excavator.machineNumber)} basic service is overdue by ${Math.abs(serviceStatus.dueInHours)} hrs`,
        href,
      });
    } else if (serviceStatus.dueSoon) {
      alerts.push({
        level: "warning",
        message: `${machineLabel(excavator.name, excavator.machineNumber)} basic service due in ${serviceStatus.dueInHours} hrs`,
        href,
      });
    }
  }

  alerts.push(...componentAlerts);

  return alerts;
}

/** The readings a job's hours come from (as in Site Analysis). A job without any is counted on its own totalHours. */
export const JOB_READINGS = { status: { in: ["APPROVED", "PENDING"] }, kind: "WORK" };

type DayHours = { at: Date; hours: number; excavatorId: string; attachment: string | null };

/**
 * Hours worked inside the range, one entry per day. The Hours card, its Detail and the hours chart
 * all add up these same entries, so they always agree.
 *
 * Approved daily logs count on their own date (an operator's reading counts once it is approved,
 * like everywhere else). A job recorded straight off the hour meter has no work reading
 * and so no per-day figures: its hours are spread evenly over the days it ran, and only the days
 * inside the range count.
 */
async function getDayHours(businessId: string, range: DashboardRange): Promise<DayHours[]> {
  const { from, to } = range;
  const [logs, jobs] = await Promise.all([
    db.dailyWorkLog.findMany({
      where: { status: "APPROVED", workSession: { businessId }, date: { gte: from, lte: to } },
      select: { date: true, hoursWorked: true, attachment: true, workSession: { select: { excavatorId: true, attachment: true } } },
    }),
    db.workSession.findMany({
      where: {
        businessId,
        dailyLogs: { none: JOB_READINGS },
        totalHours: { gt: 0 },
        startDate: { lte: to },
        OR: [{ startDate: { gte: from } }, { endDate: { gte: from } }],
      },
      select: { startDate: true, endDate: true, totalHours: true, excavatorId: true, attachment: true },
    }),
  ]);
  const entries: DayHours[] = logs.map((l) => ({
    at: l.date,
    hours: l.hoursWorked,
    excavatorId: l.workSession.excavatorId,
    attachment: l.attachment ?? l.workSession.attachment,
  }));
  for (const { startDate, endDate, totalHours, excavatorId, attachment } of jobs) {
    const start = startDate.getTime();
    const days = Math.max(1, Math.round(((endDate ?? startDate).getTime() - start) / DAY) + 1);
    for (let i = 0; i < days; i++) {
      const at = new Date(start + i * DAY);
      if (at >= from && at <= to) entries.push({ at, hours: totalHours / days, excavatorId, attachment });
    }
  }
  return entries;
}

const roundHours = (hours: number) => Math.round(hours * 100) / 100;
const totalHours = (entries: DayHours[]) => roundHours(entries.reduce((n, e) => n + e.hours, 0));

/** Backs the Hours card's Detail dialog: hours per machine in the range, and which attachment(s)
 * they were worked with. */
export async function getMachineHoursDetail(businessId: string, range?: DashboardRange) {
  const [entries, excavators] = await Promise.all([
    getDayHours(businessId, resolveRange(range)),
    db.excavator.findMany({
      where: { businessId, isArchived: false },
      select: { id: true, name: true, machineNumber: true },
      orderBy: { name: "asc" },
    }),
  ]);

  return excavators.map((e) => {
    const own = entries.filter((x) => x.excavatorId === e.id);
    const byAttachment = new Map<string, number>();
    for (const x of own) {
      const key = x.attachment?.trim() || "No attachment reported";
      byAttachment.set(key, (byAttachment.get(key) ?? 0) + x.hours);
    }
    return {
      ...e,
      hours: totalHours(own),
      // Only the attachments actually reported in use, never a forced Bucket/Breaker split.
      breakdown: [...byAttachment.entries()]
        .map(([attachment, hours]) => ({ attachment, hours: roundHours(hours) }))
        .sort((a, b) => b.hours - a.hours),
    };
  });
}

/** Up to this many days a chart shows one point per day, above it one per month. */
const DAILY_CHART_DAYS = 62;

/** The points of a chart over the range. The first and last month are cut to the range. */
function chartPoints({ from, to }: DashboardRange) {
  const daily = rangeDays({ from, to }) <= DAILY_CHART_DAYS;
  const withYear = !daily && from.getUTCFullYear() !== to.getUTCFullYear();
  const points: (DashboardRange & { label: string })[] = [];
  for (let start = from; start <= to; ) {
    const next = daily ? start.getTime() + DAY : Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 1);
    const label = start.toLocaleDateString("en-IN", {
      timeZone: "UTC",
      month: "short",
      ...(daily ? { day: "numeric" } : {}),
      ...(withYear ? { year: "2-digit" } : {}),
    });
    points.push({ from: start, to: new Date(Math.min(next - 1, to.getTime())), label });
    start = new Date(next);
  }
  return points;
}
const inPoint = (at: Date, p: DashboardRange) => at >= p.from && at <= p.to;

/** The chart values without the days that have not come yet, so a line ends today instead of dropping to
 * zero. A later day that does have a value stays, so the chart still adds up to its card. */
function untilToday(range: DashboardRange, valueOf: (p: DashboardRange) => number) {
  const today = Date.parse(businessDay());
  const points = chartPoints(range).map((p) => ({ label: p.label, future: p.from.getTime() > today, value: valueOf(p) }));
  return points.slice(0, points.findLastIndex((p) => !p.future || p.value !== 0) + 1);
}

/** Calendar day, with the time dropped — month buckets are day-based. */
const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());

function getTrendMonths() {
  const now = new Date();
  return Array.from({ length: TREND_MONTHS }).map((_, i) => {
    const d = new Date(now.getFullYear(), now.getMonth() - (TREND_MONTHS - 1 - i), 1);
    return { year: d.getFullYear(), month: d.getMonth(), label: d.toLocaleString("en-IN", { month: "short" }) };
  });
}

/** Hours chart: over the range, or the last 6 months without one (older apps). */
export async function getMonthlyHoursTrend(businessId: string, range?: DashboardRange) {
  if (range) {
    const entries = await getDayHours(businessId, range);
    return untilToday(range, (p) => totalHours(entries.filter((e) => inPoint(e.at, p)))).map((p) => ({ month: p.label, hours: p.value }));
  }
  const months = getTrendMonths();
  const rangeStart = new Date(months[0].year, months[0].month, 1);
  const last = months[months.length - 1]!;
  const rangeEnd = new Date(last.year, last.month + 1, 1);

  const [logs, sessionsWithoutLogs] = await Promise.all([
    db.dailyWorkLog.findMany({
      where: { status: "APPROVED", workSession: { businessId }, date: { gte: rangeStart } },
      select: { date: true, hoursWorked: true },
    }),
    // A job billed straight off the start/end hour meter never gets a daily
    // log, so the query above cannot see it — counting only logs leaves this
    // chart flat for an owner who records work that way, while the Hours card
    // (getDayHours) counts both sources.
    db.workSession.findMany({
      where: {
        businessId,
        dailyLogs: { none: JOB_READINGS },
        totalHours: { gt: 0 },
        startDate: { lt: rangeEnd },
      },
      select: { startDate: true, endDate: true, totalHours: true },
    }),
  ]);

  // Such a job has no per-day breakdown, so its hours are spread evenly over
  // the days it ran: one spanning two months shows in both, and is still
  // counted exactly once across the series rather than in full in each.
  const directByMonth = new Map<string, number>();
  for (const s of sessionsWithoutLogs) {
    const from = startOfDay(s.startDate);
    const to = startOfDay(s.endDate ?? s.startDate);
    const days = Math.max(1, Math.round((to.getTime() - from.getTime()) / 86_400_000) + 1);
    const perDay = s.totalHours / days;
    for (let i = 0; i < days; i++) {
      const d = new Date(from.getFullYear(), from.getMonth(), from.getDate() + i);
      if (d < rangeStart || d >= rangeEnd) continue;
      const key = `${d.getFullYear()}-${d.getMonth()}`;
      directByMonth.set(key, (directByMonth.get(key) ?? 0) + perDay);
    }
  }

  return months.map(({ year, month, label }) => {
    const logged = logs
      .filter((log) => log.date.getFullYear() === year && log.date.getMonth() === month)
      .reduce((sum, log) => sum + log.hoursWorked, 0);
    const direct = directByMonth.get(`${year}-${month}`) ?? 0;
    return { month: label, hours: Math.round((logged + direct) * 100) / 100 };
  });
}

/** What the Revenue card, its chart and Business Profit are worked out from, for the whole window. */
async function loadRevenue(businessId: string, { from, to }: DashboardRange) {
  const [work, purchases, hires, business, machines, bills] = await Promise.all([
    getWorkAtSetRates(businessId, from, to),
    db.excavatorExpense.findMany({
      where: { businessId, type: "DIESEL", date: { gte: from, lte: to } },
      select: { excavatorId: true, date: true, amount: true },
    }),
    hiresFor(businessId),
    db.business.findUniqueOrThrow({ where: { id: businessId }, select: { dieselPricePerLitre: true } }),
    db.excavator.findMany({ where: { businessId }, select: { id: true, name: true }, orderBy: [{ name: "asc" }, { id: "asc" }] }),
    db.bill.findMany({
      where: { businessId, ...LIVE_BILL, billDate: { gte: from, lte: to } },
      select: {
        billDate: true, isDirect: true, subtotal: true, customTotal: true, discount: true,
        transportCharges: true, fuelCharges: true, extraCharges: true, bucketCharge: true, breakerCharge: true,
        deductTransport: true, deductFuel: true, deductExtra: true,
        items: { where: { workSessionId: null }, select: { amount: true } },
      },
    }),
  ]);
  return { work, purchases, hires, price: business.dieselPricePerLitre, machines, bills };
}

/**
 * REVENUE = hours worked x the site's set rate + monthly hire
 *         + bill lines not tied to logged work (Direct and Summary bills), by bill date
 *         + bill charges (transport, fuel, extra, bucket/breaker charge, minus discount), by bill date.
 *   GST is left out: it is collected for the government, not earned. A bill for logged work adds nothing:
 *   that work already counts on the day it was done.
 * Diesel is NOT taken off: it is an expense (see getProfitOverview), worked out here because it is costed per machine: its recorded diesel purchases when there are any, otherwise its litres x the diesel price from Settings. `period` is where that choice is made:
 * a chart passes its whole range, so that its points add up to the card.
 */
function revenueIn(data: Awaited<ReturnType<typeof loadRevenue>>, window: DashboardRange, period = window) {
  const work = data.work.filter((w) => inPoint(w.at, window));
  const hoursOf = (rows: typeof work, key: "hours" | "hireHours" | "unpricedHours" | "litres") => roundHours(rows.reduce((n, w) => n + w[key], 0));
  const machines = data.machines.map(({ id, name }) => {
    const own = work.filter((w) => w.excavatorId === id);
    const bought = data.purchases.filter((p) => p.excavatorId === id && inPoint(p.date, period));
    const litres = hoursOf(own, "litres");
    const diesel = bought.length
      ? sum(bought.filter((p) => inPoint(p.date, window)).map((p) => p.amount))
      : dec(data.price).times(litres);
    return {
      id,
      name,
      hours: hoursOf(own, "hours"),
      value: round2(sum(own.map((w) => w.value))).toNumber(),
      litres,
      fromPurchases: bought.length > 0,
      diesel: round2(diesel).toNumber(),
    };
  });
  const workValue = round2(sum(machines.map((m) => m.value)));
  const diesel = round2(sum(machines.map((m) => m.diesel)));
  const rental = hireTotal(data.hires, window.from, window.to);
  const bills = data.bills.filter((b) => inPoint(b.billDate, window));
  const billLines = round2(sum(bills.flatMap((b) => [b.customTotal, ...(b.isDirect ? [b.subtotal] : b.items.map((i) => i.amount))])));
  // A charge deducted from its bill is not income (nor does it lower the work's value, like customer diesel).
  const billCharges = round2(
    sum(
      bills.map((b) =>
        sum([
          b.deductTransport ? 0 : b.transportCharges,
          b.deductFuel ? 0 : b.fuelCharges,
          b.deductExtra ? 0 : b.extraCharges,
          b.bucketCharge,
          b.breakerCharge,
        ]).minus(dec(b.discount)),
      ),
    ),
  );
  // The same rent by machine: hireTotal adds whole paise, so these add up to `rental` exactly.
  const hires = data.machines
    .map(({ id, name }) => ({ id, name, rent: hireTotal(data.hires.filter((h) => h.excavatorId === id), window.from, window.to) }))
    .filter((h) => h.rent !== 0);
  return {
    revenue: round2(sum([workValue, rental, billLines, billCharges])).toNumber(),
    hours: hoursOf(work, "hours"),
    hireHours: hoursOf(work, "hireHours"),
    unpricedHours: hoursOf(work, "unpricedHours"),
    workValue: workValue.toNumber(),
    rental,
    hires,
    /** Direct and Summary bill lines, and bill charges less discounts. Both before GST. */
    billLines: billLines.toNumber(),
    billCharges: billCharges.toNumber(),
    /** An expense, not part of `revenue`. */
    diesel: diesel.toNumber(),
    dieselPricePerLitre: data.price == null ? null : toNumber(data.price),
    /** Litres that cost nothing here because no diesel price is set. */
    uncostedLitres: data.price == null ? roundHours(machines.filter((m) => !m.fromPurchases).reduce((n, m) => n + m.litres, 0)) : 0,
    machines: machines.filter((m) => m.hours || m.value || m.litres || m.diesel),
  };
}

/** Revenue chart, worked out like the Revenue card. Over the range, or the last 6 months without one
 * (older apps). */
export async function getMonthlyRevenueTrend(businessId: string, range?: DashboardRange) {
  if (range) {
    const data = await loadRevenue(businessId, range);
    return untilToday(range, (p) => revenueIn(data, p, range).revenue).map((p) => ({ month: p.label, revenue: p.value }));
  }
  const months = getTrendMonths().map((m) => {
    const { start, end } = currentMonthRange(new Date(m.year, m.month, 1));
    return { label: m.label, from: start, to: end };
  });
  const data = await loadRevenue(businessId, { from: months[0].from, to: months[months.length - 1]!.to });
  return months.map((m) => ({ month: m.label, revenue: revenueIn(data, m).revenue }));
}

function percentChange(current: number, previous: number): number | null {
  if (previous <= 0) return null; // nothing to meaningfully compare against
  return Math.round(((current - previous) / previous) * 1000) / 10;
}

export async function getDashboardSummary(businessId: string, range?: DashboardRange) {
  // "This month" / "last month" when no range is given (older apps); otherwise the chosen
  // window and the window of the same length right before it, for the trend badges.
  const { from: start, to: end } = resolveRange(range);
  let lastMonthStart: Date;
  let lastMonthEnd: Date;
  if (range) {
    ({ from: lastMonthStart, to: lastMonthEnd } = previousRange(range));
  } else {
    lastMonthEnd = new Date(start.getTime() - 1);
    lastMonthStart = new Date(lastMonthEnd.getFullYear(), lastMonthEnd.getMonth(), 1);
  }

  const [
    business,
    excavators,
    hoursThisMonth,
    hoursLastMonth,
    revenueAgg,
    receivedAgg,
    pendingBillsAgg,
    totalCustomers,
    allTimeAgg,
    pendingLogsCount,
    pendingWorkRequestsCount,
    activeWorkRequests,
    operatorSalaryDue,
    componentAlerts,
    siteTotals,
    receivedInRangeAgg,
    workInRange,
    revenueDetail,
    previousRevenue,
  ] = await Promise.all([
    db.business.findUniqueOrThrow({
      where: { id: businessId },
      select: { defaultServiceIntervalHrs: true, maintenanceAlertThresholdHrs: true, ownerName: true },
    }),
    db.excavator.findMany({
      where: { businessId, isArchived: false },
      include: {
        serviceRecords: latestBasic,
      },
    }),
    // Sums the actual work-session hours (not just DailyWorkLog rows) so a
    // session billed straight off the start/end hour meter — with no daily
    // log ever entered — still counts, instead of silently reading as 0.
    getDayHours(businessId, { from: start, to: end }).then(totalHours),
    getDayHours(businessId, { from: lastMonthStart, to: lastMonthEnd }).then(totalHours),
    db.bill.aggregate({
      where: { businessId, ...LIVE_BILL, billDate: { gte: start, lte: end } },
      _sum: { totalAmount: true, paidAmount: true, cgst: true, sgst: true, igst: true },
      _count: true,
    }),
    db.payment.aggregate({
      where: { businessId },
      _sum: { amount: true },
    }),
    // Totals of every unpaid/partial bill, summed in the database (exact
    // NUMERIC arithmetic) instead of loading each bill row.
    db.bill.aggregate({
      where: { businessId, ...LIVE_BILL, status: { in: ["UNPAID", "PARTIAL"] } },
      _sum: { totalAmount: true, paidAmount: true },
      _count: true,
    }),
    db.customer.count({ where: { businessId, isArchived: false } }),
    db.bill.aggregate({ where: { businessId, ...LIVE_BILL }, _sum: { totalAmount: true }, _count: true }),
    db.dailyWorkLog.count({ where: { status: "PENDING", workSession: { businessId } } }),
    db.operatorWorkRequest.count({ where: { status: "PENDING", businessId } }),
    db.operatorWorkRequest.findMany({
      where: { status: "ACTIVE", businessId },
      select: {
        excavatorId: true,
        excavator: { select: { name: true, machineNumber: true } },
        operator: { select: { name: true } },
        startHourMeter: true,
      },
    }),
    getTotalSalaryDue(businessId),
    // Run alongside the rest instead of after — see the same change in
    // getAlerts above for why.
    getComponentMaintenanceAlerts(businessId),
    // Site Analysis totals come from the Site Analysis service itself (no separate formulas here).
    getSiteTotals(businessId),
    // Money collected inside the window (the all-time figure above stays the one Pending uses).
    db.payment.aggregate({
      where: { businessId, date: { gte: start, lte: end } },
      _sum: { amount: true },
    }),
    getWorkTotals(businessId, start, end),
    loadRevenue(businessId, { from: start, to: end }).then((d) => revenueIn(d, { from: start, to: end })),
    loadRevenue(businessId, { from: lastMonthStart, to: lastMonthEnd }).then((d) => revenueIn(d, { from: lastMonthStart, to: lastMonthEnd })),
  ]);

  const hires = await hiresFor(businessId);
  const rentalAllTime = hireTotal(hires, new Date("1900-01-01"), new Date("9999-12-31"));
  // Work + hire + Direct/Summary bills, before GST and before any expense (see revenueIn).
  const revenueThisMonth = revenueDetail.revenue;
  const billedAndHire = round2(dec(revenueAgg._sum.totalAmount).plus(hireTotal(hires, start, end)));
  const amountReceived = round2(receivedAgg._sum.amount).toNumber();
  const amountReceivedInRange = round2(receivedInRangeAgg._sum.amount).toNumber();
  const pendingPayments = round2(dec(pendingBillsAgg._sum.totalAmount).minus(dec(pendingBillsAgg._sum.paidAmount))).toNumber();

  /**
   * "Total Amount" = every rupee of work on the books, invoiced or not.
   *
   * It used to be the sum of Bill.totalAmount alone, which left out work that
   * has been done and approved but not billed yet. Site Analysis values that
   * work at the site rates and counts it in its own Revenue and Pending, so
   * the two screens disagreed: the owner saw ₹X pending on Site Analysis and a
   * home total that did not include it. Adding the unbilled part here closes
   * that gap — bills still carry the billed money (including direct bills,
   * which belong to no work session and so never appear in the Site Analysis
   * engine), and `unbilledRevenue` adds the rest exactly once.
   */
  const billedAllTime = round2(allTimeAgg._sum.totalAmount).toNumber();
  const totalRevenueAllTime = round2(dec(billedAllTime).plus(dec(siteTotals.unbilledRevenue)).plus(rentalAllTime)).toNumber();
  /** Of that total, what has not been collected — the figure Site Analysis
   * calls Pending, over the whole business. */
  const pendingAmount = round2(dec(totalRevenueAllTime).minus(dec(amountReceived))).toNumber();
  // The same two figures for the window: its bills, its unbilled work and its rent. Pending takes off
  // what was paid on THOSE bills (whenever it was paid), so a payment for an older bill cannot make
  // it negative. Over all time both equal the all-time figures above.
  const totalAmountInRange = round2(billedAndHire.plus(dec(workInRange.unbilledRevenue))).toNumber();
  const pendingAmountInRange = round2(dec(totalAmountInRange).minus(dec(revenueAgg._sum.paidAmount))).toNumber();
  const billedInRange = round2(revenueAgg._sum.totalAmount);
  const gstInRange = round2(sum([revenueAgg._sum.cgst, revenueAgg._sum.sgst, revenueAgg._sum.igst]));
  /** The parts of the two figures above, for the card's Detail:
   * billedBeforeGst + gst = billed; billed + rental + unbilled = total; total - paid = pending. */
  // Which work has no rate: looked up only when there is some.
  const [unpricedRevenueWork, unpricedUnbilledWork] = await Promise.all([
    revenueDetail.unpricedHours > 0 ? getUnpricedWork(businessId, start, end, true) : [],
    workInRange.unpricedHours > 0 ? getUnpricedWork(businessId, start, end, false) : [],
  ]);
  const totalAmountDetail = {
    billsCount: revenueAgg._count,
    billed: billedInRange.toNumber(),
    billedBeforeGst: round2(billedInRange.minus(gstInRange)).toNumber(),
    gst: gstInRange.toNumber(),
    rental: round2(billedAndHire.minus(billedInRange)).toNumber(),
    unbilled: round2(workInRange.unbilledRevenue).toNumber(),
    unbilledHours: workInRange.unbilledHours,
    unpricedHours: workInRange.unpricedHours,
    unpricedWork: unpricedUnbilledWork,
    paid: round2(revenueAgg._sum.paidAmount).toNumber(),
  };
  const revenueTrendPct = percentChange(revenueThisMonth, previousRevenue.revenue);
  const hoursTrendPct = percentChange(hoursThisMonth, hoursLastMonth);

  const excavatorsWithStatus = excavators.map((excavator) => {
    const lastService = excavator.serviceRecords[0] ?? null;
    const serviceStatus = computeServiceStatus({
      currentHourMeter: excavator.currentHourMeter,
      startingHourMeter: excavator.startingHourMeter,
      serviceIntervalHrs: excavator.serviceIntervalHrs,
      businessDefaultIntervalHrs: business.defaultServiceIntervalHrs,
      lastServiceHourMeter: lastService?.hourMeterAtService,
      dueSoonThresholdHrs: business.maintenanceAlertThresholdHrs,
    });

    return { excavator, serviceStatus };
  });

  const cards = {
    totalExcavators: excavators.length,
    working: excavators.filter((e) => e.status === "WORKING").length,
    idle: excavators.filter((e) => e.status === "IDLE").length,
    underService: excavators.filter((e) => e.status === "SERVICE").length,
    hoursThisMonth,
    hoursTrendPct,
    revenueThisMonth,
    revenueTrendPct,
    /** Every part of `revenueThisMonth`, for the card's Detail. */
    revenueDetail: { ...revenueDetail, unpricedWork: unpricedRevenueWork },
    amountReceived,
    /** Payments dated inside the selected window. `revenueThisMonth` / `hoursThisMonth` (and
     * their trends) are likewise for the selected window when one is given — the names are kept
     * so older installs keep working. */
    amountReceivedInRange,
    pendingPayments,
    pendingBillsCount: pendingBillsAgg._count,
    totalCustomers,
    /**
     * NOTE this field's MEANING changed, not its name or type: it now includes
     * unbilled work. Additive in the ADR-0005 sense — no field was removed or
     * renamed and nothing breaks — but an installed APK showing "Total Amount"
     * will start showing the larger figure without being updated. That is the
     * intended behaviour: the complaint was that the home total disagreed with
     * Site Analysis, and an old install should stop disagreeing too.
     */
    totalRevenueAllTime,
    /** The two parts of it, so a screen that wants only invoiced money (or
     * only the unbilled part) does not have to re-derive either. */
    billedRevenueAllTime: billedAllTime,
    unbilledRevenueAllTime: round2(dec(siteTotals.unbilledRevenue).plus(rentalAllTime)).toNumber(),
    pendingAmount,
    totalAmountInRange,
    pendingAmountInRange,
    totalAmountDetail,
    totalBillsCount: allTimeAgg._count,
    upcomingServices: excavatorsWithStatus.filter((e) => e.serviceStatus.dueSoon).length,
    operatorSalaryDue: toNumber(operatorSalaryDue),
    pendingApprovalsCount: pendingLogsCount + pendingWorkRequestsCount,
  };

  const alerts: { level: "warning" | "danger"; message: string; href: string }[] = await getMonthlyAlerts(businessId);
  if (pendingLogsCount > 0) {
    alerts.push({
      level: "warning",
      message: `${pendingLogsCount} operator reading${pendingLogsCount === 1 ? "" : "s"} waiting for approval`,
      href: "/operators/approvals",
    });
  }
  if (pendingWorkRequestsCount > 0) {
    alerts.push({
      level: "warning",
      message: `${pendingWorkRequestsCount} operator-reported job${pendingWorkRequestsCount === 1 ? "" : "s"} waiting for approval`,
      href: "/operators/approvals",
    });
  }
  for (const req of activeWorkRequests) {
    alerts.push({
      level: "warning",
      message: `${machineLabel(req.excavator.name, req.excavator.machineNumber)} started by ${req.operator.name} at ${req.startHourMeter} hrs`,
      href: `/excavators/detail?id=${req.excavatorId}`,
    });
  }
  for (const { excavator, serviceStatus } of excavatorsWithStatus) {
    const href = `/excavators/detail?id=${excavator.id}`;
    if (serviceStatus.overdue) {
      alerts.push({
        level: "danger",
        message: `${machineLabel(excavator.name, excavator.machineNumber)} basic service is overdue by ${Math.abs(serviceStatus.dueInHours)} hrs`,
        href,
      });
    } else if (serviceStatus.dueSoon) {
      alerts.push({
        level: "warning",
        message: `${machineLabel(excavator.name, excavator.machineNumber)} basic service due in ${serviceStatus.dueInHours} hrs`,
        href,
      });
    }
  }

  alerts.push(...componentAlerts);

  return { cards, alerts, ownerName: business.ownerName, siteTotals };
}

export type ActivityEvent = {
  id: string;
  kind: "work-started" | "work-stopped" | "bill" | "payment";
  message: string;
  detail: string;
  at: Date;
};

/** A merged, most-recent-first feed built from real rows across WorkSession,
 * Bill and Payment — no fabricated clock-time events, just what's genuinely
 * on record (dated to the day; exact time-of-day isn't tracked).
 *
 * With a range, events are picked and dated by the day they are FOR (work, bill or payment date),
 * like every other figure of the range. Without one, by when they were entered. */
export async function getRecentActivity(businessId: string, limit = 8, range?: DashboardRange): Promise<ActivityEvent[]> {
  const dates = range && { gte: range.from, lte: range.to };
  const [started, stopped, bills, payments] = await Promise.all([
    db.workSession.findMany({
      where: { businessId, startDate: dates },
      orderBy: range ? [{ startDate: "desc" }, { createdAt: "desc" }] : { createdAt: "desc" },
      take: limit,
      select: {
        id: true,
        createdAt: true,
        startDate: true,
        excavator: { select: { name: true } },
        site: { select: { name: true } },
        customer: { select: { name: true } },
      },
    }),
    db.workSession.findMany({
      where: { businessId, status: "COMPLETED", endDate: dates },
      orderBy: range ? [{ endDate: "desc" }, { updatedAt: "desc" }] : { updatedAt: "desc" },
      take: limit,
      select: { id: true, updatedAt: true, endDate: true, totalHours: true, excavator: { select: { name: true } }, customer: { select: { name: true } } },
    }),
    db.bill.findMany({
      where: { businessId, ...LIVE_BILL, billDate: dates },
      orderBy: range ? [{ billDate: "desc" }, { createdAt: "desc" }] : { createdAt: "desc" },
      take: limit,
      select: { id: true, createdAt: true, billDate: true, billNumber: true, totalAmount: true, customer: { select: { name: true } } },
    }),
    db.payment.findMany({
      where: { businessId, date: dates },
      orderBy: range ? [{ date: "desc" }, { createdAt: "desc" }] : { createdAt: "desc" },
      take: limit,
      select: { id: true, createdAt: true, date: true, amount: true, bill: { select: { billNumber: true, customer: { select: { name: true } } } } },
    }),
  ]);

  const events: ActivityEvent[] = [
    ...started.map((s) => ({
      id: `start-${s.id}`,
      kind: "work-started" as const,
      message: `${s.excavator.name} started work for ${s.customer.name}`,
      detail: s.site.name,
      at: range ? s.startDate : s.createdAt,
    })),
    ...stopped.map((s) => ({
      id: `stop-${s.id}`,
      kind: "work-stopped" as const,
      message: `${s.excavator.name} finished a job for ${s.customer.name}`,
      detail: `${s.totalHours} hrs total`,
      at: (range && s.endDate) || s.updatedAt,
    })),
    ...bills.map((b) => ({
      id: `bill-${b.id}`,
      kind: "bill" as const,
      message: `Bill ${b.billNumber} generated for ${b.customer.name}`,
      detail: `₹${toNumber(b.totalAmount).toLocaleString("en-IN")}`,
      at: range ? b.billDate : b.createdAt,
    })),
    ...payments.map((p) => ({
      id: `pay-${p.id}`,
      kind: "payment" as const,
      message: `₹${toNumber(p.amount).toLocaleString("en-IN")} received from ${p.bill.customer.name}`,
      detail: `Bill ${p.bill.billNumber}`,
      at: range ? p.date : p.createdAt,
    })),
  ];

  return events.sort((a, b) => b.at.getTime() - a.at.getTime()).slice(0, limit);
}

/** "Operator Performance": each operator's activity over the current
 * calendar month — real counts only (work days, hours, pending/rejected
 * readings), no fabricated score. */
export async function getOperatorPerformance(businessId: string) {
  const { start, end } = currentMonthRange();

  const operators = await db.operator.findMany({
    where: { businessId, isArchived: false },
    orderBy: { name: "asc" },
    include: {
      assignedExcavators: { select: { name: true, machineNumber: true }, take: 1 },
    },
  });

  return Promise.all(
    operators.map(async (op) => {
      const [logs, pendingCount, rejectedCount] = await Promise.all([
        db.dailyWorkLog.findMany({
          where: {
            status: "APPROVED",
            date: { gte: start, lte: end },
            workSession: { businessId, operatorId: op.id },
          },
          select: { date: true, hoursWorked: true },
        }),
        db.dailyWorkLog.count({
          where: { status: "PENDING", workSession: { businessId, operatorId: op.id } },
        }),
        db.dailyWorkLog.count({
          where: {
            status: "REJECTED",
            date: { gte: start, lte: end },
            workSession: { businessId, operatorId: op.id },
          },
        }),
      ]);

      const workDays = new Set(logs.map((l) => l.date.toDateString())).size;
      const totalHours = Math.round(logs.reduce((sum, l) => sum + l.hoursWorked, 0) * 100) / 100;
      const avgHoursPerDay = workDays > 0 ? Math.round((totalHours / workDays) * 100) / 100 : 0;

      return {
        id: op.id,
        name: op.name,
        machineName: op.assignedExcavators[0]?.name ?? null,
        machineNumber: op.assignedExcavators[0]?.machineNumber ?? null,
        workDays,
        totalHours,
        avgHoursPerDay,
        pendingReadings: pendingCount,
        rejectedReadings: rejectedCount,
      };
    }),
  );
}

export type PaymentCollectionCustomer = { id: string; name: string; billed: number; paid: number; pending: number };

/** "Payment Collection": how many customers are fully paid vs. still owe
 * something, plus the totals for a stacked collected/pending progress bar
 * and the actual customer breakdown per bucket (shown on the dashboard only
 * once a bucket is tapped — see PaymentCollectionStatus). */
export async function getPaymentCollectionStatus(businessId: string, range?: DashboardRange) {
  // Per-customer billed/paid totals summed by the database (exact NUMERIC),
  // then one lookup for the names — no bill row ever loaded into memory.
  // With a range: only bills dated inside it.
  const perCustomer = range ? await billTotalsByCustomerInRange(businessId, range) : await billTotalsByCustomer(businessId);
  const customers = perCustomer.length
    ? await db.customer.findMany({
        where: { businessId, id: { in: perCustomer.map((c) => c.customerId) } },
        select: { id: true, name: true, companyName: true },
      })
    : [];
  const customerById = new Map(customers.map((c) => [c.id, c]));

  const paidCustomers: PaymentCollectionCustomer[] = [];
  const partialCustomers: PaymentCollectionCustomer[] = [];
  const overdueCustomers: PaymentCollectionCustomer[] = []; // "overdue" here = still owes, distinct bucket from "in progress" partial

  for (const row of perCustomer) {
    const customer = customerById.get(row.customerId);
    if (!customer) continue;
    const billed = dec(row._sum.totalAmount);
    const paid = dec(row._sum.paidAmount);
    const pending = billed.minus(paid);
    const entry: PaymentCollectionCustomer = {
      id: customer.id,
      name: customer.companyName ? `${customer.name} — ${customer.companyName}` : customer.name,
      billed: round2(billed).toNumber(),
      paid: round2(paid).toNumber(),
      pending: round2(pending).toNumber(),
    };
    if (pending.lte(0.01)) paidCustomers.push(entry);
    else if (paid.gt(0.01)) partialCustomers.push(entry);
    else overdueCustomers.push(entry);
  }

  // Name + id as the final tie-breakers keep the order deterministic.
  const byName = (a: PaymentCollectionCustomer, b: PaymentCollectionCustomer) =>
    a.name.localeCompare(b.name) || a.id.localeCompare(b.id);
  paidCustomers.sort((a, b) => b.billed - a.billed || byName(a, b));
  partialCustomers.sort((a, b) => b.pending - a.pending || byName(a, b));
  overdueCustomers.sort((a, b) => b.pending - a.pending || byName(a, b));

  const totalBilled = sum(perCustomer.map((c) => c._sum.totalAmount));
  const totalReceived = sum(perCustomer.map((c) => c._sum.paidAmount));

  return {
    paidCount: paidCustomers.length,
    partialCount: partialCustomers.length,
    overdueCount: overdueCustomers.length,
    totalBilled: round2(totalBilled).toNumber(),
    totalReceived: round2(totalReceived).toNumber(),
    totalPending: round2(totalBilled.minus(totalReceived)).toNumber(),
    paidCustomers,
    partialCustomers,
    overdueCustomers,
  };
}

/** billTotalsByCustomer, limited to bills dated inside the range. */
function billTotalsByCustomerInRange(businessId: string, range: DashboardRange) {
  return db.bill.groupBy({
    by: ["customerId"],
    where: { businessId, ...LIVE_BILL, billDate: { gte: range.from, lte: range.to } },
    _sum: { totalAmount: true, paidAmount: true },
  });
}

const OVERDUE_GRACE_DAYS = 15;
const DAY_MS = 86400000;

/** "Overdue Payment Alert": unpaid/partially-paid bills, oldest (and
 * therefore most overdue) first. "Overdue by N days" is measured from the
 * due date when the bill has one, otherwise from the bill date plus a grace
 * period, which avoids flagging a bill that was only just issued. */
export async function getOverduePayments(businessId: string, limit = 5) {
  const now = Date.now();
  // daysOverdue = floor((now - billDate) / 1 day) - grace > 0, i.e. the bill is
  // at least (grace + 1) whole days old. Filtering and limiting in the query
  // (oldest first) returns exactly the rows the old load-everything-then-
  // filter approach did, without reading the rest.
  const oldestAllowed = new Date(now - (OVERDUE_GRACE_DAYS + 1) * DAY_MS);
  const unpaid = { businessId, ...LIVE_BILL, status: { in: ["UNPAID", "PARTIAL"] } };
  const select = {
    id: true,
    billNumber: true,
    billDate: true,
    dueDate: true,
    totalAmount: true,
    paidAmount: true,
    customer: { select: { id: true, name: true } },
  } as const;
  const [undated, dated] = await Promise.all([
    db.bill.findMany({
      where: { ...unpaid, dueDate: null, billDate: { lte: oldestAllowed } },
      orderBy: [{ billDate: "asc" }, { id: "asc" }],
      take: limit,
      select,
    }),
    db.bill.findMany({
      where: { ...unpaid, dueDate: { lte: new Date(now - DAY_MS) } },
      orderBy: [{ dueDate: "asc" }, { id: "asc" }],
      take: limit,
      select,
    }),
  ]);
  const daysOverdue = (b: { billDate: Date; dueDate: Date | null }) =>
    b.dueDate ? Math.floor((now - b.dueDate.getTime()) / DAY_MS) : Math.floor((now - b.billDate.getTime()) / DAY_MS) - OVERDUE_GRACE_DAYS;

  // Both lists are already oldest first, and the sort keeps equals in order.
  const bills = [...undated, ...dated].sort((a, b) => daysOverdue(b) - daysOverdue(a)).slice(0, limit);
  return bills.map((b) => ({
    billId: b.id,
    billNumber: b.billNumber,
    customerId: b.customer.id,
    customerName: b.customer.name,
    pending: round2(dec(b.totalAmount).minus(dec(b.paidAmount))).toNumber(),
    daysOverdue: daysOverdue(b),
  }));
}

/** "Top Customers": ranked by their bills plus their work not billed yet (at site rates), with how much
 * of that is still to collect. Bills alone would hide a customer until the first bill is made. With a
 * range, bills count by bill date and work by work date, like Total Amount. Customers whose work has no
 * value (no rate, or a machine on monthly rent) come last, by hours. */
export async function getTopCustomersByRevenue(businessId: string, limit = 5, range?: DashboardRange) {
  const perCustomer = range ? await billTotalsByCustomerInRange(businessId, range) : await billTotalsByCustomer(businessId);

  const work = await getUnbilledWorkByCustomer(businessId, range);
  const bills = new Map(perCustomer.map((c) => [c.customerId, c._sum]));

  const top = [...new Set([...bills.keys(), ...work.keys()])]
    .map((customerId) => {
      const { amount = dec(0), hours = 0 } = work.get(customerId) ?? {};
      const received = dec(bills.get(customerId)?.paidAmount);
      const revenue = dec(bills.get(customerId)?.totalAmount).plus(amount);
      return {
        customerId,
        revenue: round2(revenue).toNumber(),
        received: round2(received).toNumber(),
        pending: round2(revenue.minus(received)).toNumber(),
        unbilledHours: hours,
      };
    })
    .filter((c) => c.revenue > 0 || c.unbilledHours > 0)
    .sort((a, b) => b.revenue - a.revenue || b.unbilledHours - a.unbilledHours || a.customerId.localeCompare(b.customerId))
    .slice(0, limit);
  if (top.length === 0) return [];

  const customers = await db.customer.findMany({
    where: { businessId, id: { in: top.map((t) => t.customerId) } },
    select: { id: true, name: true },
  });
  const nameById = new Map(customers.map((c) => [c.id, c.name]));

  return top.map((t) => ({
    customerId: t.customerId,
    name: nameById.get(t.customerId) ?? "",
    revenue: t.revenue,
    received: t.received,
    pending: t.pending,
    unbilledHours: t.unbilledHours,
  }));
}

/**
 * "Business Profit Overview" for the range (default: this calendar month).
 *
 * REVENUE = the Revenue card, to the paisa (see revenueIn): work at set rates + monthly rent + Direct and
 *   Summary bills + bill charges, before GST.
 * EXPENSES = operator salary (monthly cost prorated by days, never for days after today)
 *          + maintenance (service records' cost + Repair / Service / Parts / Tyres expenses)
 *          + diesel, per machine: the diesel purchases recorded for it in the period when there are
 *            any, otherwise the litres recorded on its work x the diesel price from Settings
 *          + other recorded expenses (Transport / Other).
 * ACTUAL PROFIT = REVENUE - EXPENSES.
 * Direct and Summary bills are for work that was never logged; one made for logged work would count twice.
 */
export async function getProfitOverview(businessId: string, range?: DashboardRange) {
  const { from: start, to: end } = resolveRange(range);
  const inRange = { gte: start, lte: end };

  const [earned, serviceAgg, expenses, salaryCostRaw] =
    await Promise.all([
      loadRevenue(businessId, { from: start, to: end }).then((d) => revenueIn(d, { from: start, to: end })),
      db.serviceRecord.aggregate({ where: { businessId, serviceDate: inRange }, _sum: { cost: true } }),
      db.excavatorExpense.groupBy({
        by: ["type"],
        where: { businessId, date: inRange },
        _sum: { amount: true },
      }),
      range ? salaryCostForRange(businessId, range) : salaryCostForMonth(businessId, start.getFullYear(), start.getMonth()),
    ]);

  // ---- revenue ----
  const revenue = dec(earned.revenue);

  // ---- expenses ----
  const salaryCost = round2(salaryCostRaw);
  const typeSum = (types: string[]) =>
    sum(expenses.filter((e) => types.includes(e.type)).map((e) => e._sum.amount));
  const serviceCost = round2(serviceAgg._sum.cost);
  const repairCost = round2(typeSum(["REPAIR", "SERVICE", "PARTS", "TYRES"]));
  const maintenanceCost = round2(serviceCost.plus(repairCost));
  const otherCost = round2(typeSum(["TRANSPORT", "OTHER"]));

  const expensesTotal = round2(sum([salaryCost, maintenanceCost, earned.diesel, otherCost]));
  const netProfit = round2(revenue.minus(expensesTotal));
  // A percentage, not money: computed from the exact 2-dp figures, rounded to 1 dp.
  const profitMarginPct = revenue.gt(0) ? Math.round((netProfit.toNumber() / revenue.toNumber()) * 1000) / 10 : 0;

  return {
    revenue: revenue.toNumber(),
    expenses: expensesTotal.toNumber(),
    netProfit: netProfit.toNumber(),
    profitMarginPct,
    breakdown: [
      { label: "Operator Salary", amount: salaryCost.toNumber() },
      { label: "Diesel", amount: earned.diesel },
      { label: "Maintenance", amount: maintenanceCost.toNumber() },
      { label: "Other Expenses", amount: otherCost.toNumber() },
    ].filter((b) => b.amount > 0),
    /** Every input of the calculation, for the Detail view. */
    details: {
      from: start.toISOString().slice(0, 10),
      to: end.toISOString().slice(0, 10),
      revenue: {
        // workValue + rental + otherBillLines + charges = revenue.
        workValue: earned.workValue,
        rental: earned.rental,
        otherBillLines: earned.billLines,
        charges: earned.billCharges,
        workHours: earned.hours,
        unpricedHours: earned.unpricedHours,
        unpricedWork: earned.unpricedHours > 0 ? await getUnpricedWork(businessId, start, end, true) : [],
        // For older apps, whose Detail shows these.
        work: round2(dec(earned.workValue).plus(earned.rental)).toNumber(),
        workBilled: 0,
        workUnbilled: earned.workValue,
      },
      expenses: {
        salary: salaryCost.toNumber(),
        service: serviceCost.toNumber(),
        repairs: repairCost.toNumber(),
        diesel: earned.diesel,
        dieselPricePerLitre: earned.dieselPricePerLitre,
        uncostedLitres: earned.uncostedLitres,
        dieselMachines: earned.machines
          .filter((m) => m.fromPurchases || m.litres > 0)
          .map((m) => ({
            id: m.id,
            name: m.name,
            litres: m.litres,
            method: m.fromPurchases ? ("purchases" as const) : earned.dieselPricePerLitre == null ? ("no-price" as const) : ("litres" as const),
            cost: m.diesel,
          })),
        other: otherCost.toNumber(),
      },
    },
  };
}

/** A month's operator salary cost: base + bonus for every operator (the accrued cost of payroll). */
async function salaryCostForMonth(businessId: string, year: number, month: number) {
  const breakdown = await getSalaryCostsForMonth(businessId, year, month);
  // dec() accepts the salary service's amounts whether it hands back numbers or Decimals.
  return sum(breakdown.map((op) => dec(op.baseSalary).plus(dec(op.bonus))));
}

/**
 * Salary cost of a date range: each calendar month it touches contributes its monthly cost in
 * proportion to the days of that month inside the range (a whole month counts in full, 1-15 Nov
 * counts 15/30 of November). Days after today are left out — no salary has been earned for them —
 * and so are the days before an operator joined.
 */
export async function salaryCostForRange(businessId: string, range: DashboardRange, now = new Date()) {
  const end = Math.min(range.to.getTime(), Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 23, 59, 59, 999));
  if (end < range.from.getTime()) return dec(0);
  const parts: Promise<ReturnType<typeof dec>[]>[] = [];
  let y = range.from.getUTCFullYear();
  let m = range.from.getUTCMonth();
  // At most 60 months: the API refuses longer ranges, this is a backstop.
  for (let i = 0; i < 60; i++) {
    const monthStart = Date.UTC(y, m, 1);
    if (monthStart > end) break;
    const monthEnd = Date.UTC(y, m + 1, 1) - 1;
    const daysInMonth = Math.round((monthEnd + 1 - monthStart) / DAY);
    const daysFrom = (start: number) => Math.max(0, Math.round((Math.min(end, monthEnd) + 1 - Math.max(start, monthStart)) / DAY));
    const overlap = daysFrom(range.from.getTime());
    if (overlap > 0) {
      parts.push(
        getSalaryCostsForMonth(businessId, y, m).then((operators) =>
          operators.map((op) => {
            const paidDays = daysFrom(Math.max(range.from.getTime(), Date.parse(op.startsFrom.toISOString().slice(0, 10))));
            return dec(op.baseSalary).times(paidDays).plus(dec(op.bonus).times(overlap)).div(daysInMonth);
          }),
        ),
      );
    }
    m += 1;
    if (m === 12) {
      m = 0;
      y += 1;
    }
  }
  return sum((await Promise.all(parts)).flat());
}
