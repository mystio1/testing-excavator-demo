import { requireBusinessApi } from "@/lib/api-auth";
import { failureResponse } from "@/lib/api-error";
import { planOf, readBranding } from "@/lib/bill-themes";
import { buildLetterhead } from "@/lib/services/bills";
import { getBusinessSettings, getLetterheadImages, listBankAccounts, updateBillBranding } from "@/lib/services/settings";
import { buildBillBrandingSchema } from "@/lib/validation/settings";
import { json, parseBody, withApi } from "@/lib/with-api";

/** What Settings > Bill Themes and "Change theme" need: the saved look (null = the layout from
 * before themes), the plan, and the business details to preview with. */
export const GET = withApi("settings.bill-branding.get", async () => {
  const auth = await requireBusinessApi();
  if (auth.error) return auth.error;
  const [business, accounts] = await Promise.all([
    getBusinessSettings(auth.session.businessId),
    listBankAccounts(auth.session.businessId),
  ]);
  return json({
    plan: planOf(business.plan),
    branding: readBranding(business.billBranding),
    letterhead: buildLetterhead(business, accounts[0] ?? null),
  });
});

// A stored image may be up to 400 KB (the older limit); a changed one is held to 300 KB.
const MAX_BODY_BYTES = 2 * Math.ceil((400 * 1024 * 4) / 3) + 8 * 1024;

export const PATCH = withApi("settings.bill-branding.update", async (req) => {
  const auth = await requireBusinessApi();
  if (auth.error) return auth.error;
  const { businessId } = auth.session;
  const input = await parseBody(req, buildBillBrandingSchema(await getLetterheadImages(businessId)), {
    maxBytes: MAX_BODY_BYTES,
    tooLargeMessage: "The images are too large",
  });
  const result = await updateBillBranding(businessId, auth.actor, input);
  if ("error" in result) return failureResponse(result);
  return json(result);
});
