-- Monthly Mode: opening hour meter, optional monthly hour limit, and one reading per finished hire month.
-- Only adds: existing hires keep working with every new column empty.
ALTER TABLE "MonthlyHire" ADD COLUMN "startMeter" DOUBLE PRECISION CHECK ("startMeter" >= 0),
  ADD COLUMN "hourLimit" DOUBLE PRECISION CHECK ("hourLimit" > 0),
  ADD COLUMN "extraRate" DECIMAL(12,2) CHECK ("extraRate" > 0);

CREATE TABLE "MonthlyReading" (
  "id" TEXT NOT NULL,
  "businessId" TEXT NOT NULL,
  "hireId" TEXT NOT NULL,
  "periodStart" DATE NOT NULL,
  "periodEnd" DATE NOT NULL,
  "startMeter" DOUBLE PRECISION,
  "endMeter" DOUBLE PRECISION NOT NULL,
  "hours" DOUBLE PRECISION,
  "hourLimit" DOUBLE PRECISION,
  "extraHours" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "extraDecision" TEXT,
  "extraAmount" DECIMAL(14,2),
  "enteredByType" TEXT NOT NULL,
  "enteredByName" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "MonthlyReading_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "MonthlyReading_period" CHECK ("periodEnd" >= "periodStart"),
  CONSTRAINT "MonthlyReading_meter" CHECK ("endMeter" >= 0 AND ("startMeter" IS NULL OR ("startMeter" >= 0 AND "endMeter" >= "startMeter"))),
  CONSTRAINT "MonthlyReading_extra" CHECK (
    ("extraHours" = 0 AND "extraDecision" IS NULL AND "extraAmount" IS NULL)
    OR ("extraHours" > 0 AND "extraDecision" IN ('PENDING', 'WAIVED') AND "extraDecision" IS NOT NULL AND "extraAmount" IS NULL)
    OR ("extraHours" > 0 AND "extraDecision" = 'CHARGED' AND "extraDecision" IS NOT NULL AND "extraAmount" IS NOT NULL AND "extraAmount" > 0)
  ),
  CONSTRAINT "MonthlyReading_hireId_fkey" FOREIGN KEY ("hireId") REFERENCES "MonthlyHire"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "MonthlyReading_hireId_periodStart_key" ON "MonthlyReading"("hireId", "periodStart");
CREATE INDEX "MonthlyReading_businessId_extraDecision_idx" ON "MonthlyReading"("businessId", "extraDecision");
