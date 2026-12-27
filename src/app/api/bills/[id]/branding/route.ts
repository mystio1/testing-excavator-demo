import { requireBusinessApi } from "@/lib/api-auth";
import { failureResponse } from "@/lib/api-error";
import { setBillBranding } from "@/lib/services/bills";
import { billBrandingSchema } from "@/lib/validation/bill";
import { json, parseBody, withApi } from "@/lib/with-api";

type Ctx = { params: Promise<{ id: string }> };

/** "Change theme": how this bill looks (and, with allFuture, new bills). Never its number, items or money. */
export const PATCH = withApi("bills.branding.update", async (req, { params }: Ctx) => {
  const auth = await requireBusinessApi();
  if (auth.error) return auth.error;
  const { id } = await params;
  const input = await parseBody(req, billBrandingSchema);
  const result = await setBillBranding(auth.session.businessId, auth.actor, id, input);
  if ("error" in result) return failureResponse(result);
  return json(result);
});
