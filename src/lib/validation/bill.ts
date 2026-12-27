import { z } from "zod";

/** Upper bound on rows in one bill (a month of daily rows for ~30 machines). Bounds the work a single
 * request can make the server do; Quick Fill itself caps at 62 days per machine. */
export const MAX_BILL_ROWS = 1000;
import { ApiHttpError } from "@/lib/api-error";
import { brandingSchema } from "@/lib/bill-themes";
import { customItemsInput } from "@/lib/custom-items";
import { MAX_OTHER_TOOLS, otherToolsProblem } from "@/lib/direct-tools";

/** Upper bounds keep every accepted value inside its NUMERIC column (money
 * NUMERIC(14,2), hours NUMERIC(10,2)) so an oversized number is a clean 422
 * instead of a database overflow. The service additionally bounds the total. */
export const MAX_MONEY = 100_000_000;
export const MAX_HOURS = 100_000;

/** Non-negative money input. Stays a coerced number (the service converts it
 * to an exact Decimal before any arithmetic). */
const money = (message?: string) => z.coerce.number().min(0, message).max(MAX_MONEY, "That amount is too large");
const hours = (message?: string) => z.coerce.number().min(0, message).max(MAX_HOURS, "That many hours is too large");

/** A non-empty string that actually parses as a date — an unparsable value
 * used to reach Prisma and surface as a 500. */
const dateField = (emptyMessage?: string) =>
  z
    .string()
    .min(1, emptyMessage)
    .refine((v) => !Number.isNaN(new Date(v).getTime()), "Enter a valid date");

/** A tax chosen from the list, by id; null = None. Which taxes are allowed and
 * what they come to is decided in services/taxes.ts: a rate or an amount sent
 * by a client is never read. `taxId` on the bill covers every line that does
 * not name its own; `chargesTaxId` is for charges and discount. */
export const taxRef = z.string().min(1).max(300).nullable().optional();

const meter = z.number().min(0).max(10_000_000, "That reading is too large").nullable().optional();

/** Direct bills: tools besides Bucket / Breaker, and the hour-meter readings to
 * print. Left out by an app that does not know them: an edit then keeps what is saved. */
export const directExtras = {
  otherTools: z
    .array(
      z.object({
        name: z.string().trim().min(1, "Enter a name for every tool").max(60, "That tool name is too long"),
        hours: hours().min(0.01, "Enter hours for every tool"),
        rate: money().min(0.01, "Enter a rate for every tool with hours"),
      }),
    )
    .max(MAX_OTHER_TOOLS, `A bill can have at most ${MAX_OTHER_TOOLS} other tools`)
    .superRefine((tools, ctx) => {
      const message = otherToolsProblem(tools);
      if (message) ctx.addIssue({ code: "custom", message });
    })
    .optional(),
  startMeter: meter,
  endMeter: meter,
};
export const metersInOrder = (d: { startMeter?: number | null; endMeter?: number | null }) =>
  d.startMeter == null || d.endMeter == null || d.endMeter >= d.startMeter;
export const METER_ORDER_MESSAGE = "The end hour meter is lower than the start";

/** Diesel the customer supplied. It is an advance against the bill, not a
 * charge, so litres x price comes OFF the total — unless the owner turns the
 * deduction off, in which case the figures are still recorded but not applied. */
const dieselFields = {
  dieselLiters: hours().default(0),
  dieselPricePerLiter: money().default(0),
  deductDiesel: z.boolean().default(true),
};

/** true = that charge comes off the total (after tax) instead of being added.
 * Left out by an app that does not know them: a new bill then adds the charge,
 * and an edit keeps what the bill has. */
const deductFields = {
  deductTransport: z.boolean().optional(),
  deductFuel: z.boolean().optional(),
  deductExtra: z.boolean().optional(),
};

/** Draft bills, due date, rounding and other items. All optional, so an app that does not know them
 * keeps creating issued bills exactly as before; on an edit "left out" keeps what is saved. */
const dueDate = z.union([dateField(), z.literal(""), z.null()]).transform((v) => (v === "" ? null : v)).optional();
export const billExtras = {
  dueDate,
  roundToRupee: z.boolean().optional(),
  /** Print the business's payment QR code. */
  showQr: z.boolean().optional(),
};
/** Printed when the bill has no machine rows. */
const billSite = z.string().trim().max(200, "Site name is too long").optional();
export const newBillExtras = { ...billExtras, draft: z.boolean().optional() };

