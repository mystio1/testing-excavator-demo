import { z } from "zod";
import { db } from "@/lib/db";
import { businessDay, earned } from "@/lib/monthly";
import { fail } from "@/lib/api-error";
import { lockOwnedExcavator } from "./workSessions";

const date = z.iso.date().refine(v => v >= "1900-01-01" && v <= businessDay(), "Choose today or an earlier date");
const optional = z.string().trim().max(200).optional();
export const monthlySchema = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("start"), date, rate: z.number().positive().max(1e9).multipleOf(0.01),
    party: optional, location: optional, contact: optional }),
  z.object({ mode: z.literal("end"), date, hireId: z.string().min(1) }),
]);

export async function hiresFor(businessId: string, excavatorId?: string) {
  const rows = await db.monthlyHire.findMany({
    where: { businessId, excavatorId },
    select: { start: true, end: true, rate: true, excavatorId: true },
  });
  return rows.map(r => ({ ...r, rate: Number(r.rate) }));
}

export function hireTotal(rows: Awaited<ReturnType<typeof hiresFor>>, from: Date, to: Date) {
  return rows.reduce((n, row) => n + Math.round(earned(row, from, to) * 100), 0) / 100;
}

export async function changeHire(businessId: string, excavatorId: string, input: z.infer<typeof monthlySchema>) {
  return db.$transaction(async tx => {
    if (!await lockOwnedExcavator(tx, businessId, excavatorId) ||
        !await tx.excavator.findFirst({ where: { id: excavatorId, businessId, isArchived: false } })) {
      return fail("NOT_FOUND", "Machine not found");
    }
    const where = { businessId, excavatorId };
    const date = new Date(input.date);
    if (input.mode === "end") {
      const updated = await tx.monthlyHire.updateMany({
        where: { ...where, id: input.hireId, end: null, start: { lte: date } }, data: { end: date },
      });
      if (!updated.count) return fail("CONFLICT", "Check the active hire and its start date.");
    } else {
      const overlap = await tx.monthlyHire.findFirst({ where: { ...where, OR: [{ end: null }, { end: { gte: date } }] } });
      if (overlap) return fail("CONFLICT", "Choose a start date after the previous hire ends.");
      const { rate, party, location, contact } = input;
      await tx.monthlyHire.create({ data: { ...where, rate, party, location, contact, start: date } });
    }
    return { ok: true };
  });
}
