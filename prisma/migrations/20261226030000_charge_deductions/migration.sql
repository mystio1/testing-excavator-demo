-- Transport, fuel and extra charges can come off the bill total instead of being added to it.
-- Only adds: every existing bill keeps false, i.e. its charges stay added.
ALTER TABLE "Bill" ADD COLUMN "deductTransport" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "deductFuel" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "deductExtra" BOOLEAN NOT NULL DEFAULT false;
