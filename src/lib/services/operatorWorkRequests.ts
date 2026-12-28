import { db } from "@/lib/db";
import { fail } from "@/lib/api-error";
import { recordAudit, type AuditActor } from "@/lib/audit";
import { withTx, type Tx } from "@/lib/tx";
import { calcHoursFromMeter } from "@/lib/utils/hours";
import { TOOL_REQUIRED_MESSAGE } from "@/lib/attachments";
import { toolProblem } from "@/lib/services/sites";
import { hasNewerWork, lockOwnedExcavator, MOVED_MACHINE_MESSAGE, mustFollow, nextJobReading } from "@/lib/services/workSessions";
import type {
  ApproveWorkRequestInput,
  EditOperatorWorkRequestInput,
  EndOperatorWorkInput,
  RejectWorkRequestInput,
  StartOperatorWorkInput,
} from "@/lib/validation/operatorWorkRequest";

const OPEN_STATUSES: string[] = ["ACTIVE", "PENDING", "REJECTED"];

/** Hour-meter readings and diesel litres are measurements (Float columns), not
 * money: kept to 2 dp when written, so 1234.5000000001 never reaches the DB. */
const r2 = (n: number) => Math.round(n * 100) / 100;

/** A "YYYY-MM-DD" work day as the UTC-midnight instant stored in the database
 * (the same convention the daily-log date uses). Any longer ISO string is cut
 * to its date part so a stray time never shifts the day. */
const workDay = (value: string) => new Date(value.slice(0, 10));

/** Diesel without a date takes the day the work was done (not the submission day). */
function dieselDateFor(input: { dieselLiters?: number | null; dieselDate?: string | null }, workDate: Date) {
  if (input.dieselDate) return new Date(input.dieselDate);
  return input.dieselLiters != null && input.dieselLiters > 0 ? workDate : null;
}

/** Serializes writers of one work request (SELECT … FOR UPDATE) — two admins
 * approving the same request at once must produce exactly ONE work session,
 * and an operator edit must not interleave with a review. */
async function lockWorkRequest(tx: Tx, businessId: string, requestId: string) {
  await tx.$queryRaw`SELECT 1 FROM "OperatorWorkRequest" WHERE "id" = ${requestId} AND "businessId" = ${businessId} FOR UPDATE`;
}

/** Same case-insensitive find-or-create as services/sites.ts, but inside the
 * caller's transaction so a rolled-back approval never leaves a stray site. */
