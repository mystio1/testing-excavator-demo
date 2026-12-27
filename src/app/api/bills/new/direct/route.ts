import { requireBusinessApi } from "@/lib/api-auth";
import { listCustomerOptions } from "@/lib/services/customers";
import { listExcavatorOptions } from "@/lib/services/excavators";
import { listSiteOptions } from "@/lib/services/sites";
import { getBusinessSettings, listBankAccounts, paymentQrOptions } from "@/lib/services/settings";
import { previewNextNonGstBillNumber } from "@/lib/services/bills";
import { listTaxOptions } from "@/lib/services/taxes";
import { json, withApi } from "@/lib/with-api";

export const GET = withApi("bills.new-direct-form", async (req) => {
  const auth = await requireBusinessApi();
  if (auth.error) return auth.error;
  const { businessId } = auth.session;

  const { searchParams } = new URL(req.url);
  const customerId = searchParams.get("customerId") ?? undefined;

  const customers = await listCustomerOptions(businessId);

  if (!customerId) {
    return json({ customers });
  }

  const [excavators, bankAccounts, business, nextNonGstNumber, sites, taxes] = await Promise.all([
    listExcavatorOptions(businessId),
    listBankAccounts(businessId),
    getBusinessSettings(businessId),
    previewNextNonGstBillNumber(businessId),
    listSiteOptions(businessId),
    listTaxOptions(businessId),
  ]);
  const customer = customers.find((c) => c.id === customerId);

  return json({
    customers,
    excavators,
    // Only this customer's sites: their saved rates pre-fill the bill.
    sites: sites.filter((s) => s.customerId === customerId),
    bankAccounts,
    businessGstNumber: business.gstNumber,
    businessState: business.state,
    paymentQr: paymentQrOptions(business),
    nextNonGstNumber,
    taxes,
    customerName: customer?.name ?? "",
  });
});
