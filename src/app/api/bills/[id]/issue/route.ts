import { requireBusinessApi } from "@/lib/api-auth";
import { failureResponse } from "@/lib/api-error";
import { issueBill } from "@/lib/services/bills";
import { issueBillSchema } from "@/lib/validation/bill";
import { json, parseBody, withApi } from "@/lib/with-api";

type Ctx = { params: Promise<{ id: string }> };

/** Draft -> issued: gives the bill its number. Owner sessions only (operators have their own API). */
export const POST = withApi("bills.issue", async (req, { params }: Ctx) => {
  const auth = await requireBusinessApi();
  if (auth.error) return auth.error;
  const { id } = await params;
  const input = await parseBody(req, issueBillSchema);
  const result = await issueBill(auth.session.businessId, auth.actor, id, input);
  if ("error" in result) return failureResponse(result);
  return json(result);
});
