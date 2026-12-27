import { requireBusinessApi } from "@/lib/api-auth";
import { getRecordedLinesForBilling } from "@/lib/services/recordedLines";
import { summaryBillHoursQuerySchema } from "@/lib/validation/bill";
import { json, withApi } from "@/lib/with-api";

/** `?customerId=&machineIds=a,b&from=yyyy-MM-dd&to=yyyy-MM-dd[&billId=]` -> the unbilled work recorded
 * for those machines and that customer, day by day, so a Summary Bill starts from it. Read only. */
export const GET = withApi("bills.summary-hours", async (req) => {
  const auth = await requireBusinessApi();
  if (auth.error) return auth.error;
  const query = summaryBillHoursQuerySchema.parse(Object.fromEntries(new URL(req.url).searchParams));
  return json(await getRecordedLinesForBilling(auth.session.businessId, query));
});
