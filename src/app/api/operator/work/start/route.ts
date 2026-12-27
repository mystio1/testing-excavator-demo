import { requireOperatorApi } from "@/lib/api-auth";
import { OPERATOR_ENTRY_TTL_MS, runIdempotent } from "@/lib/idempotency";
import { startOperatorWork } from "@/lib/services/operatorWorkRequests";
import { startOperatorWorkSchema } from "@/lib/validation/operatorWorkRequest";
import { parseBody, withApi } from "@/lib/with-api";

export const POST = withApi("operator.work.start", async (req) => {
  const auth = await requireOperatorApi();
  if (auth.error) return auth.error;

  const { businessId, operatorId } = auth.session;

  const input = await parseBody(req, startOperatorWorkSchema);
  // The phone sends an entry again when the answer got lost: the key makes sure it counts once.
  return runIdempotent(
    { req, businessId, actorId: operatorId, operation: "operator.work.start", payload: input, ttlMs: OPERATOR_ENTRY_TTL_MS },
    async (tx) => {
      const result = await startOperatorWork(businessId, operatorId, auth.actor, input, { tx });
      if ("error" in result) return { ok: false, failure: result };
      return { ok: true, status: 200, body: result, resourceType: "OperatorWorkRequest", resourceId: result.request.id };
    },
  );
});
