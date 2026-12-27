import { requireBusinessApi } from "@/lib/api-auth";
import { runIdempotent } from "@/lib/idempotency";
import { convertQuotation } from "@/lib/services/quotations";
import { convertQuotationSchema } from "@/lib/validation/quotation";
import { parseBody, withApi } from "@/lib/with-api";

type Ctx = { params: Promise<{ id: string }> };

/** Makes a draft bill from the quotation, once: converting again returns the same bill. */
export const POST = withApi("quotations.convert", async (req, { params }: Ctx) => {
  const auth = await requireBusinessApi();
  if (auth.error) return auth.error;
  const { businessId } = auth.session;
  const { id } = await params;
  const input = await parseBody(req, convertQuotationSchema);
  return runIdempotent({ req, businessId, actorId: auth.actor.id, operation: "quotation.convert", payload: { ...input, id } }, async (tx) => {
    const result = await convertQuotation(businessId, auth.actor, id, input, { tx });
    if ("error" in result) return { ok: false, failure: result };
    return { ok: true, status: 201, body: result, resourceType: "Bill", resourceId: result.billId };
  });
});
