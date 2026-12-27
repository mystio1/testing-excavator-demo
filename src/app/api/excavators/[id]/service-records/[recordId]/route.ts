import { requireBusinessApi } from "@/lib/api-auth";
import { failureResponse } from "@/lib/api-error";
import { updateServiceRecord } from "@/lib/services/serviceRecords";
import { updateServiceRecordSchema } from "@/lib/validation/serviceRecord";
import { json, parseBody, withApi } from "@/lib/with-api";

type Ctx = { params: Promise<{ id: string; recordId: string }> };

/** Corrects a service already saved, including the parts replaced in it. */
export const PATCH = withApi("excavators.updateServiceRecord", async (req, { params }: Ctx) => {
  const auth = await requireBusinessApi();
  if (auth.error) return auth.error;
  const { id, recordId } = await params;
  const input = await parseBody(req, updateServiceRecordSchema);
  const result = await updateServiceRecord(auth.session.businessId, auth.actor, id, recordId, input);
  if ("error" in result) return failureResponse(result);
  return json(result);
});
