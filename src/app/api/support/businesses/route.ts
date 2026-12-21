import { requireSupportApi } from "@/lib/supportTokens";
import { recoverySchema } from "@/lib/validation/support";
import { db } from "@/lib/db";
import { changeRecovery, listBusinessesForSupport } from "@/lib/services/support";
import { json, parseBody, withApi } from "@/lib/with-api";

export const GET = withApi("support.businesses", async (req) => {
  const auth = await requireSupportApi(req);
  if (auth.error) return auth.error;

  const businesses = await listBusinessesForSupport();
  const notices = await db.purgeNotice.findMany({ orderBy: { completedAt: "desc" }, take: 50 });
  return json({ businesses, notices });
});

export const POST = withApi("support.recovery", async req => {
  const auth = await requireSupportApi(req);
  if (auth.error) return auth.error;
  const input = await parseBody(req, recoverySchema);
  return json(await changeRecovery(input, auth.session.id));
});
