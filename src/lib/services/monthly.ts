import { z } from "zod";
import type { Prisma } from "@/generated/prisma/client";
import { db } from "@/lib/db";
import { businessDay, dueMonth, earned, monthEndsBetween } from "@/lib/monthly";
import { dec, round2 } from "@/lib/money";
import { fail } from "@/lib/api-error";
import { recordAudit, type AuditActor } from "@/lib/audit";
import { lockOwnedExcavator, roundHours } from "./workSessions";

const DAY = 86_400_000;
const lastReading = { orderBy: { periodEnd: "desc" }, take: 1 } as const;
const date = z.iso.date().refine(v => v >= "1900-01-01" && v <= businessDay(), "Choose today or an earlier date");
const optional = z.string().trim().max(200).optional();
const meter = z.number("Enter the hour meter reading").min(0, "The reading cannot be negative").max(10_000_000, "Check the hour meter reading");
const terms = {
  startMeter: meter.nullish(),
  hourLimit: z.number().positive("Enter the hour limit").max(744, "A month has at most 744 hours").nullish(),
  extraRate: z.number().positive().max(1e7).multipleOf(0.01).nullish(),
  /** Whether to ask for the hour meter at the end of every hire month. Left out: no change (a new hire asks). */
  askReading: z.boolean().optional(),
};
const rate = z.number("Enter the monthly rate").positive("Enter the monthly rate").max(1e9).multipleOf(0.01);
export const monthlySchema = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("start"), date, rate,
    party: optional, location: optional, contact: optional, ...terms }),
  z.object({ mode: z.literal("update"), hireId: z.string().min(1), rate: rate.optional(), ...terms }),
  z.object({ mode: z.literal("end"), date, hireId: z.string().min(1) }),
  z.object({ mode: z.literal("resume"), date, hireId: z.string().min(1) }),
  /** Corrects one period, running or closed. `end` is only for a closed one. */
  z.object({ mode: z.literal("edit"), hireId: z.string().min(1), start: date, end: date.optional(), rate }),
]);

export async function hiresFor(businessId: string, excavatorId?: string) {
  const rows = await db.monthlyHire.findMany({
    where: { businessId, excavatorId },
    select: { start: true, end: true, rate: true, excavatorId: true,
      readings: { where: { extraDecision: "CHARGED" }, select: { periodEnd: true, extraAmount: true } } },
  });
  return rows.map(({ readings, ...r }) => ({ ...r, rate: Number(r.rate),
    extras: readings.map(x => ({ date: x.periodEnd, amount: Number(x.extraAmount) })) }));
}

/** Rent accrued in the range, plus the extra-hours charges of hire months that finished in it. */
export function hireTotal(rows: Awaited<ReturnType<typeof hiresFor>>, from: Date, to: Date) {
  return rows.reduce((n, row) => n + Math.round(earned(row, from, to) * 100) + row.extras.reduce(
    (x, e) => x + (+e.date >= +from && +e.date <= +to ? Math.round(e.amount * 100) : 0), 0), 0) / 100;
}

/** The machine's latest hire when it is closed, so it can be resumed; null while one is active. */
export async function getClosedHire(businessId: string, excavatorId: string) {
  const last = await db.monthlyHire.findFirst({ where: { businessId, excavatorId }, orderBy: { start: "desc" } });
  return last?.end ? { ...last, end: last.end, rate: Number(last.rate) } : null;
}

/** Every period the machine was on monthly hire, newest first, with the rent each has earned. */
export async function getHireHistory(businessId: string, excavatorId: string) {
  const rows = await db.monthlyHire.findMany({
    where: { businessId, excavatorId },
    orderBy: { start: "desc" },
    select: { id: true, excavatorId: true, start: true, end: true, rate: true, party: true, location: true, hourLimit: true,
      readings: { where: { extraDecision: "CHARGED" }, select: { periodEnd: true, extraAmount: true } } },
  });
  return rows.map(({ readings, excavatorId: machine, ...row }) => {
    const hire = { ...row, rate: Number(row.rate) };
    const extras = readings.map(x => ({ date: x.periodEnd, amount: Number(x.extraAmount) }));
    return { ...hire, earned: hireTotal([{ ...hire, excavatorId: machine, extras }], new Date("1900-01-01"), new Date("9999-12-31")) };
  });
}

