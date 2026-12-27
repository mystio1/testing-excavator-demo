import { requireBusinessApi } from "@/lib/api-auth";
import { updatePaymentQr } from "@/lib/services/settings";
import { LETTERHEAD_IMAGE_MAX_DATA_URL_LENGTH, paymentQrSchema } from "@/lib/validation/settings";
import { json, parseBody, withApi } from "@/lib/with-api";

/** The payment QR code printed on bills, and which bills get it by default. */
export const PATCH = withApi("settings.payment-qr.update", async (req) => {
  const auth = await requireBusinessApi();
  if (auth.error) return auth.error;
  const input = await parseBody(req, paymentQrSchema, {
    maxBytes: LETTERHEAD_IMAGE_MAX_DATA_URL_LENGTH + 1024,
    tooLargeMessage: "The QR code picture is too large",
  });
  return json(await updatePaymentQr(auth.session.businessId, auth.actor, input));
});
