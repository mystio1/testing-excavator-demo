import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { BillPreview } from "@/components/bill/bill-preview";
import { lineAmountRupees } from "@/components/bill/money-preview";
import { expect, it } from "vitest";
import { generateBillSchema } from "@/lib/validation/bill";
import { generateDirectBillSchema } from "@/lib/validation/directBill";
import { siteRateFor } from "@/components/bill/site-defaults";

const base = { customerId: "c", billDate: "2026-10-31", billType: "NON_GST" };
const site = { id: "s", name: "Site", bucketRate: 1950, breakerRate: 2200 };

it("requires a tool and positive rate for each selected work record", () => {
  const bucket = { attachment: "Bucket", ratePerHour: siteRateFor(site, "Bucket") };
  const breaker = { attachment: "Breaker", ratePerHour: siteRateFor(site, "Breaker") };
  const parse = (sessionPrices: unknown) =>
    generateBillSchema.safeParse({ ...base, workSessionIds: ["bucket", "breaker"], sessionPrices });
  expect(parse({ bucket, breaker }).success).toBe(true);
  expect(parse({ bucket }).success).toBe(false);
  expect(parse({ bucket, breaker: { ...breaker, ratePerHour: 0 } }).success).toBe(false);
  expect(parse({ bucket, breaker: { ...breaker, attachment: "" } }).success).toBe(false);
  expect(siteRateFor(site, "Chaining")).toBeNull();
});

it("does not let a priced bucket hide an unpriced breaker", () => {
  const direct = { ...base, excavatorId: "m", fromDate: "2026-10-01", toDate: base.billDate,
    bucketHours: 12.7, breakerHours: 14.4, bucketRate: 1950 };
  expect(generateDirectBillSchema.safeParse(direct).success).toBe(false);
  expect(generateDirectBillSchema.safeParse({ ...direct, breakerRate: 2200 }).success).toBe(true);
});

it("renders dated tool lines and the net amount after diesel", () => {
  const items = [4.4, 8.3, 4.7, 8.3, 1.4].map((hours, i) => {
    const attachment = i < 2 ? "Bucket" : "Breaker";
    const ratePerHour = siteRateFor(site, attachment)!;
    const date = new Date(2026, 9, 8 + i);
    return { hours, ratePerHour, attachment, excavatorName: "PC 200", machineNumber: null,
      siteName: "Site A", fromDate: date, toDate: date, amount: lineAmountRupees(hours, ratePerHour) };
  });
  const subtotal = items.reduce((sum, item) => sum + item.amount, 0);
  const dieselAdvance = lineAmountRupees(420, 98.55);
  const html = renderToStaticMarkup(createElement(BillPreview, { bill: {
    items, subtotal, dieselAdvance, totalAmount: subtotal - dieselAdvance,
    billDate: new Date(2026, 9, 17), billType: "NON_GST", billNumber: "01", customerName: "Customer",
    transportCharges: 0, fuelCharges: 0, extraCharges: 0, discount: 0, bucketCharge: 0, breakerCharge: 0,
    letterhead: { businessName: "Company", ownerName: "", businessAddress: null, businessPhone: "",
      businessGstin: null, businessTagline: null, logoLeftUrl: null, logoRightUrl: null,
      signatureUrl: null, accentColor: "", bankAccount: null },
  }}));
  for (const value of ["Site A", "PC 200", "08 Oct 2026", "12 Oct 2026", "Bucket", "Breaker",
    "1,950", "2,200", "56,445", "15,054"]) expect(html).toContain(value);
});