export async function changeHire(
  businessId: string, excavatorId: string, input: z.infer<typeof monthlySchema>, actor: AuditActor,
) {
  return db.$transaction(async tx => {
    const machine = await lockOwnedExcavator(tx, businessId, excavatorId) &&
      await tx.excavator.findFirst({ where: { id: excavatorId, businessId, isArchived: false } });
    if (!machine) return fail("NOT_FOUND", "Machine not found");
    const where = { businessId, excavatorId };
    if (input.mode === "start") {
      const { rate, party, location, contact, startMeter, hourLimit, extraRate, askReading } = input;
      const start = new Date(input.date);
      const overlap = await tx.monthlyHire.findFirst({ where: { ...where, OR: [{ end: null }, { end: { gte: start } }] } });
      if (overlap) return fail("CONFLICT", "Choose a start date after the previous hire ends.");
      const after = await tx.monthlyHire.create({ data: { ...where, rate, party, location, contact, start,
        // Not asked for: the machine's meter as it stands now. The owner can correct it with the first reading.
        startMeter: startMeter ?? machine.currentHourMeter, hourLimit: hourLimit ?? null, extraRate: hourLimit ? extraRate ?? null : null,
        readingsOffSince: askReading === false ? start : null } });
      await recordAudit(tx, { businessId, actor, action: "monthlyHire.start", entityType: "MonthlyHire", entityId: after.id, after });
      return { ok: true };
    }
    if (input.mode === "resume") {
      const closed = await tx.monthlyHire.findFirst({ where, orderBy: { start: "desc" } });
      if (!closed?.end || closed.id !== input.hireId) {
        return fail("CONFLICT", "This monthly hire cannot be resumed any more. Reload and try again.");
      }
      const from = new Date(input.date);
      if (+from < +closed.end) return fail("CONFLICT", "Choose the day it was closed, or a later day.");
      const last = await tx.monthlyReading.findFirst({ where: { hireId: closed.id }, orderBy: lastReading.orderBy });
      if (+from > +closed.end + DAY) {
        // Days are left out, and a hire has no gaps: the same terms go on as a new hire from that day.
        const after = await tx.monthlyHire.create({ data: { ...closed, id: undefined, start: from, end: null, readingsFrom: null, readingsFromMeter: null,
          startMeter: Math.max(machine.currentHourMeter, last?.endMeter ?? 0), readingsOffSince: closed.readingsOffSince && from } });
        await recordAudit(tx, { businessId, actor, action: "monthlyHire.resume", entityType: "MonthlyHire", entityId: after.id, before: closed, after });
        return { ok: true };
      }
      // The closing reading of an unfinished month: that month goes on, so it is asked for at its real end.
      if (last && +last.periodEnd === +closed.end && !monthEndsBetween(closed.start, closed.end, closed.end)) {
        await tx.monthlyReading.delete({ where: { id: last.id } });
        await recordAudit(tx, { businessId, actor, action: "monthlyReading.delete", entityType: "MonthlyReading", entityId: last.id, before: last });
      }
      const after = await tx.monthlyHire.update({ where: { id: closed.id }, data: { end: null } });
      await recordAudit(tx, { businessId, actor, action: "monthlyHire.resume", entityType: "MonthlyHire", entityId: closed.id, before: closed, after });
      return { ok: true };
    }
    if (input.mode === "edit") {
      const before = await tx.monthlyHire.findFirst({ where: { ...where, id: input.hireId } });
      if (!before) return fail("NOT_FOUND", "Monthly hire not found");
      if (!!before.end !== !!input.end) return fail("CONFLICT", "This Monthly Mode was closed or resumed meanwhile. Reload and try again.");
      const start = new Date(input.start), end = input.end ? new Date(input.end) : null;
      if (end && +end < +start) return fail("VALIDATION_FAILED", "The end date cannot be before the start date.");
      const overlap = await tx.monthlyHire.findFirst({ where: { ...where, id: { not: before.id },
        AND: [{ OR: [{ end: null }, { end: { gte: start } }] }, end ? { start: { lte: end } } : {}] } });
      if (overlap) return fail("CONFLICT", "These dates overlap another Monthly Mode period of this machine.");
      const last = await tx.monthlyReading.findFirst({ where: { hireId: before.id }, orderBy: lastReading.orderBy });
      // Hire months are counted from the start date, so the saved readings would belong to other months.
      if (last && +start !== +before.start) {
        return fail("CONFLICT", "Hour meter readings are saved for this period. Remove them first to change the start date.");
      }
      if (last && end && +end !== +before.end! && (+end < +last.periodEnd ||
        (+last.periodEnd === +before.end! && !monthEndsBetween(before.start, before.end!, before.end!)))) {
        return fail("CONFLICT", "An hour meter reading is saved up to the old end date. Remove that reading first to change the end date.");
      }
      const after = await tx.monthlyHire.update({ where: { id: before.id }, data: { start, end, rate: input.rate,
        // Readings that were off from the first day stay off from the first day.
        ...(before.readingsOffSince && +before.readingsOffSince === +before.start ? { readingsOffSince: start } : {}) } });
      await recordAudit(tx, { businessId, actor, action: "monthlyHire.edit", entityType: "MonthlyHire", entityId: before.id, before, after });
      return { ok: true };
    }
    const before = await tx.monthlyHire.findFirst({
      where: { ...where, id: input.hireId, end: null },
      include: { readings: { orderBy: { periodEnd: "desc" }, take: 1 } },
    });
    if (!before) return fail("CONFLICT", "This monthly hire is no longer active. Reload and try again.");
    const last = before.readings[0];
    let data: Prisma.MonthlyHireUpdateInput;
    if (input.mode === "end") {
      const end = new Date(input.date);
      if (+end < +before.start) return fail("CONFLICT", "Check the active hire and its start date.");
      if (last && +end < +last.periodEnd) {
        return fail("CONFLICT", "A month-end reading is already saved after this date. Choose a later day, or remove that reading first.");
      }
      data = { end };
      // A hire from before opening readings were kept, ended in its first month: its reading is still asked for.
      if (!last && before.startMeter === null && !dueMonth(before, null, input.date)) data.startMeter = machine.currentHourMeter;
    } else {
      // A new limit applies from the next reading on; the saved months keep the limit they were checked against.
      data = { hourLimit: input.hourLimit ?? null, extraRate: input.hourLimit ? input.extraRate ?? null : null };
      // The hire has one rate, so a corrected one counts from its first day.
      if (input.rate !== undefined) data.rate = input.rate;
      if (!last && input.startMeter !== undefined) data.startMeter = input.startMeter;
      const today = new Date(businessDay());
      if (input.askReading === false && !before.readingsOffSince) data.readingsOffSince = today;
      if (input.askReading && before.readingsOffSince) {
        data.readingsOffSince = null;
        // Months went by without a reading, and nobody can know them now: go on from today's meter.
        if (monthEndsBetween(before.start, before.readingsOffSince, new Date(+today - DAY))) {
          data.readingsFrom = today;
          data.readingsFromMeter = Math.max(machine.currentHourMeter, last?.endMeter ?? 0);
        }
      }
    }
    const after = await tx.monthlyHire.update({ where: { id: before.id }, data });
    await recordAudit(tx, { businessId, actor, action: `monthlyHire.${input.mode}`, entityType: "MonthlyHire", entityId: before.id, before, after });
    return { ok: true };
  });
}

