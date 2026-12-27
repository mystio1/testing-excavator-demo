import { requireBusinessApi } from "@/lib/api-auth";
import { failureResponse } from "@/lib/api-error";
import { addWorkPhoto } from "@/lib/services/workSlips";
import { workPhotoSchema } from "@/lib/validation/workSlip";
import { json, parseBody, withApi } from "@/lib/with-api";

type Ctx = { params: Promise<{ id: string }> };

/** Adds a photo of the work (PNG / JPG / WebP, checked by content). */
export const POST = withApi("workSlips.photos.create", async (req, { params }: Ctx) => {
  const auth = await requireBusinessApi();
  if (auth.error) return auth.error;
  const { id } = await params;
  const input = await parseBody(req, workPhotoSchema);
  const result = await addWorkPhoto(auth.session.businessId, auth.actor, id, input.imageUrl);
  if ("error" in result) return failureResponse(result);
  return json(result);
});
