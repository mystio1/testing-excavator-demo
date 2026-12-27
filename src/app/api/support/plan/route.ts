import { failureResponse } from "@/lib/api-error";
import { requireSupportApi } from "@/lib/supportTokens";
import { setBusinessPlan } from "@/lib/services/support";
import { supportPlanSchema } from "@/lib/validation/support";
import { json, parseBody, withApi } from "@/lib/with-api";

/** Free / premium. Support session only: no owner or operator route can change a plan. */
export const POST = withApi("support.plan", async (req) => {
  const auth = await requireSupportApi(req);
  if (auth.error) return auth.error;
  const input = await parseBody(req, supportPlanSchema);
  const result = await setBusinessPlan(input.businessCode, input.plan, { supportSessionId: auth.session.id, reason: input.reason });
  if ("error" in result) return failureResponse(result);
  return json(result);
});