// ---------------------------------------------------------------------------
// Month-end hour-meter readings
// ---------------------------------------------------------------------------

const day = (d: Date) => d.toISOString().slice(0, 10);
type HireWithLast = Prisma.MonthlyHireGetPayload<{ include: { readings: true } }> & { excavator: { currentHourMeter: number } };

/** The reading one hire is waiting for, with the reading it continues from: last month's, else the
 * opening one, else (a hire from before those were asked) the machine's last known hour meter. Null while
 * the owner has readings switched off, also when the hire is closed. */
function dueReading(hire: HireWithLast) {
  if (hire.readingsOffSince) return null;
  const last = hire.readings[0] ?? null;
  // Switched on again after a break: what came before says nothing about the month that is asked for.
  const restart = hire.readingsFrom && !(last && +last.periodEnd >= +hire.readingsFrom) ? hire.readingsFromMeter : null;
  const month = dueMonth(hire, last?.periodEnd ?? null);
  return month && { hireId: hire.id, periodStart: day(month.start), periodEnd: day(month.end),
    previousMeter: restart ?? (last ? last.endMeter : hire.startMeter ?? hire.excavator.currentHourMeter) };
}

export type DueReading = NonNullable<ReturnType<typeof dueReading>>;

/** The oldest month-end reading this machine is waiting for. Holds no money: operators see it too. */
export async function getDueReading(businessId: string, excavatorId: string): Promise<DueReading | null> {
  const hires = await db.monthlyHire.findMany({
    where: { businessId, excavatorId, excavator: { isArchived: false } },
    orderBy: { start: "asc" },
    include: { readings: lastReading, excavator: { select: { currentHourMeter: true } } },
  });
  for (const hire of hires) {
    const due = dueReading(hire);
    if (due) return due;
  }
  return null;
}

