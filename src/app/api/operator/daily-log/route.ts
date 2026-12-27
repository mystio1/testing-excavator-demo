import { requireOperatorApi } from "@/lib/api-auth";
import { OPERATOR_ENTRY_TTL_MS, runIdempotent } from "@/lib/idempotency";
import { submitDailyLog } from "@/lib/services/workSessions";
import { operatorDailyLogSchema } from "@/lib/validation/workSession";
import { parseBody, withApi } from "@/lib/with-api";

export const POST = withApi("operator.dailyLog.submit", async (req) => {
  const auth = await requireOperatorApi();
  if (auth.error) return auth.error;

  const { businessId, operatorId } = auth.session;

  const input = await parseBody(req, operatorDailyLogSchema);
  // The phone sends an entry again when the answer got lost: the key makes sure it counts once.
  return runIdempotent(
    { req, businessId, actorId: operatorId, operation: "operator.dailyLog.submit", payload: input, ttlMs: OPERATOR_ENTRY_TTL_MS },
    async (tx) => {
      const result = await submitDailyLog(operatorId, input, { tx });
      if ("error" in result) return { ok: false, failure: result };
      return { ok: true, status: 200, body: result, resourceType: "WorkSession", resourceId: input.workSessionId };
    },
  );
});
