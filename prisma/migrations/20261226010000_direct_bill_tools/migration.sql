-- Direct bills: tools other than Bucket / Breaker ([{name, hours, rate}]) and the hour-meter
-- readings printed on the bill. All empty on bills made before this.
ALTER TABLE "Bill" ADD COLUMN "otherTools" JSONB,
  ADD COLUMN "startMeter" DECIMAL(10,2),
  ADD COLUMN "endMeter" DECIMAL(10,2);
