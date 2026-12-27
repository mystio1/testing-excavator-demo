-- Complete billing: draft / issued / cancelled bills, other items, rounding, due dates, quotations,
-- signed work records, bill themes and the free / premium plan.
-- Only adds. Every existing bill becomes ISSUED (which is what it was) and keeps its look:
-- "branding" / "billBranding" stay null, meaning "the layout used before themes".
ALTER TABLE "Business" ADD COLUMN "plan" TEXT NOT NULL DEFAULT 'free',
  ADD COLUMN "billBranding" JSONB,
  ADD COLUMN "state" TEXT,
  ADD COLUMN "upiId" TEXT,
  ADD COLUMN "billTerms" TEXT;
ALTER TABLE "Business" ADD CONSTRAINT "Business_plan_check" CHECK ("plan" IN ('free', 'premium'));

ALTER TABLE "Customer" ADD COLUMN "state" TEXT,
  ADD COLUMN "paymentTermsDays" INTEGER;

ALTER TABLE "Excavator" ADD COLUMN "machineType" TEXT,
  ADD COLUMN "tonnage" DECIMAL(6,2),
  ADD COLUMN "attachments" JSONB,
  ADD COLUMN "hourlyRates" JSONB,
  ADD COLUMN "minimumHours" DECIMAL(4,2);

ALTER TABLE "WorkSession" ADD COLUMN "overtimeHours" DECIMAL(8,2),
  ADD COLUMN "dieselBy" TEXT,
  ADD COLUMN "signedBy" TEXT,
  ADD COLUMN "signedAt" TIMESTAMP(3);

CREATE TABLE "WorkAttachment" (
  "id" TEXT NOT NULL,
  "businessId" TEXT NOT NULL,
  "workSessionId" TEXT NOT NULL,
  "kind" TEXT NOT NULL,
  "dataUrl" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "WorkAttachment_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "WorkAttachment_kind_check" CHECK ("kind" IN ('PHOTO', 'SIGNATURE'))
);
CREATE INDEX "WorkAttachment_businessId_idx" ON "WorkAttachment"("businessId");
CREATE INDEX "WorkAttachment_workSessionId_idx" ON "WorkAttachment"("workSessionId");
-- One customer signature per work record.
CREATE UNIQUE INDEX "WorkAttachment_one_signature" ON "WorkAttachment"("workSessionId") WHERE "kind" = 'SIGNATURE';
ALTER TABLE "WorkAttachment" ADD CONSTRAINT "WorkAttachment_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "WorkAttachment" ADD CONSTRAINT "WorkAttachment_workSessionId_fkey" FOREIGN KEY ("workSessionId") REFERENCES "WorkSession"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "Bill" ADD COLUMN "lifecycle" TEXT NOT NULL DEFAULT 'ISSUED',
  ADD COLUMN "kind" TEXT NOT NULL DEFAULT 'EXCAVATOR',
  ADD COLUMN "issuedAt" TIMESTAMP(3),
  ADD COLUMN "cancelledAt" TIMESTAMP(3),
  ADD COLUMN "cancelReason" TEXT,
  ADD COLUMN "dueDate" TIMESTAMP(3),
  ADD COLUMN "customItems" JSONB,
  ADD COLUMN "customTotal" DECIMAL(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN "roundToRupee" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "roundOff" DECIMAL(4,2) NOT NULL DEFAULT 0,
  ADD COLUMN "branding" JSONB;
ALTER TABLE "Bill" ADD CONSTRAINT "Bill_lifecycle_check" CHECK ("lifecycle" IN ('DRAFT', 'ISSUED', 'CANCELLED'));
ALTER TABLE "Bill" ADD CONSTRAINT "Bill_kind_check" CHECK ("kind" IN ('EXCAVATOR', 'TRANSPORT'));
CREATE INDEX "Bill_businessId_lifecycle_idx" ON "Bill"("businessId", "lifecycle");

-- Hours actually worked, when the machine's minimum hours made the billed hours higher.
ALTER TABLE "BillItem" ADD COLUMN "workedHours" DECIMAL(10,2);

ALTER TABLE "Payment" ADD COLUMN "reference" TEXT;

CREATE TABLE "Quotation" (
  "id" TEXT NOT NULL,
  "version" INTEGER NOT NULL DEFAULT 0,
  "businessId" TEXT NOT NULL,
  "customerId" TEXT NOT NULL,
  "number" TEXT NOT NULL,
  "kind" TEXT NOT NULL DEFAULT 'EXCAVATOR',
  "siteName" TEXT,
  "date" TIMESTAMP(3) NOT NULL,
  "validUntil" TIMESTAMP(3),
  "status" TEXT NOT NULL DEFAULT 'DRAFT',
  "billType" TEXT NOT NULL DEFAULT 'NON_GST',
  "items" JSONB NOT NULL,
  "subtotal" DECIMAL(14,2) NOT NULL,
  "discount" DECIMAL(14,2) NOT NULL DEFAULT 0,
  "cgst" DECIMAL(14,2),
  "sgst" DECIMAL(14,2),
  "igst" DECIMAL(14,2),
  "taxLines" JSONB,
  "taxSnapshot" JSONB,
  "roundToRupee" BOOLEAN NOT NULL DEFAULT false,
  "roundOff" DECIMAL(4,2) NOT NULL DEFAULT 0,
  "totalAmount" DECIMAL(14,2) NOT NULL,
  "notes" TEXT,
  "letterhead" JSONB NOT NULL,
  "branding" JSONB,
  "convertedBillId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "Quotation_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "Quotation_total_check" CHECK ("totalAmount" >= 0),
  CONSTRAINT "Quotation_status_check" CHECK ("status" IN ('DRAFT', 'SENT', 'ACCEPTED', 'REJECTED', 'CONVERTED'))
);
CREATE UNIQUE INDEX "Quotation_businessId_number_key" ON "Quotation"("businessId", "number");
CREATE UNIQUE INDEX "Quotation_convertedBillId_key" ON "Quotation"("convertedBillId");
CREATE INDEX "Quotation_customerId_idx" ON "Quotation"("customerId");
ALTER TABLE "Quotation" ADD CONSTRAINT "Quotation_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Quotation" ADD CONSTRAINT "Quotation_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Quotation" ADD CONSTRAINT "Quotation_convertedBillId_fkey" FOREIGN KEY ("convertedBillId") REFERENCES "Bill"("id") ON DELETE SET NULL ON UPDATE CASCADE;
