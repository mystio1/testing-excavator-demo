import { requireBusinessApi } from "@/lib/api-auth";
import { failureResponse } from "@/lib/api-error";
import {
  decideExtra,
  extraSchema,
  readingSchema,
  recordReading,
  removeReading,
  removeReadingSchema,
} from "@/lib/services/monthly";
import { json, parseBody, withApi } from "@/lib/with-api";

type Ctx = { params: Promise<{ id: string }> };

/** The owner enters the hour meter at the end of a hire month. */
export const POST = withApi("monthlyReading.create", async (req, { params }: Ctx) => {
  const auth = await requireBusinessApi();
  if (auth.error) return auth.error;
  const { id } = await params;
  const result = await recordReading(auth.session.businessId, id, await parseBody(req, readingSchema), auth.actor);
  return "error" in result ? failureResponse(result) : json(result);
});

/** "Charge the hours above the limit?": yes with an amount, or no. */
export const PATCH = withApi("monthlyReading.extra", async (req, { params }: Ctx) => {
  const auth = await requireBusinessApi();
  if (auth.error) return auth.error;
  const { id } = await params;
  const result = await decideExtra(auth.session.businessId, id, await parseBody(req, extraSchema), auth.actor);
  return "error" in result ? failureResponse(result) : json(result);
});

export const DELETE = withApi("monthlyReading.delete", async (req, { params }: Ctx) => {
  const auth = await requireBusinessApi();
  if (auth.error) return auth.error;
  const { id } = await params;
  const { readingId } = await parseBody(req, removeReadingSchema);
  const result = await removeReading(auth.session.businessId, id, readingId, auth.actor);
  return "error" in result ? failureResponse(result) : json(result);
});