/** Owner's view of a machine: what is due, and the readings already saved. */
export async function getMonthlyReadings(businessId: string, excavatorId: string) {
  const [due, rows] = await Promise.all([
    getDueReading(businessId, excavatorId),
    db.monthlyReading.findMany({
      where: { businessId, hire: { excavatorId } },
      orderBy: { periodEnd: "desc" },
      take: 24,
      include: { hire: { select: { extraRate: true, party: true } } },
    }),
  ]);
  const newest = new Set<string>();
  return {
    due,
    readings: rows.map(({ hire, ...r }) => {
      const isLast = !newest.has(r.hireId);
      newest.add(r.hireId);
      return {
        id: r.id, periodStart: day(r.periodStart), periodEnd: day(r.periodEnd), startMeter: r.startMeter,
        endMeter: r.endMeter, hours: r.hours, hourLimit: r.hourLimit, extraHours: r.extraHours,
        extraDecision: r.extraDecision, extraAmount: r.extraAmount === null ? null : Number(r.extraAmount),
        /** Extra hours x the agreed extra rate; null when no rate was agreed. */
        suggestedAmount: hire.extraRate && r.extraHours > 0 ? round2(dec(hire.extraRate).times(r.extraHours)).toNumber() : null,
        enteredBy: r.enteredByType === "OPERATOR" ? `${r.enteredByName} (operator)` : r.enteredByName,
        /** Only the newest reading of a hire can be removed: the later ones continue from it. */
        canRemove: isLast,
      };
    }),
  };
}

/** Reminders for the owner's bell and Home: readings due, and extra hours waiting for an answer. */
export async function getMonthlyAlerts(businessId: string) {
  const [hires, extras] = await Promise.all([
    db.monthlyHire.findMany({
      where: { businessId, excavator: { isArchived: false } },
      orderBy: { start: "asc" },
      include: { readings: lastReading, excavator: { select: { name: true, machineNumber: true, currentHourMeter: true } } },
    }),
    db.monthlyReading.findMany({
      where: { businessId, extraDecision: "PENDING" },
      orderBy: { periodEnd: "asc" },
      include: { hire: { select: { excavatorId: true, excavator: { select: { name: true, machineNumber: true } } } } },
    }),
  ]);
  const label = (e: { name: string; machineNumber: string | null }) => e.machineNumber ? `${e.name} (${e.machineNumber})` : e.name;
  const show = (d: Date | string) => new Date(d).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
  const alerts: { level: "warning" | "danger"; message: string; href: string }[] = [];
  for (const r of extras) {
    alerts.push({ level: "warning", href: `/excavators/detail?id=${r.hire.excavatorId}`,
      message: `${label(r.hire.excavator)} ran ${r.extraHours} hrs over its monthly limit. Charge extra?` });
  }
  const seen = new Set<string>();
  for (const hire of hires) {
    const due = seen.has(hire.excavatorId) ? null : dueReading(hire);
    if (!due) continue;
    seen.add(hire.excavatorId);
    alerts.push({ level: "warning", href: `/excavators/detail?id=${hire.excavatorId}`,
      message: `${label(hire.excavator)}: enter the hour meter reading for the month ended ${show(due.periodEnd)}` });
  }
  return alerts;
}

const readingKey = { hireId: z.string().min(1), periodStart: z.iso.date(), endMeter: meter };
export const operatorReadingSchema = z.object(readingKey);
export const readingSchema = z.object({ ...readingKey, startMeter: meter.nullish() });

/**
 * Saves the reading of the month that is due. The owner and the operator are both asked, so the
 * machine row is locked and the second of two answers is refused rather than overwriting the first.
 * `startMeter` (owner only) replaces the reading carried over from the previous month.
 */
