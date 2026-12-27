-- GST tax list. Bills keep a copy of the tax they used, so nothing here changes an existing bill.
CREATE TABLE "TaxRate" (
  "id" TEXT NOT NULL,
  "version" INTEGER NOT NULL DEFAULT 0,
  "businessId" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "kind" TEXT NOT NULL,
  "rate" DECIMAL(6,3) NOT NULL,
  "cgstTaxId" TEXT,
  "sgstTaxId" TEXT,
  "isBuiltIn" BOOLEAN NOT NULL DEFAULT false,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "TaxRate_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "TaxRate_rate_range" CHECK ("rate" >= 0 AND "rate" <= 100),
  CONSTRAINT "TaxRate_kind" CHECK ("kind" IN ('EXEMPT', 'CGST', 'SGST', 'IGST', 'GROUP')),
  CONSTRAINT "TaxRate_group_parts" CHECK (("kind" = 'GROUP') = ("cgstTaxId" IS NOT NULL AND "sgstTaxId" IS NOT NULL))
);
CREATE UNIQUE INDEX "TaxRate_businessId_name_key" ON "TaxRate"("businessId", "name");
ALTER TABLE "TaxRate" ADD CONSTRAINT "TaxRate_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "TaxRate" ADD CONSTRAINT "TaxRate_cgstTaxId_fkey" FOREIGN KEY ("cgstTaxId") REFERENCES "TaxRate"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE "TaxRate" ADD CONSTRAINT "TaxRate_sgstTaxId_fkey" FOREIGN KEY ("sgstTaxId") REFERENCES "TaxRate"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- The tax copied into each bill. All empty on bills made before this.
ALTER TABLE "Bill" ADD COLUMN "taxLines" JSONB, ADD COLUMN "chargesTax" JSONB;
ALTER TABLE "BillItem" ADD COLUMN "tax" JSONB;

-- SEED: the starting list for every existing business. Safe to run again.
INSERT INTO "TaxRate" ("id", "businessId", "name", "kind", "rate", "isBuiltIn", "updatedAt")
SELECT 'tax_' || b."id" || '_' || t.key, b."id", t.name, t.kind, t.rate, true, CURRENT_TIMESTAMP
FROM "Business" b CROSS JOIN (VALUES
  ('exempt', 'Exempted', 'EXEMPT', 0),
  ('cgst-0', 'CGST@0%', 'CGST', 0),
  ('cgst-0.125', 'CGST@0.125%', 'CGST', 0.125),
  ('cgst-1.5', 'CGST@1.5%', 'CGST', 1.5),
  ('cgst-2.5', 'CGST@2.5%', 'CGST', 2.5),
  ('cgst-6', 'CGST@6%', 'CGST', 6),
  ('cgst-9', 'CGST@9%', 'CGST', 9),
  ('cgst-14', 'CGST@14%', 'CGST', 14),
  ('cgst-20', 'CGST@20%', 'CGST', 20),
  ('sgst-0', 'SGST@0%', 'SGST', 0),
  ('sgst-0.125', 'SGST@0.125%', 'SGST', 0.125),
  ('sgst-1.5', 'SGST@1.5%', 'SGST', 1.5),
  ('sgst-2.5', 'SGST@2.5%', 'SGST', 2.5),
  ('sgst-6', 'SGST@6%', 'SGST', 6),
  ('sgst-9', 'SGST@9%', 'SGST', 9),
  ('sgst-14', 'SGST@14%', 'SGST', 14),
  ('sgst-20', 'SGST@20%', 'SGST', 20),
  ('igst-0', 'IGST@0%', 'IGST', 0),
  ('igst-0.25', 'IGST@0.25%', 'IGST', 0.25),
  ('igst-3', 'IGST@3%', 'IGST', 3),
  ('igst-5', 'IGST@5%', 'IGST', 5),
  ('igst-12', 'IGST@12%', 'IGST', 12),
  ('igst-18', 'IGST@18%', 'IGST', 18),
  ('igst-28', 'IGST@28%', 'IGST', 28),
  ('igst-40', 'IGST@40%', 'IGST', 40)
) AS t(key, name, kind, rate)
ON CONFLICT DO NOTHING;

INSERT INTO "TaxRate" ("id", "businessId", "name", "kind", "rate", "cgstTaxId", "sgstTaxId", "isBuiltIn", "updatedAt")
SELECT 'tax_' || b."id" || '_' || t.key, b."id", t.name, 'GROUP', t.rate,
       'tax_' || b."id" || '_cgst-' || t.half, 'tax_' || b."id" || '_sgst-' || t.half, true, CURRENT_TIMESTAMP
FROM "Business" b CROSS JOIN (VALUES
  ('gst-0', 'GST@0%', 0, '0'),
  ('gst-0.25', 'GST@0.25%', 0.25, '0.125'),
  ('gst-3', 'GST@3%', 3, '1.5'),
  ('gst-5', 'GST@5%', 5, '2.5'),
  ('gst-12', 'GST@12%', 12, '6'),
  ('gst-18', 'GST@18%', 18, '9'),
  ('gst-28', 'GST@28%', 28, '14'),
  ('gst-40', 'GST@40%', 40, '20')
) AS t(key, name, rate, half)
ON CONFLICT DO NOTHING;
