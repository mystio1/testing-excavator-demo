import { failureResponse } from "@/lib/api-error";
import { requireBusinessApi } from "@/lib/api-auth";
import { createTax, listTaxes } from "@/lib/services/taxes";
import { createTaxSchema } from "@/lib/validation/tax";
import { json, parseBody, withApi } from "@/lib/with-api";

export const GET = withApi("settings.taxes.list", async () => {
  const auth = await requireBusinessApi();
  if (auth.error) return auth.error;
  return json({ taxes: await listTaxes(auth.session.businessId) });
});

export const POST = withApi("settings.taxes.create", async (req) => {
  const auth = await requireBusinessApi();
  if (auth.error) return auth.error;

  const input = await parseBody(req, createTaxSchema);
  const result = await createTax(auth.session.businessId, auth.actor, input);
  if ("error" in result) return failureResponse(result);
  return json({ ok: true, tax: result.tax }, { status: 201 });
});
