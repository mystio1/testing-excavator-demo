import { db } from "@/lib/db";
import { fail } from "@/lib/api-error";
import { recordAudit, type AuditActor } from "@/lib/audit";
import { DEFAULT_BRANDING, effectiveBranding, planOf, readBranding } from "@/lib/bill-themes";
import { round2 } from "@/lib/money";
import { buildLetterhead } from "@/lib/services/bills";
import { lockOwnedSession } from "@/lib/services/workSessions";
import { isStale, resourceModified, withTx } from "@/lib/tx";
import type { SignWorkInput, UpdateWorkSlipInput } from "@/lib/validation/workSlip";

/**
 * A work record as a slip the customer signs. Once signed, the record and its readings are locked
 * (lockOwnedSession in workSessions.ts); changing anything means removing the signature first.
 */

export const MAX_WORK_PHOTOS = 5;

export async function getWorkSlip(businessId: string, id: string) {
  const [session, business] = await Promise.all([
    db.workSession.findFirst({
      where: { id, businessId },
      include: {
        excavator: { select: { name: true, machineNumber: true } },
        customer: { select: { name: true, address: true, mobile: true, gstNumber: true, state: true } },
        site: { select: { name: true } },
        // Never the whole operator: it holds the PIN hash.
        operator: { select: { name: true } },
        dailyLogs: { orderBy: [{ date: "asc" }, { createdAt: "asc" }] },
        files: { orderBy: { createdAt: "asc" }, select: { id: true, kind: true, dataUrl: true } },
        billItems: { select: { bill: { select: { id: true, billNumber: true, lifecycle: true } } } },
      },
    }),
    db.business.findUniqueOrThrow({ where: { id: businessId } }),
  ]);
  if (!session) return null;
  const { files, billItems, ...slip } = session;
  const saved = readBranding(business.billBranding) ?? DEFAULT_BRANDING;
  return {
    slip,
    photos: files.filter((f) => f.kind === "PHOTO").map(({ id, dataUrl }) => ({ id, dataUrl })),
    signature: files.find((f) => f.kind === "SIGNATURE")?.dataUrl ?? null,
    bill: billItems[0]?.bill ?? null,
    letterhead: buildLetterhead(business, null, session.customer),
    branding: effectiveBranding(saved, planOf(business.plan)),
  };
}

const NOT_FOUND = () => fail("NOT_FOUND", "Work record not found");

export async function updateWorkSlip(businessId: string, actor: AuditActor, id: string, input: UpdateWorkSlipInput) {
  return withTx(undefined, async (tx) => {
    if (!(await lockOwnedSession(tx, businessId, id))) return NOT_FOUND();
    const before = await tx.workSession.findFirstOrThrow({ where: { id, businessId } });
    if (isStale(before.version, input.expectedVersion)) return resourceModified("work record");
    const after = await tx.workSession.update({
      where: { id, businessId },
      data: {
        overtimeHours: input.overtimeHours == null ? input.overtimeHours : round2(input.overtimeHours),
        dieselBy: input.dieselBy,
        version: { increment: 1 },
      },
    });
    await recordAudit(tx, { businessId, actor, action: "workSession.slip.update", entityType: "WorkSession", entityId: id, before, after });
    return { ok: true, version: after.version } as const;
  });
}

export async function signWorkSlip(businessId: string, actor: AuditActor, id: string, input: SignWorkInput) {
  return withTx(undefined, async (tx) => {
    if (!(await lockOwnedSession(tx, businessId, id))) return NOT_FOUND();
    const session = await tx.workSession.findFirstOrThrow({ where: { id, businessId } });
    // The customer signs exactly what was on the screen.
    if (isStale(session.version, input.expectedVersion)) return resourceModified("work record");
    if (session.status !== "COMPLETED") return fail("CONFLICT", "Finish this work before the customer signs it.");
    if (await tx.dailyWorkLog.count({ where: { workSessionId: id, status: "PENDING" } })) {
      return fail("CONFLICT", "Approve or reject the waiting readings before the customer signs.");
    }
    const signedAt = new Date();
    await tx.workAttachment.create({ data: { businessId, workSessionId: id, kind: "SIGNATURE", dataUrl: input.imageUrl } });
    const after = await tx.workSession.update({
      where: { id, businessId },
      data: { signedBy: input.signedBy, signedAt, version: { increment: 1 } },
    });
    await recordAudit(tx, {
      businessId, actor, action: "workSession.sign", entityType: "WorkSession", entityId: id,
      after: { signedBy: input.signedBy, signedAt, totalHours: session.totalHours },
    });
    return { ok: true, version: after.version } as const;
  });
}

/** Unlocks the record. Not while an issued bill rests on the signature. */
export async function removeSignature(businessId: string, actor: AuditActor, id: string) {
  return withTx(undefined, async (tx) => {
    if (!(await lockOwnedSession(tx, businessId, id, { allowSigned: true }))) return NOT_FOUND();
    const session = await tx.workSession.findFirstOrThrow({ where: { id, businessId } });
    if (!session.signedAt) return fail("CONFLICT", "This work is not signed.");
    const billed = await tx.billItem.findFirst({ where: { workSessionId: id, bill: { lifecycle: "ISSUED" } }, select: { bill: { select: { billNumber: true } } } });
    if (billed) return fail("WORK_SESSION_ALREADY_BILLED", `This work is on bill ${billed.bill.billNumber}. Cancel that bill first.`);
    await tx.workAttachment.deleteMany({ where: { workSessionId: id, businessId, kind: "SIGNATURE" } });
    const after = await tx.workSession.update({
      where: { id, businessId },
      data: { signedBy: null, signedAt: null, version: { increment: 1 } },
    });
    await recordAudit(tx, {
      businessId, actor, action: "workSession.unsign", entityType: "WorkSession", entityId: id,
      before: { signedBy: session.signedBy, signedAt: session.signedAt },
    });
    return { ok: true, version: after.version } as const;
  });
}

export async function addWorkPhoto(businessId: string, actor: AuditActor, id: string, dataUrl: string) {
  return withTx(undefined, async (tx) => {
    if (!(await lockOwnedSession(tx, businessId, id))) return NOT_FOUND();
    if ((await tx.workAttachment.count({ where: { workSessionId: id, kind: "PHOTO" } })) >= MAX_WORK_PHOTOS) {
      return fail("CONFLICT", `A work record can have at most ${MAX_WORK_PHOTOS} photos.`);
    }
    const photo = await tx.workAttachment.create({ data: { businessId, workSessionId: id, kind: "PHOTO", dataUrl }, select: { id: true } });
    await recordAudit(tx, { businessId, actor, action: "workSession.photo.add", entityType: "WorkSession", entityId: id, details: { photoId: photo.id } });
    return { ok: true, id: photo.id } as const;
  });
}

export async function deleteWorkPhoto(businessId: string, actor: AuditActor, id: string, photoId: string) {
  return withTx(undefined, async (tx) => {
    if (!(await lockOwnedSession(tx, businessId, id))) return NOT_FOUND();
    const { count } = await tx.workAttachment.deleteMany({ where: { id: photoId, workSessionId: id, businessId, kind: "PHOTO" } });
    if (count === 0) return fail("NOT_FOUND", "Photo not found");
    await recordAudit(tx, { businessId, actor, action: "workSession.photo.delete", entityType: "WorkSession", entityId: id, details: { photoId } });
    return { ok: true } as const;
  });
}
