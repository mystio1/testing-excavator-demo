import { z } from "zod";
import { MAX_HOURS, MAX_MONEY, METER_ORDER_MESSAGE, directExtras, metersInOrder, newBillExtras, taxRef } from "@/lib/validation/bill";

const money = () => z.coerce.number().min(0).max(MAX_MONEY, "That amount is too large");
const hours = () => z.coerce.number().min(0).max(MAX_HOURS, "That many hours is too large");

const dateField = (emptyMessage?: string) =>
  z
    .string()
    .min(1, emptyMessage)
    .refine((v) => !Number.isNaN(new Date(v).getTime()), "Enter a valid date");

export const generateDirectBillSchema = z
  .object({
    customerId: z.string().min(1),
    excavatorId: z.string().min(1, "Select a machine"),
    billDate: dateField(),
    fromDate: dateField("Select a start date"),
    toDate: dateField("Select an end date"),
    bucketHours: hours().default(0),
    bucketRate: money().default(0),
    breakerHours: hours().default(0),
    breakerRate: money().default(0),
    ...directExtras,
    ...newBillExtras,
    transportCharges: money().default(0),
    /** true = transport comes off the total instead of being added. */
    deductTransport: z.boolean().optional(),
    dieselLiters: hours().default(0),
    dieselPricePerLiter: money().default(0),
    deductDiesel: z.boolean().default(true),
    billType: z.enum(["GST", "NON_GST"]),
    billNumber: z.string().trim().optional(),
    taxId: taxRef,
    buyerGstin: z.string().trim().optional(),
    bankAccountId: z.string().trim().optional(),
    notes: z.string().trim().optional(),
    showCustomerPhone: z.boolean().default(true),
  })
  .refine(d => !d.bucketHours || d.bucketRate >= 0.01, { message: "Enter the Bucket rate", path: ["bucketRate"] })
  .refine(d => !d.breakerHours || d.breakerRate >= 0.01, { message: "Enter the Breaker rate", path: ["breakerRate"] })
  .refine(metersInOrder, { message: METER_ORDER_MESSAGE, path: ["endMeter"] })
  .refine(
    // Hours × rate is evaluated in the service with exact decimals; this is
    // only the "something to bill" guard, where a float product > 0 test is safe.
    (data) =>
      data.bucketHours * data.bucketRate + data.breakerHours * data.breakerRate + (data.deductTransport ? 0 : data.transportCharges) > 0 ||
      !!data.otherTools?.length,
    { message: "Enter hours for a tool, or transport charges", path: ["bucketHours"] },
  )
  .refine((data) => new Date(data.toDate) >= new Date(data.fromDate), {
    message: "End date must be on or after the start date",
    path: ["toDate"],
  });

export type GenerateDirectBillInput = z.infer<typeof generateDirectBillSchema>;