export const generateBillSchema = z
  .object({
    customerId: z.string().min(1),
    workSessionIds: z.array(z.string().min(1)).min(1, "Select at least one work record").max(MAX_BILL_ROWS, `A bill can have at most ${MAX_BILL_ROWS} rows`),
    attachment: z.string().trim().optional(),
    /** Site name to print on every line; blank = each work record's own site. */
    siteName: z.string().trim().max(200, "Site name is too long").optional(),
    billDate: dateField(),
    ratePerHour: money().min(0.01).optional(),
    customItems: customItemsInput.optional(),
    ...newBillExtras,
    sessionPrices: z.record(z.string(), z.object({
      attachment: z.string().trim().min(1),
      ratePerHour: money().min(0.01).multipleOf(0.01),
      taxId: taxRef,
    })).optional(),
    transportCharges: money().default(0),
    fuelCharges: money().default(0),
    extraCharges: money().default(0),
    bucketCharge: money().default(0),
    breakerCharge: money().default(0),
    discount: money().default(0),
    ...deductFields,
    ...dieselFields,
    billType: z.enum(["GST", "NON_GST"]),
    billNumber: z.string().trim().optional(),
    taxId: taxRef,
    chargesTaxId: taxRef,
    buyerGstin: z.string().trim().optional(),
    bankAccountId: z.string().trim().optional(),
    notes: z.string().trim().optional(),
    showCustomerPhone: z.boolean().default(true),
  })
  .refine((data) => data.sessionPrices
    ? data.workSessionIds.every((id) => Object.hasOwn(data.sessionPrices!, id))
    : data.ratePerHour != null, { message: "Enter a rate for every selected record" });

export type GenerateBillInput = z.infer<typeof generateBillSchema>;

const chargeFields = {
  transportCharges: money().default(0),
  fuelCharges: money().default(0),
  extraCharges: money().default(0),
  bucketCharge: money().default(0),
  breakerCharge: money().default(0),
  discount: money().default(0),
  ...deductFields,
};

/** One line of a bill typed in by hand (Summary Bill / bill edit). `id` is
 * only present when editing an existing line, so its link back to the
 * underlying WorkSession (if any) survives the edit. */
export const billItemInputSchema = z
  .object({
    id: z.string().optional(),
    excavatorId: z.string().min(1, "Select a machine on every row"),
    siteName: z.string().trim().min(1, "Enter a site on every row"),
    attachment: z.string().trim().min(1, "Choose a tool on every row"),
    fromDate: dateField("Enter a date on every row"),
    toDate: dateField("Enter a date on every row"),
    hours: hours("Hours must be 0 or more"),
    ratePerHour: money().min(0.01, "Enter a rate on every row"),
    taxId: taxRef,
  })
  .refine((i) => new Date(i.toDate) >= new Date(i.fromDate), {
    message: "A row's end date is before its start date",
  });

export type BillItemInput = z.infer<typeof billItemInputSchema>;

/** Summary Bill — a normal (non-direct) bill whose lines are typed in
 * directly, so no logged WorkSessions are needed. */
export const generateSummaryBillSchema = z
  .object({
    customerId: z.string().min(1),
    billDate: dateField(),
    /** Transport bills carry trips (customItems) and need no machine rows. */
    kind: z.enum(["EXCAVATOR", "TRANSPORT"]).optional(),
    siteName: billSite,
    customItems: customItemsInput.optional(),
    ...newBillExtras,
    items: z.array(billItemInputSchema).max(MAX_BILL_ROWS, `A bill can have at most ${MAX_BILL_ROWS} rows`),
    ...chargeFields,
    ...dieselFields,
    billType: z.enum(["GST", "NON_GST"]),
    billNumber: z.string().trim().optional(),
    taxId: taxRef,
    chargesTaxId: taxRef,
    buyerGstin: z.string().trim().optional(),
    bankAccountId: z.string().trim().optional(),
    notes: z.string().trim().optional(),
    showCustomerPhone: z.boolean().default(true),
  })
  .refine((data) => data.items.length > 0 || !!data.customItems?.length, { message: "Add at least one row", path: ["items"] });

export type GenerateSummaryBillInput = z.infer<typeof generateSummaryBillSchema>;

/** Admin edit of an already-generated bill — everything can change. Normal /
 * summary bills send `items`; direct bills send the direct-bill fields.
 *
 * `expectedVersion` is the `version` of the bill the form was loaded from
 * (optimistic concurrency — omitted by older installed apps, which skips the
 * check). `reason` is stored on the audit entry. */
