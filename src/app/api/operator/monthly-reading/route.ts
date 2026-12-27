import { requireOperatorApi } from "@/lib/api-auth";
import { errorResponse, failureResponse } from "@/lib/api-error";
import { operatorReadingSchema, recordReading } from "@/lib/services/monthly";
import { getOperatorPortalState } from "@/lib/services/workSessions";
import { json, parseBody, withApi } from "@/lib/with-api";

/** The operator enters the month-end hour meter of the machine they are assigned to, and no other.
 * The answer says nothing about limits or charges: those are the owner's business. */
export const POST = withApi("operator.monthlyReading", async (req) => {
  const auth = await requireOperatorApi();
  if (auth.error) return auth.error;
  const { operatorId, businessId } = auth.session;
  const input = await parseBody(req, operatorReadingSchema);
  const { excavator } = await getOperatorPortalState(operatorId, businessId);
  if (!excavator) return errorResponse("NOT_FOUND", "Machine not found");
  const result = await recordReading(businessId, excavator.id, input, auth.actor, operatorId);
  return "error" in result ? failureResponse(result) : json({ ok: true });
});
