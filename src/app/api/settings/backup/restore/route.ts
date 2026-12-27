import { requireBusinessApi } from "@/lib/api-auth";
import { restoreRules } from "@/lib/auth-throttle";
import { BACKUP_MAX_BYTES } from "@/lib/backup-file";
import { enforceRateLimits } from "@/lib/rateLimit";
import { backupSchema, restoreBackup } from "@/lib/services/backup";
import { json, parseBody, withApi } from "@/lib/with-api";

/** Replaces the business's records with those in a backup file. */
export const POST = withApi("settings.backup.restore", async (req) => {
  const auth = await requireBusinessApi();
  if (auth.error) return auth.error;
  const { businessId } = auth.session;
  await enforceRateLimits(restoreRules(businessId), "Too many restores. Please wait a while and try again.");

  const file = await parseBody(req, backupSchema, {
    maxBytes: BACKUP_MAX_BYTES,
    tooLargeMessage: "This backup file is too large to restore",
  });
  return json(await restoreBackup(businessId, auth.actor, file));
});
