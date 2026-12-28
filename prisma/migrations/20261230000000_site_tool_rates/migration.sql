-- Hourly rates of tools other than Bucket and Breaker: {"Chaining": 1800}. NULL = none.
ALTER TABLE "Site" ADD COLUMN "toolRates" JSONB;
ALTER TABLE "SiteRateHistory" ADD COLUMN "toolRates" JSONB;
