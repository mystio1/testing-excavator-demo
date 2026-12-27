import { requireBusinessApi } from "@/lib/api-auth";
import { failureResponse } from "@/lib/api-error";
import { deleteWorkPhoto } from "@/lib/services/workSlips";
import { json, withApi } from "@/lib/with-api";

type Ctx = { params: Promise<{ id: string; photoId: string }> };

export const DELETE = withApi("workSlips.photos.delete", async (_req, { params }: Ctx) => {
  const auth = await requireBusinessApi();
  if (auth.error) return auth.error;
  const { id, photoId } = await params;
  const result = await deleteWorkPhoto(auth.session.businessId, auth.actor, id, photoId);
  if ("error" in result) return failureResponse(result);
  return json(result);
});
