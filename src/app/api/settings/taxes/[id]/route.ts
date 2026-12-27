import { failureResponse } from "@/lib/api-error";
import { requireBusinessApi } from "@/lib/api-auth";
import { updateTax } from "@/lib/services/taxes";
import { updateTaxSchema } from "@/lib/validation/tax";
import { json, parseBody, withApi } from "@/lib/with-api";

type Ctx = { params: Promise<{ id: string }> };

/** Edits a tax or turns it on / off. Bills already made keep their own copy. */
export const PATCH = withApi("settings.taxes.update", async (req, { params }: Ctx) => {
  const auth = await requireBusinessApi();
  if (auth.error) return auth.error;
  const { id } = await params;

  const input = await parseBody(req, updateTaxSchema);
  const result = await updateTax(auth.session.businessId, auth.actor, id, input);
  if ("error" in result) return failureResponse(result);
  return json({ ok: true, tax: result.tax });
});
