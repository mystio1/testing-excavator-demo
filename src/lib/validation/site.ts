import { z } from "zod";
import { MAX_SITE_TOOLS } from "@/lib/attachments";

export const SITE_TYPES = ["CUSTOMER_SITE", "SELF_SITE"] as const;
/** Stored values. ON_HOLD is shown as "Deactive" (the stored value is kept so existing sites keep
 * their status); PARTIAL = part of the job done, machines may come back. */
export const SITE_STATUSES = ["ACTIVE", "PARTIAL", "COMPLETED", "ON_HOLD"] as const;
export type SiteStatus = (typeof SITE_STATUSES)[number];
export const SITE_STATUS_LABEL: Record<SiteStatus, string> = {
  ACTIVE: "Ongoing",
  PARTIAL: "Partially Completed",
  COMPLETED: "Completed",
  ON_HOLD: "Deactive",
};

const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Dates must look like YYYY-MM-DD")
  .refine((v) => !Number.isNaN(Date.parse(v)), "Not a valid date");

/** "" (an empty form field) is treated as "not provided". */
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, "Value is too long")
    .optional()
    .transform((v) => (v ? v : undefined));

const optionalDate = z
  .string()
  .trim()
  .optional()
  .transform((v) => (v ? v : undefined))
  .pipe(isoDate.optional());

const rate = z.number("Enter a number").min(0, "Rate cannot be negative").max(99_999_999, "Rate is too large");

export const siteTypeSchema = z.enum(SITE_TYPES);
export const siteStatusSchema = z.enum(SITE_STATUSES);

export const createSiteSchema = z
  .object({
    name: z.string().trim().min(1, "Enter the site name").max(200, "Site name is too long"),
    type: siteTypeSchema.default("CUSTOMER_SITE"),
    customerId: z.string().trim().max(128).nullish(),
    address: z.string().trim().max(500, "Location is too long").nullish(),
    status: siteStatusSchema.default("ACTIVE"),
    bucketRate: rate.nullish(),
    breakerRate: rate.nullish(),
  })
  .refine((v) => v.type === "SELF_SITE" || !!v.customerId, {
    path: ["customerId"],
    message: "Choose the customer for this site",
  });
export type CreateSiteInput = z.infer<typeof createSiteSchema>;

/** PATCH /api/sites/[id]: site basics. Rates have their own endpoint (they are effective-dated). */
export const updateSiteSchema = z.object({
  name: z.string().trim().min(1, "Enter the site name").max(200, "Site name is too long").optional(),
  type: siteTypeSchema.optional(),
  customerId: z.string().trim().max(128).nullish(),
  address: z.string().trim().max(500, "Location is too long").nullish(),
  status: siteStatusSchema.optional(),
  expectedVersion: z.number().int().min(0).nullish(),
});
export type UpdateSiteInput = z.infer<typeof updateSiteSchema>;

const toolRatesField = z
  .array(z.object({
    name: z.string().trim().min(1, "Enter the tool name").max(40, "The tool name is too long"),
    rate: rate.positive("Enter a rate for every tool"),
  }))
  .max(MAX_SITE_TOOLS, "Too many tools")
  .superRefine((tools, ctx) => {
    const seen = new Set<string>();
    for (const { name } of tools) {
      const key = name.toLowerCase();
      if (["bucket", "breaker", "brekar"].includes(key)) ctx.addIssue({ code: "custom", message: `${name} has its own rate box` });
      else if (seen.has(key)) ctx.addIssue({ code: "custom", message: `${name} is added twice` });
      seen.add(key);
    }
  });

/** PATCH /api/sites/[id]/rates. `effectiveFrom` defaults to today. `toolRates` is the full list of the
 * other tools; left out (older apps) = no change to them. */
export const updateSiteRatesSchema = z.object({
  bucketRate: rate.nullable(),
  breakerRate: rate.nullable(),
  toolRates: toolRatesField.optional(),
  effectiveFrom: optionalDate,
  expectedVersion: z.number().int().min(0).nullish(),
});
export type UpdateSiteRatesInput = z.infer<typeof updateSiteRatesSchema>;

const pageNumber = z.coerce.number().int().min(1).max(100_000);
const pageSize = z.coerce.number().int().min(1).max(100);

/** GET /api/sites */
export const siteListQuerySchema = z.object({
  q: optionalText(100),
  type: siteTypeSchema.optional(),
  status: siteStatusSchema.optional(),
  excavatorId: optionalText(128),
  from: optionalDate,
  to: optionalDate,
  page: pageNumber.optional(),
  pageSize: pageSize.optional(),
});

/** GET /api/sites/[id]/analysis | daily | diesel */
export const siteAnalysisQuerySchema = z.object({
  excavatorId: optionalText(128),
  from: optionalDate,
  to: optionalDate,
  page: pageNumber.optional(),
  pageSize: pageSize.optional(),
});
