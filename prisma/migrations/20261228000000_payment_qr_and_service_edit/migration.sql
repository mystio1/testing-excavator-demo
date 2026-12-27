-- The business's own payment QR code, and which bills get it without being asked.
ALTER TABLE "Business"
  ADD COLUMN "paymentQrUrl" TEXT,
  ADD COLUMN "qrOnGst" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "qrOnNonGst" BOOLEAN NOT NULL DEFAULT false;
-- Whether this bill prints it (the picture itself is copied into the letterhead).
ALTER TABLE "Bill" ADD COLUMN "showQr" BOOLEAN NOT NULL DEFAULT false;
-- Service records can be edited now: refuse an edit made from an outdated copy.
ALTER TABLE "ServiceRecord" ADD COLUMN "version" INTEGER NOT NULL DEFAULT 0;