async function findOrCreateSiteInTx(tx: Tx, businessId: string, rawName: string) {
  const name = rawName.trim();
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`${businessId}:site:${name.toLowerCase()}`}, 0))`;
  const existing = await tx.site.findMany({ where: { businessId } });
  const match = existing.find((s) => s.name.trim().toLowerCase() === name.toLowerCase());
  if (match) return match;
  return tx.site.create({ data: { businessId, name } });
}

/** Operator-portal start: no Customer picked (the operator doesn't choose
 * one — see the OperatorWorkRequest model comment), so this stays
 * live/visible to the Admin immediately (Excavator.currentHourMeter and
 * status update right away, same as an Admin-started job) but creates
 * nothing an Admin needs to approve yet — only ending the job does.
 *
 * Site defaults to whatever the Admin last set on the machine
 * (Excavator.currentSiteId) unless the operator overrides it — an override
 * only actually moves the machine's site once this request is approved.
 *
 * Starting is never blocked by an earlier request of the operator's own
 * that's still unapproved — operators are on-site all day and can't wait on
 * admin review between jobs, so several open requests for the same machine
 * can coexist; the Admin reviews and approves each independently. */
export async function startOperatorWork(
  businessId: string,
  operatorId: string,
  actor: AuditActor,
  input: StartOperatorWorkInput,
  opts?: { tx?: Tx },
) {
  return withTx(opts?.tx, async (tx) => {
    const paired = await tx.excavator.findFirst({ where: { businessId, currentOperatorId: operatorId, id: input.excavatorId }, select: { id: true } });
    if (!paired && input.excavatorId) return fail("FORBIDDEN", MOVED_MACHINE_MESSAGE);
    // Locked before it is read, so the last reading can't move while this start is checked against it.
    if (paired) await lockOwnedExcavator(tx, businessId, paired.id);
    const excavator = paired && await tx.excavator.findFirst({
      where: { id: paired.id, businessId, currentOperatorId: operatorId },
      include: { currentSite: { select: { name: true } } },
    });
    if (!excavator) return fail("FORBIDDEN", "You are not assigned to a machine.");

    const activeSession = await tx.workSession.findFirst({
      where: { excavatorId: excavator.id, status: "ACTIVE" },
    });
    if (activeSession) {
      return fail("CONFLICT", "Your admin has already started a job on this machine.");
    }
    const unknownTool = await toolProblem(tx, businessId, input.attachment);
    if (unknownTool) return unknownTool;

    const startHourMeter = r2(input.startHourMeter);
    const expected = await nextJobReading(tx, businessId, excavator);
    if (startHourMeter !== r2(expected)) return mustFollow(expected);
    // The day the work was DONE, entered by the operator — not "now" (they may
    // be submitting days later). createdAt remains the start submission time.
    const startDate = workDay(input.startDate);
    const request = await tx.operatorWorkRequest.create({
      data: {
        businessId,
        excavatorId: excavator.id,
        operatorId,
        startDate,
        startHourMeter,
        attachment: input.attachment,
        siteName: input.siteName || excavator.currentSite?.name || null,
        dieselLiters: input.dieselLiters == null ? null : r2(input.dieselLiters),
        dieselDate: dieselDateFor(input, startDate),
        notes: input.notes || null,
        status: "ACTIVE",
      },
    });

    await tx.excavator.update({
      where: { id: excavator.id },
      data: { status: "WORKING", currentHourMeter: startHourMeter, version: { increment: 1 } },
    });

    await recordAudit(tx, {
      businessId,
      actor,
      action: "operator.workRequest.start",
      entityType: "OperatorWorkRequest",
      entityId: request.id,
      after: request,
      details: {
        excavatorId: excavator.id,
        excavatorHourMeterBefore: excavator.currentHourMeter,
        excavatorStatusBefore: excavator.status,
      },
    });

    return { request } as const;
  });
}

/** Operator-portal end: also handles resubmission after a Reject (status
 * REJECTED -> PENDING again with the corrected reading). Never touches
 * Excavator.currentHourMeter/status — that only happens once an Admin
 * approves (see approveWorkRequest). */
export async function endOperatorWork(
  businessId: string,
  operatorId: string,
  actor: AuditActor,
  input: EndOperatorWorkInput,
  opts?: { tx?: Tx },
) {
  return withTx(opts?.tx, async (tx) => {
    await lockWorkRequest(tx, businessId, input.requestId);
    const request = await tx.operatorWorkRequest.findFirst({
      where: { id: input.requestId, businessId, operatorId, status: { in: ["ACTIVE", "REJECTED"] } },
    });
    if (!request) return fail("NOT_FOUND", "Job request not found or already reviewed");

    const endHourMeter = r2(input.endHourMeter);
    if (endHourMeter <= request.startHourMeter) {
      return fail("VALIDATION_FAILED", "End hour meter must be greater than the starting hour meter");
    }

    // The tool is compulsory: it may be supplied now, but a job that already
    // has one never needs it again.
    if (request.status === "ACTIVE" && request.attachment && input.attachment && input.attachment !== request.attachment) {
      return fail("VALIDATION_FAILED", "The tool can't be changed while ending work. Use Edit to correct it.");
    }
    const attachment = input.attachment ?? request.attachment;
    if (!attachment) return fail("VALIDATION_FAILED", TOOL_REQUIRED_MESSAGE);
    const unknownTool = await toolProblem(tx, businessId, input.attachment);
    if (unknownTool) return unknownTool;

    // Work end date: defaults to the work date; never before it.
    const endDate = input.endDate ? workDay(input.endDate) : request.startDate;
    if (endDate < request.startDate) {
      return fail("VALIDATION_FAILED", "The work end date can't be before the work date");
    }

    const updated = await tx.operatorWorkRequest.update({
      where: { id: request.id },
      data: {
        endDate,
        submittedAt: new Date(),
        attachment,
        endHourMeter,
        ...(input.dieselLiters !== undefined &&
          (input.dieselLiters
            ? { dieselLiters: r2(input.dieselLiters), dieselDate: dieselDateFor(input, request.dieselDate ?? request.startDate) }
            : { dieselLiters: null, dieselDate: null })),
        ...(input.notes !== undefined && { notes: input.notes || null }),
        status: "PENDING",
        rejectionNote: null,
        reviewedAt: null,
      },
    });

    await recordAudit(tx, {
      businessId,
      actor,
      action: "operator.workRequest.end",
      entityType: "OperatorWorkRequest",
      entityId: request.id,
      before: request,
      after: updated,
    });

    return { request: updated } as const;
  });
}

/** A corrected ending reading takes the job that went on from it along: that job's start moves
 * too, and the machine's meter if it stood there. Otherwise one mistyped ending would leave the
 * operator's next job locked to a wrong start. */
async function carryEnding(
  tx: Tx,
  businessId: string,
  actor: AuditActor,
  request: { id: string; excavatorId: string; endHourMeter: number | null; startDate: Date },
  ending: number,
) {
  const previous = request.endHourMeter;
  if (previous == null || previous === ending) return;
  const next = await tx.operatorWorkRequest.findFirst({
    where: {
      businessId,
      excavatorId: request.excavatorId,
      id: { not: request.id },
      status: { in: ["ACTIVE", "PENDING"] },
      startDate: { gte: request.startDate },
      startHourMeter: previous,
      OR: [{ endHourMeter: null }, { endHourMeter: { gt: ending } }],
    },
  });
  if (!next) return;
  const updated = await tx.operatorWorkRequest.update({ where: { id: next.id }, data: { startHourMeter: ending } });
  await recordAudit(tx, {
    businessId,
    actor,
    action: "operator.workRequest.edit",
    entityType: "OperatorWorkRequest",
    entityId: next.id,
    before: next,
    after: updated,
    details: { followsCorrectedEndingOf: request.id },
  });
  await tx.excavator.updateMany({
    where: { id: request.excavatorId, businessId, currentHourMeter: previous },
    data: { currentHourMeter: ending, version: { increment: 1 } },
  });
}

/** Lets the operator fix a mistake before or while it's under review —
 * a PENDING request can have its ending reading corrected without losing its
 * place in the Admin's approval queue. The starting reading always follows the
 * last ending one, so only the Admin can change it, when approving. */
export async function editOperatorWorkRequest(
  businessId: string,
  operatorId: string,
  actor: AuditActor,
  input: EditOperatorWorkRequestInput,
  opts?: { tx?: Tx },
) {
  return withTx(opts?.tx, async (tx) => {
    await lockWorkRequest(tx, businessId, input.requestId);
    const request = await tx.operatorWorkRequest.findFirst({
      where: { id: input.requestId, businessId, operatorId, status: { in: ["ACTIVE", "PENDING"] } },
    });
    if (!request) return fail("NOT_FOUND", "Job request not found or already reviewed");

    const startHourMeter = request.startHourMeter;
    if (r2(input.startHourMeter) !== startHourMeter) {
      return fail("VALIDATION_FAILED", "The starting reading can't be changed. Ask your admin to correct it.");
    }
    const unknownTool = await toolProblem(tx, businessId, input.attachment);
    if (unknownTool) return unknownTool;
    // Work dates are only touched when sent (older clients omit them).
    const startDate = input.startDate ? workDay(input.startDate) : request.startDate;
    const sharedFields = {
      attachment: input.attachment,
      siteName: input.siteName || null,
      dieselLiters: input.dieselLiters == null ? null : r2(input.dieselLiters),
      dieselDate: dieselDateFor(input, startDate),
      notes: input.notes || null,
    };

    if (request.status === "ACTIVE") {
      const updated = await tx.operatorWorkRequest.update({
        where: { id: request.id },
        data: { startDate, ...sharedFields },
      });
      await recordAudit(tx, {
        businessId,
        actor,
        action: "operator.workRequest.edit",
        entityType: "OperatorWorkRequest",
        entityId: request.id,
        before: request,
        after: updated,
      });
      return { request: updated } as const;
    }

    const endHourMeter = input.endHourMeter == null ? null : r2(input.endHourMeter);
    if (endHourMeter == null || endHourMeter <= startHourMeter) {
      return fail("VALIDATION_FAILED", "End hour meter must be greater than the starting hour meter");
    }
    const endDate = input.endDate ? workDay(input.endDate) : request.endDate ?? startDate;
    if (endDate < startDate) {
      return fail("VALIDATION_FAILED", "The work end date can't be before the work date");
    }
    const updated = await tx.operatorWorkRequest.update({
      where: { id: request.id },
      data: { endHourMeter, startDate, endDate, ...sharedFields },
    });
    await carryEnding(tx, businessId, actor, request, endHourMeter);
    await recordAudit(tx, {
      businessId,
      actor,
      action: "operator.workRequest.edit",
      entityType: "OperatorWorkRequest",
      entityId: request.id,
      before: request,
      after: updated,
    });
    return { request: updated } as const;
  });
}

/** Operator-portal home: every request for their assigned machine that
 * isn't fully wrapped up yet (ACTIVE/PENDING/REJECTED) — several can be
 * open at once since starting a new job no longer waits on a previous one's
 * approval. Once APPROVED a request stops showing here. */
export async function listOpenOperatorRequests(operatorId: string, excavatorId: string, businessId?: string) {
  return db.operatorWorkRequest.findMany({
    where: { operatorId, excavatorId, ...(businessId ? { businessId } : {}), status: { in: OPEN_STATUSES } },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
  });
}

/** How far back the operator's own history reaches. A handful of rows was too
 * short to answer "did last week's work get recorded?", which is the question
 * the list exists for. */
export const OPERATOR_HISTORY_DAYS = 31;

/** Ceiling on the rows either half of that history can return, so an unusually
 * busy month still sends a bounded payload to a phone. */
const OPERATOR_HISTORY_CAP = 60;

export function operatorHistorySince(now = new Date()) {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() - OPERATOR_HISTORY_DAYS);
}

/** Ordered and filtered by the date the work was DONE, not when the row was
 * written, so a job entered late still sits on the day it happened. */
export async function listRecentOperatorRequests(
  operatorId: string,
  excavatorId: string,
  since: Date,
  businessId?: string,
) {
  return db.operatorWorkRequest.findMany({
    where: { operatorId, excavatorId, ...(businessId ? { businessId } : {}), startDate: { gte: since } },
    orderBy: [{ startDate: "desc" }, { id: "desc" }],
    take: OPERATOR_HISTORY_CAP,
  });
}

/** Jobs the ADMIN entered for this operator on this machine. They have no
 * OperatorWorkRequest behind them — only an operator-started job does — so the
 * query above cannot see them, and the operator would never learn the work was
 * recorded against their name. Shaped like a request so the portal's history
 * can list both together. */
export async function listRecentAdminWork(
  operatorId: string,
  excavatorId: string,
  since: Date,
  businessId?: string,
) {
  const sessions = await db.workSession.findMany({
    where: {
      operatorId,
      excavatorId,
      ...(businessId ? { businessId } : {}),
      operatorWorkRequest: { is: null },
      startDate: { gte: since },
    },
    orderBy: [{ startDate: "desc" }, { id: "desc" }],
    take: OPERATOR_HISTORY_CAP,
    select: { id: true, status: true, startDate: true, endDate: true, startHourMeter: true, endHourMeter: true },
  });
  return sessions.map((s) => ({ ...s, source: "ADMIN" as const }));
}

/** The approval queue. `operator` is returned WITHOUT its credentials
 * (pinHash / tokenVersion) — this list is sent to the browser as JSON. */
export async function listPendingWorkRequests(businessId: string) {
  const requests = await db.operatorWorkRequest.findMany({
    where: { businessId, status: "PENDING" },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    include: { excavator: true, operator: { omit: { pinHash: true, tokenVersion: true } } },
  });

  // For each request, look up the most recent approved work session for that
  // operator so the Approve dialog can pre-fill the customer (avoiding "select
  // customer every time").  One batch query per unique operatorId.
  const opIds = [...new Set(requests.map((r) => r.operatorId))];
  const lastSessions = await db.workSession.findMany({
    where: { businessId, operatorId: { in: opIds }, status: "COMPLETED" },
    orderBy: [{ endDate: "desc" }, { id: "desc" }],
    select: { operatorId: true, customerId: true, site: { select: { name: true } } },
    distinct: ["operatorId"],
  });
  const lastByOp = new Map(lastSessions.map((s) => [s.operatorId, { customerId: s.customerId, siteName: s.site.name }]));

  return requests.map((r) => ({
    ...r,
    lastCustomerId: lastByOp.get(r.operatorId)?.customerId ?? null,
    lastSiteName: lastByOp.get(r.operatorId)?.siteName ?? null,
  }));
}

export async function countPendingWorkRequests(businessId: string) {
  return db.operatorWorkRequest.count({ where: { businessId, status: "PENDING" } });
}

/** Admin's excavator page: every request on this machine still awaiting
 * something (visible while ACTIVE, actionable while PENDING) — several can
 * be open at once, see startOperatorWork. Pass `businessId` to also scope the
 * query to the caller's tenant (callers that already verified the machine
 * may omit it). */
export async function listOpenWorkRequestsForExcavator(excavatorId: string, businessId?: string) {
  return db.operatorWorkRequest.findMany({
    where: { excavatorId, ...(businessId ? { businessId } : {}), status: { in: ["ACTIVE", "PENDING"] } },
    include: { operator: { select: { name: true } } },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
  });
}

/** The moment an operator-reported job becomes real: creates the actual
 * billable WorkSession and only now advances Excavator.currentHourMeter and
 * (if changed) Excavator.currentSiteId — see the OperatorWorkRequest model
 * comment for why nothing before this point touches official records.
 *
 * Every field the operator submitted is re-specified here by the Admin
 * (defaulted from the request, but editable) except the operator's
 * identity, which is never up for change on approval.
 *
 * Everything — optional new customer, site, the session, the request's
 * status, the machine's meter — commits in ONE transaction under a row lock
 * on the request, so a double approve (two admins, a retry) creates exactly
 * one WorkSession, and the audit entry records the session it created. */
export async function approveWorkRequest(
  businessId: string,
  actor: AuditActor,
  input: ApproveWorkRequestInput,
  opts?: { tx?: Tx },
) {
  return withTx(opts?.tx, async (tx) => {
    await lockWorkRequest(tx, businessId, input.requestId);
    const request = await tx.operatorWorkRequest.findFirst({ where: { id: input.requestId, businessId } });
    if (!request) return fail("NOT_FOUND", "Request not found or already reviewed");
    if (request.status !== "PENDING") return fail("CONFLICT", "Request not found or already reviewed");
    const unknownTool = await toolProblem(tx, businessId, input.attachment);
    if (unknownTool) return unknownTool;

    let customerId = input.customerId;
    let createdCustomerId: string | null = null;
    if (customerId) {
      // A picked customer must belong to THIS business.
      const customer = await tx.customer.findFirst({ where: { id: customerId, businessId }, select: { id: true, isArchived: true } });
      if (!customer) return fail("NOT_FOUND", "Customer not found");
      if (customer.isArchived) return fail("CONFLICT", "This customer was removed. Choose another customer.");
    } else if (input.newCustomerName) {
      const customer = await tx.customer.create({
        data: { businessId, name: input.newCustomerName, mobile: input.newCustomerMobile || "" },
      });
      customerId = customer.id;
      createdCustomerId = customer.id;
    }
    if (!customerId) return fail("VALIDATION_FAILED", "Select a customer or add a new one");

    const excavator = await tx.excavator.findFirst({ where: { id: request.excavatorId, businessId } });
    if (!excavator) return fail("NOT_FOUND", "Machine not found");

    const site = await findOrCreateSiteInTx(tx, businessId, input.siteName);

    const startHourMeter = r2(input.startHourMeter);
    const endHourMeter = r2(input.endHourMeter);
    const totalHours = calcHoursFromMeter(startHourMeter, endHourMeter);

    // The WORK dates (what the bill and every report show), defaulting to the
    // ones the operator entered; the admin may correct them here.
    const startDate = input.startDate ? workDay(input.startDate) : request.startDate;
    const endDate = input.endDate ? workDay(input.endDate) : (request.endDate ?? startDate);
    if (endDate < startDate) return fail("VALIDATION_FAILED", "The work end date can't be before the work date");
    // The operator's submission time is kept apart from the work dates.
    const submittedAt = request.submittedAt ?? request.createdAt;

    const session = await tx.workSession.create({
      data: {
        businessId,
        excavatorId: request.excavatorId,
        customerId,
        siteId: site.id,
        operatorId: request.operatorId,
        startDate,
        endDate,
        submittedAt,
        startHourMeter,
        endHourMeter,
        totalHours,
        attachment: input.attachment,
        dieselLiters: input.dieselLiters == null ? null : r2(input.dieselLiters),
        remainingDieselLiters: input.dieselLiters != null && input.remainingDieselLiters != null ? r2(input.remainingDieselLiters) : null,
        dieselDate: dieselDateFor(input, startDate),
        notes: input.notes || null,
        status: "COMPLETED",
      },
    });

    const approved = await tx.operatorWorkRequest.update({
      where: { id: request.id },
      data: { status: "APPROVED", reviewedAt: new Date(), workSessionId: session.id },
    });

    await carryEnding(tx, businessId, actor, request, endHourMeter);
    // Approving an older job after newer work must not turn the meter back or stop a job that is running.
    const open = await tx.operatorWorkRequest.findMany({
      where: { businessId, excavatorId: request.excavatorId, status: { in: ["ACTIVE", "PENDING"] } },
      select: { status: true, startDate: true, startHourMeter: true },
    });
    const newer =
      open.some((r) => r.startDate >= startDate && r.startHourMeter >= endHourMeter) || (await hasNewerWork(tx, businessId, session, endHourMeter));
    const running =
      open.some((r) => r.status === "ACTIVE") ||
      (await tx.workSession.count({ where: { businessId, excavatorId: request.excavatorId, status: "ACTIVE" } })) > 0;
    const meter = newer
      ? (await tx.excavator.findUniqueOrThrow({ where: { id: request.excavatorId }, select: { currentHourMeter: true } })).currentHourMeter
      : endHourMeter;
    await tx.excavator.update({
      where: { id: request.excavatorId },
      data: {
        status: running ? "WORKING" : "IDLE",
        currentHourMeter: meter,
        ...(!newer && { currentSiteId: site.id }),
        version: { increment: 1 },
      },
    });

    await recordAudit(tx, {
      businessId,
      actor,
      action: "operator.workRequest.approve",
      entityType: "OperatorWorkRequest",
      entityId: request.id,
      before: request,
      after: approved,
      details: {
        workSessionId: session.id,
        customerId,
        createdCustomerId,
        siteId: site.id,
        totalHours,
        excavatorId: excavator.id,
        excavatorHourMeterBefore: excavator.currentHourMeter,
        excavatorHourMeterAfter: meter,
        excavatorStatusBefore: excavator.status,
      },
    });

    return { session } as const;
  });
}

/** Sends an ended job back to the operator to fix — the machine stays
 * "WORKING" at its last approved reading (the rejected end reading never
 * touched it) until they resubmit and it's approved. */
export async function rejectWorkRequest(
  businessId: string,
  actor: AuditActor,
  input: RejectWorkRequestInput,
  opts?: { tx?: Tx },
) {
  return withTx(opts?.tx, async (tx) => {
    await lockWorkRequest(tx, businessId, input.requestId);
    const request = await tx.operatorWorkRequest.findFirst({ where: { id: input.requestId, businessId } });
    if (!request) return fail("NOT_FOUND", "Request not found or already reviewed");
    if (request.status !== "PENDING") return fail("CONFLICT", "Request not found or already reviewed");

    const rejected = await tx.operatorWorkRequest.update({
      where: { id: request.id },
      data: { status: "REJECTED", rejectionNote: input.note || null, reviewedAt: new Date() },
    });

    await recordAudit(tx, {
      businessId,
      actor,
      action: "operator.workRequest.reject",
      entityType: "OperatorWorkRequest",
      entityId: request.id,
      before: request,
      after: rejected,
      reason: input.note || null,
    });

    return { ok: true } as const;
  });
}

/** Site Analysis: the raw list of completed readings (one per WorkSession),
 * newest first. The page lets the owner filter by site/customer and then
 * pick exactly which readings to average — this only fetches the candidate
 * pool; selection and the resulting average are computed client-side so
 * changing the checkboxes never needs a round trip. */
export async function listSiteAnalysisReadings(businessId: string) {
  const sessions = await db.workSession.findMany({
    where: { businessId, status: "COMPLETED" },
    orderBy: [{ startDate: "desc" }, { id: "desc" }],
    select: {
      id: true,
      siteId: true,
      excavatorId: true,
      customerId: true,
      startDate: true,
      endDate: true,
      startHourMeter: true,
      endHourMeter: true,
      totalHours: true,
      attachment: true,
      dieselLiters: true,
      site: { select: { name: true } },
      excavator: { select: { name: true, machineNumber: true } },
      customer: { select: { name: true } },
    },
  });

  return sessions.map((s) => ({
    id: s.id,
    siteId: s.siteId,
    siteName: s.site.name,
    excavatorId: s.excavatorId,
    excavatorName: s.excavator.name,
    machineNumber: s.excavator.machineNumber,
    customerId: s.customerId,
    customerName: s.customer.name,
    startDate: s.startDate,
    endDate: s.endDate,
    startHourMeter: s.startHourMeter,
    endHourMeter: s.endHourMeter ?? s.startHourMeter,
    totalHours: s.totalHours,
    attachment: s.attachment,
    dieselLiters: s.dieselLiters,
  }));
}
