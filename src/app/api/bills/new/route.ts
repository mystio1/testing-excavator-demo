import { requireBusinessApi } from "@/lib/api-auth";
import { listCustomerOptions } from "@/lib/services/customers";
import { readToolRates } from "@/lib/attachments";
import { listSiteOptions } from "@/lib/services/sites";
import { listExcavatorOptions } from "@/lib/services/excavators";
import { getBusinessSettings, listBankAccounts, paymentQrOptions } from "@/lib/services/settings";
import { listUnbilledWorkSessions, previewNextNonGstBillNumber } from "@/lib/services/bills";
import { listTaxOptions } from "@/lib/services/taxes";
import { billableHours } from "@/lib/services/billableHours";
import { json, withApi } from "@/lib/with-api";

export const GET = withApi("bills.new-form", async (req) => {
  const auth = await requireBusinessApi();
  if (auth.error) return auth.error;
  const { businessId } = auth.session;

  const { searchParams } = new URL(req.url);
  const customerId = searchParams.get("customerId") ?? undefined;

  const [customers, sites, excavators] = await Promise.all([
    listCustomerOptions(businessId),
    listSiteOptions(businessId),
    listExcavatorOptions(businessId),
  ]);

  if (!customerId) {
    return json({ customers, sites, excavators });
  }

  const siteId = searchParams.get("siteId") ?? undefined;
  const excavatorId = searchParams.get("excavatorId") ?? undefined;
  const from = searchParams.get("from") ?? undefined;
  const to = searchParams.get("to") ?? undefined;

  const [sessions, bankAccounts, business, nextNonGstNumber, taxes] = await Promise.all([
    listUnbilledWorkSessions(businessId, customerId, { siteId, excavatorId, from, to }),
    listBankAccounts(businessId),
    getBusinessSettings(businessId),
    previewNextNonGstBillNumber(businessId),
    listTaxOptions(businessId),
  ]);
  const customer = customers.find((c) => c.id === customerId);

  return json({
    customers,
    sites,
    excavators,
    sessions: sessions.map((s) => {
      // Match Site Analysis for dates before the first rate and ties on the same day.
      const history = s.site.rateHistory;
      const rates = history.find((h) => h.effectiveFrom <= s.startDate)
        ?? history.find((h) => h.effectiveFrom.getTime() === history.at(-1)?.effectiveFrom.getTime())
        ?? s.site;
      const billable = billableHours(s.totalHours, s.dailyLogs, s.excavator.minimumHours);
      return {
        bucketRate: Number(rates.bucketRate),
        breakerRate: Number(rates.breakerRate),
        toolRates: readToolRates(rates.toolRates),
        id: s.id,
        excavatorName: s.excavator.name,
        machineNumber: s.excavator.machineNumber,
        siteId: s.siteId,
        siteName: s.site.name,
        attachment: s.attachment,
        startDate: s.startDate,
        endDate: s.endDate ?? s.startDate,
        // What will be billed; `workedHours` is set when the machine's minimum hours raised it.
        totalHours: billable.hours.toNumber(),
        workedHours: billable.worked?.toNumber() ?? null,
        overtimeHours: s.overtimeHours?.toNumber() ?? 0,
        signed: !!s.signedAt,
        machineRates: (s.excavator.hourlyRates as Record<string, number> | null) ?? {},
        dieselLiters: s.dieselLiters ?? 0,
      };
    }),
    bankAccounts,
    businessGstNumber: business.gstNumber,
    businessState: business.state,
    paymentQr: paymentQrOptions(business),
    nextNonGstNumber,
    taxes,
    customerName: customer?.name ?? "",
  });
});
