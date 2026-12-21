ALTER TABLE "Business" ADD COLUMN "purgeAfter" TIMESTAMP(3),
  ADD COLUMN "frozenBeforeDeletion" BOOLEAN;
ALTER TABLE "Business" ADD CONSTRAINT "Business_recovery_state" CHECK (
  ("purgeAfter" IS NULL AND "frozenBeforeDeletion" IS NULL)
  OR ("purgeAfter" IS NOT NULL AND "frozenBeforeDeletion" IS NOT NULL AND frozen)
);
CREATE INDEX "Business_purgeAfter_idx" ON "Business"("purgeAfter");
CREATE INDEX "ServiceRecord_excavatorId_serviceType_createdAt_idx"
  ON "ServiceRecord"("excavatorId","serviceType","createdAt");
CREATE TABLE "PurgeNotice" (
  "id" TEXT PRIMARY KEY,
  "code" TEXT NOT NULL,
  "completedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "PurgeNotice_completedAt_idx" ON "PurgeNotice"("completedAt");
