import { requireBusinessApi } from "@/lib/api-auth";
import { exportRules } from "@/lib/auth-throttle";
import { enforceRateLimits } from "@/lib/rateLimit";
import { createBackup } from "@/lib/services/backup";
import { withApi } from "@/lib/with-api";

/** Everything the business has recorded, as one file (see lib/services/backup.ts). */
export const GET = withApi("settings.backup", async () => {
  const auth = await requireBusinessApi();
  if (auth.error) return auth.error;
  const { businessId } = auth.session;
  await enforceRateLimits(exportRules(businessId), "Too many backups. Please wait a few minutes and try again.");

  const file = await createBackup(businessId, auth.actor);
  const stamp = new Date().toISOString().slice(0, 10);
  return new Response(file, {
    headers: {
      "Content-Type": "application/json",
      "Content-Disposition": `attachment; filename="trackmarg-backup-${stamp}.json"`,
      "Cache-Control": "private, no-store, max-age=0",
    },
  });
});
