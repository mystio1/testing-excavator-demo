import { requireBusinessApi } from "@/lib/api-auth";
import { failureResponse } from "@/lib/api-error";
import { removeSignature, signWorkSlip } from "@/lib/services/workSlips";
import { signWorkSchema } from "@/lib/validation/workSlip";
import { json, parseBody, withApi } from "@/lib/with-api";

type Ctx = { params: Promise<{ id: string }> };

/** The customer signs: the work record is locked from now on. */
export const POST = withApi("workSlips.sign", async (req, { params }: Ctx) => {
  const auth = await requireBusinessApi();
  if (auth.error) return auth.error;
  const { id } = await params;
  const input = await parseBody(req, signWorkSchema);
  const result = await signWorkSlip(auth.session.businessId, auth.actor, id, input);
  if ("error" in result) return failureResponse(result);
  return json(result);
});

/** Removes the signature so the record can be changed and signed again. */
export const DELETE = withApi("workSlips.unsign", async (_req, { params }: Ctx) => {
  const auth = await requireBusinessApi();
  if (auth.error) return auth.error;
  const { id } = await params;
  const result = await removeSignature(auth.session.businessId, auth.actor, id);
  if ("error" in result) return failureResponse(result);
  return json(result);
});
