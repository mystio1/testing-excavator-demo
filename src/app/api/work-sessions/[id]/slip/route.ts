import { requireBusinessApi } from "@/lib/api-auth";
import { errorResponse, failureResponse } from "@/lib/api-error";
import { getWorkSlip, updateWorkSlip } from "@/lib/services/workSlips";
import { updateWorkSlipSchema } from "@/lib/validation/workSlip";
import { json, parseBody, withApi } from "@/lib/with-api";

type Ctx = { params: Promise<{ id: string }> };

/** One work record as a printable slip, with its photos and the customer's signature. */
export const GET = withApi("workSlips.get", async (_req, { params }: Ctx) => {
  const auth = await requireBusinessApi();
  if (auth.error) return auth.error;
  const slip = await getWorkSlip(auth.session.businessId, (await params).id);
  return slip ? json(slip) : errorResponse("NOT_FOUND", "Work record not found");
});

export const PATCH = withApi("workSlips.update", async (req, { params }: Ctx) => {
  const auth = await requireBusinessApi();
  if (auth.error) return auth.error;
  const { id } = await params;
  const input = await parseBody(req, updateWorkSlipSchema);
  const result = await updateWorkSlip(auth.session.businessId, auth.actor, id, input);
  if ("error" in result) return failureResponse(result);
  return json(result);
});