export const updateBillSchema = z
  .object({
    customerId: z.string().min(1),
    billDate: dateField(),
    billNumber: z.string().trim().min(1, "Enter a bill number"),
    items: z.array(billItemInputSchema).max(MAX_BILL_ROWS, `A bill can have at most ${MAX_BILL_ROWS} rows`).optional(),
    customItems: customItemsInput.optional(),
    siteName: billSite,
    ...billExtras,
    ...chargeFields,
    ...dieselFields,
    billType: z.enum(["GST", "NON_GST"]),
    taxId: taxRef,
    chargesTaxId: taxRef,
    buyerGstin: z.string().trim().optional(),
    bankAccountId: z.string().trim().optional(),
    notes: z.string().trim().optional(),
    showCustomerPhone: z.boolean().default(true),
    // Direct-bill-only fields
    excavatorId: z.string().optional(),
    fromDate: z.string().optional(),
    toDate: z.string().optional(),
    bucketHours: hours().default(0),
    bucketRate: money().default(0),
    breakerHours: hours().default(0),
    breakerRate: money().default(0),
    ...directExtras,
    expectedVersion: z.number().int().min(0).optional(),
    reason: z.string().trim().max(500).optional(),
  })
  .refine(d => !d.bucketHours || d.bucketRate >= 0.01, { message: "Enter the Bucket rate" })
  .refine(d => !d.breakerHours || d.breakerRate >= 0.01, { message: "Enter the Breaker rate" })
  .refine(metersInOrder, { message: METER_ORDER_MESSAGE });

export type UpdateBillInput = z.infer<typeof updateBillSchema>;

/** A payment can be any positive amount down to one paisa (the last rupee of a
 * balance like ₹33,849.40 is a legitimate payment). */
const paymentAmount = z.coerce
  .number()
  .min(0.01, "Enter an amount greater than 0")
  .max(999_999_999_999, "That amount is too large");

/** UPI / cheque / bank reference. */
const paymentReference = z.string().trim().max(100, "That reference is too long").optional();

export const addPaymentSchema = z.object({
  billId: z.string().min(1),
  amount: paymentAmount,
  date: dateField(),
  method: z.string().trim().optional(),
  reference: paymentReference,
  notes: z.string().trim().optional(),
});

export type AddPaymentInput = z.infer<typeof addPaymentSchema>;

export const updatePaymentSchema = z.object({
  amount: paymentAmount,
  date: dateField(),
  method: z.string().trim().optional(),
  reference: paymentReference,
  notes: z.string().trim().optional(),
  expectedVersion: z.number().int().min(0).optional(),
  reason: z.string().trim().max(500).optional(),
});

export type UpdatePaymentInput = z.infer<typeof updatePaymentSchema>;

export const issueBillSchema = z.object({ expectedVersion: z.number().int().min(0).optional() });
export const cancelBillSchema = z.object({
  expectedVersion: z.number().int().min(0).optional(),
  reason: z.string().trim().min(3, "Enter why the bill is cancelled").max(500, "Keep the reason under 500 characters"),
});
export const billBrandingSchema = z.object({
  branding: brandingSchema,
  /** true = also use this look for all future bills. */
  allFuture: z.boolean().default(false),
  expectedVersion: z.number().int().min(0).optional(),
});

const isoDay = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Dates must look like YYYY-MM-DD")
  .refine((v) => !Number.isNaN(Date.parse(v)), "Not a valid date");

/** Query string of GET /api/bills/export. Unvalidated `from`/`to` used to reach Date parsing and Prisma. */
export const billsExportQuerySchema = z.object({
  customerId: z.string().min(1).max(64).optional(),
  filter: z.enum(["app", "self"]).optional(),
  from: isoDay.optional(),
  to: isoDay.optional(),
  // Longer text is cut, not rejected (the UI search box is unbounded; the old route silently sliced too).
  q: z.string().trim().transform((v) => v.slice(0, 100)).optional(),
});

/** DELETE requests carry no body, so the version the client loaded travels as
 * `?expectedVersion=3`. Absent (older apps) → no check. */
export function parseExpectedVersion(req: Request): number | undefined {
  const raw = new URL(req.url).searchParams.get("expectedVersion");
  if (raw === null || raw === "") return undefined;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0) throw new ApiHttpError("BAD_REQUEST", "expectedVersion must be a non-negative integer");
  return n;
}

/** GET /api/bills/direct/hours — the recorded hours a direct bill for this
 * customer, machine and period would cover. */
export const directBillHoursQuerySchema = z
  .object({
    customerId: z.string().trim().min(1).max(128),
    excavatorId: z.string().trim().min(1).max(128),
    from: isoDay,
    to: isoDay,
  })
  .refine((q) => q.from <= q.to, "'From' must be on or before 'To'");

/** GET /api/bills/summary/hours: the same for several machines of a Summary Bill.
 * `billId` is the bill being edited, if any. */
export const summaryBillHoursQuerySchema = z
  .object({
    customerId: z.string().trim().min(1).max(128),
    machineIds: z
      .string()
      .transform((v) => [...new Set(v.split(",").filter(Boolean))])
      .pipe(z.array(z.string().max(128)).min(1).max(100)),
    from: isoDay,
    to: isoDay,
    billId: z.string().trim().min(1).max(128).optional(),
  })
  .refine((q) => q.from <= q.to, "'From' must be on or before 'To'");
