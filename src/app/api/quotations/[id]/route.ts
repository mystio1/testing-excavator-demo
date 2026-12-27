import { requireBusinessApi } from "@/lib/api-auth";
import { errorResponse, failureResponse } from "@/lib/api-error";
import { deleteQuotation, getQuotation, updateQuotation } from "@/lib/services/quotations";
import { quotationSchema } from "@/lib/validation/quotation";
import { json, parseBody, withApi } from "@/lib/with-api";

type Ctx = { params: Promise<{ id: string }> };

export const GET = withApi("quotations.get", async (_req, { params }: Ctx) => {
  const auth = await requireBusinessApi();
  if (auth.error) return auth.error;
  const quotation = await getQuotation(auth.session.businessId, (await params).id);
  return quotation ? json({ quotation }) : errorResponse("NOT_FOUND", "Quotation not found");
});

export const PATCH = withApi("quotations.update", async (req, { params }: Ctx) => {
  const auth = await requireBusinessApi();
  if (auth.error) return auth.error;
  const { id } = await params;
  const input = await parseBody(req, quotationSchema);
  const result = await updateQuotation(auth.session.businessId, auth.actor, id, input);
  if ("error" in result) return failureResponse(result);
  return json(result);
});

export const DELETE = withApi("quotations.delete", async (_req, { params }: Ctx) => {
  const auth = await requireBusinessApi();
  if (auth.error) return auth.error;
  const { id } = await params;
  const result = await deleteQuotation(auth.session.businessId, auth.actor, id);
  if ("error" in result) return failureResponse(result);
  return json(result);
});
