CREATE TABLE "MonthlyHire" (
  "id" TEXT PRIMARY KEY,
  "businessId" TEXT NOT NULL,
  "excavatorId" TEXT NOT NULL REFERENCES "Excavator"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "rate" DECIMAL(14,2) NOT NULL CHECK ("rate" > 0),
  "party" TEXT, "location" TEXT, "contact" TEXT,
  "start" DATE NOT NULL, "end" DATE,
  CHECK ("end" >= "start")
);
CREATE INDEX "MonthlyHire_businessId_excavatorId_idx" ON "MonthlyHire"("businessId", "excavatorId");
CREATE UNIQUE INDEX "MonthlyHire_active" ON "MonthlyHire"("excavatorId") WHERE "end" IS NULL;
