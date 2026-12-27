import { db } from "@/lib/db";
import { allowAuditPurgeInTransaction } from "@/lib/audit";
import { lockBusiness } from "@/lib/tx";
import { logger } from "@/lib/logger";

// Background maintenance only. Restore and purge serialize on the same business row.
export async function purgeExpired(onlyBusinessId?: string) {
  const due = await db.business.findMany({
    where: { id: onlyBusinessId, frozen: true, purgeAfter: { lte: new Date() } },
    orderBy: { purgeAfter: "asc" }, select: { id: true }, take: 100,
  });
  for (const { id: businessId } of due) {
    try {
      await db.$transaction(async tx => {
        await lockBusiness(tx, businessId);
        const row = await tx.business.findUnique({ where: { id: businessId } });
        if (!row?.frozen || !row.purgeAfter || row.purgeAfter.getTime() > Date.now()) return;
        const where = { businessId };
        await allowAuditPurgeInTransaction(tx);
        // Remove restrictive foreign keys before the final tenant cascade.
        await tx.bill.deleteMany({ where });
        await tx.quotation.deleteMany({ where });
        await tx.operatorWorkRequest.deleteMany({ where });
        await tx.workSession.deleteMany({ where });
        await tx.serviceRecord.deleteMany({ where });
        await tx.excavatorExpense.deleteMany({ where });
        await tx.operatorTransaction.deleteMany({ where });
        await tx.operatorLeave.deleteMany({ where });
        await tx.operatorWorkingPeriod.updateMany({ where, data: { openingSourcePeriodId: null } });
        await tx.operatorWorkingPeriod.deleteMany({ where });
        await tx.operatorAssignment.deleteMany({ where });
        await tx.idempotencyKey.deleteMany({ where });
        await tx.business.delete({ where: { id: businessId } });
        await tx.purgeNotice.create({ data: { code: row.code } });
      }, { timeout: 60_000 });
    } catch (error) {
      logger.error("Expired business deletion failed. Retrying next sweep.", error, { businessId });
    }
  }
}

export function startPurgeWorker() {
  async function sweep() {
    try {
      await purgeExpired();
    } catch (error) {
      logger.error("Business recovery sweep failed", error);
    } finally {
      setTimeout(sweep, 60_000).unref();
    }
  }
  void sweep();
}
