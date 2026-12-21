import { requireBusinessApi } from "@/lib/api-auth";
import { failureResponse } from "@/lib/api-error";
import { json, parseBody, withApi } from "@/lib/with-api";
import { completeBasicService, createServiceRecord } from "@/lib/services/serviceRecords";
import { completionSchema, createServiceRecordSchema } from "@/lib/validation/serviceRecord";

// The machine comes from the URL, never from the body.
const bodySchema = completionSchema.or(createServiceRecordSchema.omit({ excavatorId: true }).strict());

export const POST = withApi(
  "excavators.createServiceRecord",
  async (req, { params }: { params: Promise<{ id: string }> }) => {
    const auth = await requireBusinessApi();
    if (auth.error) return auth.error;
    const { id } = await params;

    const body = await parseBody(req, bodySchema);
    const result = "completeBasic" in body
      ? await completeBasicService(auth.session.businessId, auth.actor, id, body)
      : await createServiceRecord(auth.session.businessId, auth.actor, { ...body, excavatorId: id });
    if ("error" in result) return failureResponse(result);

    return json(result);
  },
);
