import { requireBusinessApi } from "@/lib/api-auth";
import { failureResponse } from "@/lib/api-error";
import { setQuotationStatus } from "@/lib/services/quotations";
import { quotationStatusSchema } from "@/lib/validation/quotation";
import { json, parseBody, withApi } from "@/lib/with-api";

type Ctx = { params: Promise<{ id: string }> };

/** Sent / accepted / rejected. */
export const POST = withApi("quotations.status", async (req, { params }: Ctx) => {
  const auth = await requireBusinessApi();
  if (auth.error) return auth.error;
  const { id } = await params;
  const input = await parseBody(req, quotationStatusSchema);
  const result = await setQuotationStatus(auth.session.businessId, auth.actor, id, input.status);
  if ("error" in result) return failureResponse(result);
  return json(result);
});
