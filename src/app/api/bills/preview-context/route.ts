import { requireBusinessApi } from "@/lib/api-auth";
import { effectiveBranding, planOf, readBranding } from "@/lib/bill-themes";
import { db } from "@/lib/db";
import { buildLetterhead } from "@/lib/services/bills";
import { getBusinessSettings } from "@/lib/services/settings";
import { json, withApi } from "@/lib/with-api";

/** What a bill PREVIEW needs beyond the form itself: the letterhead exactly as a
 * bill saved now would be stamped with, and the customer's printable details.
 * `?customerId=&bankAccountId=&qr=1` — all optional, all tenant-scoped. Read only. */
export const GET = withApi("bills.preview-context", async (req) => {
  const auth = await requireBusinessApi();
  if (auth.error) return auth.error;
  const { businessId } = auth.session;
  const { searchParams } = new URL(req.url);
  const customerId = searchParams.get("customerId") || undefined;
  const bankAccountId = searchParams.get("bankAccountId") || undefined;

  const [business, bankAccount, customer] = await Promise.all([
    getBusinessSettings(businessId),
    bankAccountId ? db.bankAccount.findFirst({ where: { id: bankAccountId, businessId } }) : null,
    customerId
      ? db.customer.findFirst({
          where: { id: customerId, businessId },
          select: { name: true, address: true, mobile: true, gstNumber: true, state: true },
        })
      : null,
  ]);

  const branding = readBranding(business.billBranding);
  return json({
    letterhead: buildLetterhead(business, bankAccount, undefined, searchParams.get("qr") === "1"),
    customer,
    // The look a bill saved now would get; null = the layout from before themes.
    branding: branding && effectiveBranding(branding, planOf(business.plan)),
    billTemplate: business.billTemplate === "DAILY_SUMMARY" ? "DAILY_SUMMARY" : "STANDARD",
  });
});
