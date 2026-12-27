import { z } from "zod";
import { customItemsInput } from "@/lib/custom-items";
import { taxRef } from "@/lib/validation/bill";

const day = (message: string) => z.string().refine((v) => /^\d{4}-\d{2}-\d{2}/.test(v) && !Number.isNaN(Date.parse(v)), message);

export const quotationSchema = z
  .object({
    customerId: z.string().min(1, "Choose a customer"),
    kind: z.enum(["EXCAVATOR", "TRANSPORT"]).default("EXCAVATOR"),
    siteName: z.string().trim().max(200, "Site name is too long").optional(),
    date: day("Enter a valid date"),
    validUntil: z.union([z.literal(""), z.null(), day("Enter a valid date")]).optional(),
    billType: z.enum(["GST", "NON_GST"]).default("NON_GST"),
    taxId: taxRef,
    items: customItemsInput.min(1, "Add at least one item"),
    discount: z.number().min(0).max(100_000_000).default(0),
    roundToRupee: z.boolean().default(false),
    notes: z.string().trim().max(2000, "Notes are too long").optional(),
    expectedVersion: z.number().int().min(0).optional(),
  })
  .refine((q) => !q.validUntil || q.validUntil >= q.date, { message: "The quotation can't expire before its date", path: ["validUntil"] });
export type QuotationInput = z.infer<typeof quotationSchema>;

export const quotationStatusSchema = z.object({ status: z.enum(["DRAFT", "SENT", "ACCEPTED", "REJECTED"]) });
export const convertQuotationSchema = z.object({ billDate: day("Enter a valid date") });