export async function recordReading(
  businessId: string, excavatorId: string, input: z.infer<typeof readingSchema>, actor: AuditActor,
  operatorId?: string,
) {
  return db.$transaction(async tx => {
    if (!await lockOwnedExcavator(tx, businessId, excavatorId)) return fail("NOT_FOUND", "Machine not found");
    const hire = await tx.monthlyHire.findFirst({
      where: { id: input.hireId, businessId, excavatorId, excavator: { isArchived: false } },
      include: { readings: lastReading, excavator: { select: { currentHourMeter: true } } },
    });
    if (!hire) return fail("NOT_FOUND", "Monthly hire not found");
    if (hire.readingsOffSince) return fail("CONFLICT", "Month-end readings are turned off for this machine.");
    const due = dueReading(hire);
    if (!due || due.periodStart !== input.periodStart) {
      return fail("CONFLICT", "This month's reading is already entered.");
    }
    const startMeter = input.startMeter === undefined ? due.previousMeter : input.startMeter;
    const from = startMeter === null ? null : roundHours(startMeter);
    const endMeter = roundHours(input.endMeter);
    if (from !== null && endMeter < from) {
      return fail("VALIDATION_FAILED", "The reading cannot be less than the previous reading.");
    }
    const hours = from === null ? null : roundHours(endMeter - from);
    const days = Math.round((Date.parse(due.periodEnd) - Date.parse(due.periodStart)) / 86_400_000) + 1;
    if (hours !== null && hours > days * 24) {
      return fail("VALIDATION_FAILED", "That is more hours than the month has. Check the reading.");
    }
    const extraHours = hours !== null && hire.hourLimit !== null ? Math.max(0, roundHours(hours - hire.hourLimit)) : 0;
    const name = operatorId
      ? (await tx.operator.findFirstOrThrow({ where: { id: operatorId, businessId }, select: { name: true } })).name
      : actor.name;
    const after = await tx.monthlyReading.create({ data: {
      businessId, hireId: hire.id, periodStart: new Date(due.periodStart), periodEnd: new Date(due.periodEnd),
      startMeter: from, endMeter, hours, hourLimit: hire.hourLimit, extraHours,
      extraDecision: extraHours > 0 ? "PENDING" : null, enteredByType: actor.type, enteredByName: name,
    } });
    await recordAudit(tx, { businessId, actor, action: "monthlyReading.create", entityType: "MonthlyReading", entityId: after.id, after });
    return { ok: true, extraHours };
  });
}

export const extraSchema = z.discriminatedUnion("charge", [
  z.object({ readingId: z.string().min(1), charge: z.literal(true), amount: z.number("Enter the extra amount").positive("Enter the extra amount").max(1e9).multipleOf(0.01) }),
  z.object({ readingId: z.string().min(1), charge: z.literal(false) }),
]);

/** The owner's answer to "charge the extra hours?". It can be changed later. */
export async function decideExtra(businessId: string, excavatorId: string, input: z.infer<typeof extraSchema>, actor: AuditActor) {
  return db.$transaction(async tx => {
    if (!await lockOwnedExcavator(tx, businessId, excavatorId)) return fail("NOT_FOUND", "Machine not found");
    const before = await tx.monthlyReading.findFirst({ where: { id: input.readingId, businessId, hire: { excavatorId } } });
    if (!before) return fail("NOT_FOUND", "Reading not found");
    if (before.extraHours <= 0) return fail("CONFLICT", "This month is within its hour limit.");
    const after = await tx.monthlyReading.update({ where: { id: before.id }, data: input.charge
      ? { extraDecision: "CHARGED", extraAmount: input.amount } : { extraDecision: "WAIVED", extraAmount: null } });
    await recordAudit(tx, { businessId, actor, action: "monthlyReading.extra", entityType: "MonthlyReading", entityId: before.id, before, after });
    return { ok: true };
  });
}

export const removeReadingSchema = z.object({ readingId: z.string().min(1) });

/** Removes a wrongly entered reading, so the same month is asked for again. */
export async function removeReading(businessId: string, excavatorId: string, readingId: string, actor: AuditActor) {
  return db.$transaction(async tx => {
    if (!await lockOwnedExcavator(tx, businessId, excavatorId)) return fail("NOT_FOUND", "Machine not found");
    const before = await tx.monthlyReading.findFirst({ where: { id: readingId, businessId, hire: { excavatorId } } });
    if (!before) return fail("NOT_FOUND", "Reading not found");
    if (await tx.monthlyReading.findFirst({ where: { hireId: before.hireId, periodEnd: { gt: before.periodEnd } } })) {
      return fail("CONFLICT", "Remove the later readings of this hire first.");
    }
    await tx.monthlyReading.delete({ where: { id: before.id } });
    await recordAudit(tx, { businessId, actor, action: "monthlyReading.delete", entityType: "MonthlyReading", entityId: before.id, before });
    return { ok: true };
  });
}
