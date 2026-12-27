import { changeHire, getClosedHire, getHireHistory, getMonthlyReadings, monthlySchema } from "@/lib/services/monthly";
import { db } from "@/lib/db";
import { requireBusinessApi } from "@/lib/api-auth";
import { errorResponse, failureResponse } from "@/lib/api-error";
import { json, parseBody, withApi } from "@/lib/with-api";
import { archiveExcavator, getExcavatorDetail, updateExcavator } from "@/lib/services/excavators";
import { listSiteOptions } from "@/lib/services/sites";
import { editExcavatorSchema } from "@/lib/validation/excavator";
import { expectedVersionFromQuery } from "@/lib/validation/workSession";

type Ctx = { params: Promise<{ id: string }> };

export const GET = withApi("excavators.get", async (_req, { params }: Ctx) => {
  const auth = await requireBusinessApi();
  if (auth.error) return auth.error;
  const { id } = await params;

  const [detail, siteOptions, hire, monthly, closedHire, hireHistory] = await Promise.all([
    getExcavatorDetail(auth.session.businessId, id),
    listSiteOptions(auth.session.businessId),
    db.monthlyHire.findFirst({ where: { businessId: auth.session.businessId, excavatorId: id, end: null } }),
    getMonthlyReadings(auth.session.businessId, id),
    getClosedHire(auth.session.businessId, id),
    getHireHistory(auth.session.businessId, id),
  ]);
  if (!detail) return errorResponse("NOT_FOUND", "Machine not found");

  return json({ detail, siteOptions, monthly, hire: hire && { ...hire, rate: Number(hire.rate) }, closedHire, hireHistory });
});

export const PATCH = withApi("excavators.update", async (req, { params }: Ctx) => {
  const auth = await requireBusinessApi();
  if (auth.error) return auth.error;
  const { id } = await params;

  if (new URL(req.url).searchParams.get("monthly") === "1") {
    const result = await changeHire(auth.session.businessId, id, await parseBody(req, monthlySchema), auth.actor);
    if ("error" in result) return failureResponse(result);
    return json(result);
  }
  const input = await parseBody(req, editExcavatorSchema);
  const result = await updateExcavator(auth.session.businessId, auth.actor, id, input);
  if ("error" in result) return failureResponse(result);
  return json(result);
});

export const DELETE = withApi("excavators.archive", async (req, { params }: Ctx) => {
  const auth = await requireBusinessApi();
  if (auth.error) return auth.error;
  const { id } = await params;

  const result = await archiveExcavator(auth.session.businessId, auth.actor, id, {
    expectedVersion: expectedVersionFromQuery(req),
  });
  if ("error" in result) return failureResponse(result);
  return json({ ok: true });
});
