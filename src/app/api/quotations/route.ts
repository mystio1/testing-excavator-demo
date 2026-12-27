import { requireBusinessApi } from "@/lib/api-auth";
import { runIdempotent } from "@/lib/idempotency";
import { LEGACY_LIMIT, parsePagination } from "@/lib/pagination";
import { createQuotation, listQuotations } from "@/lib/services/quotations";
import { quotationSchema } from "@/lib/validation/quotation";
import { json, parseBody, withApi } from "@/lib/with-api";

export const GET = withApi("quotations.list", async (req) => {
  const auth = await requireBusinessApi();
  if (auth.error) return auth.error;
  const page = parsePagination(req);
  const { items, nextCursor } = await listQuotations(auth.session.businessId, { limit: page?.limit ?? LEGACY_LIMIT, cursor: page?.cursor });
  return json({ quotations: items, nextCursor });
});

export const POST = withApi("quotations.create", async (req) => {
  const auth = await requireBusinessApi();
  if (auth.error) return auth.error;
  const { businessId } = auth.session;
  const input = await parseBody(req, quotationSchema);
  return runIdempotent({ req, businessId, actorId: auth.actor.id, operation: "quotation.create", payload: input }, async (tx) => {
    const result = await createQuotation(businessId, auth.actor, input, { tx });
    if ("error" in result) return { ok: false, failure: result };
    return { ok: true, status: 201, body: result, resourceType: "Quotation", resourceId: result.id };
  });
});
