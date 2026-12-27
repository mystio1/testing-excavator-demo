-- Monthly Mode: the owner can switch the month-end readings of one hire off, and on again.
-- Only adds empty columns: every existing hire keeps asking.
ALTER TABLE "MonthlyHire" ADD COLUMN "readingsOffSince" DATE,
  ADD COLUMN "readingsFrom" DATE,
  ADD COLUMN "readingsFromMeter" DOUBLE PRECISION CHECK ("readingsFromMeter" >= 0);
