/** Bill lines that are not machine hours: trips, days, waiting, a fixed job. Shared by bills and quotations. */
import { z } from "zod";
import type { TaxSnapshot } from "@/lib/tax";

export const ITEM_UNITS = ["hour", "day", "month", "trip", "fixed"] as const;
export type ItemUnit = (typeof ITEM_UNITS)[number];
export const UNIT_LABEL: Record<ItemUnit, string> = { hour: "Hour", day: "Day", month: "Month", trip: "Trip", fixed: "Fixed" };
/** "3 trips", "1 day"; a fixed price has no quantity to print. */
export const qtyText = (qty: number, unit: ItemUnit) =>
  unit === "fixed" ? (qty === 1 ? "Fixed" : String(qty)) : `${qty} ${unit}${qty === 1 ? "" : "s"}`;

/** One-tap descriptions; anything else can be typed. */
export const ITEM_PRESETS: { description: string; unit: ItemUnit }[] = [
  { description: "Rock breaker", unit: "hour" },
  { description: "Operator overtime", unit: "hour" },
  { description: "Machine transport to site", unit: "trip" },
  { description: "Diesel", unit: "fixed" },
  { description: "Waiting", unit: "hour" },
];

export const MAX_CUSTOM_ITEMS = 200;

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((v) => !Number.isNaN(Date.parse(v)), "Enter a valid date");
const place = z.string().trim().max(120, "That place name is too long");

export const customItemInput = z.object({
  description: z.string().trim().min(1, "Describe every item").max(300, "That description is too long"),
  qty: z.coerce.number().min(0.01, "Enter a quantity for every item").max(100_000, "That quantity is too large"),
  unit: z.enum(ITEM_UNITS),
  rate: z.coerce.number().min(0, "A rate can't be negative").max(100_000_000, "That amount is too large"),
  /** A tax id; null = none; left out = the bill's tax. */
  taxId: z.string().min(1).max(300).nullable().optional(),
  // Transport trips
  date: day.optional(),
  from: place.optional(),
  to: place.optional(),
});
export const customItemsInput = z.array(customItemInput).max(MAX_CUSTOM_ITEMS, `At most ${MAX_CUSTOM_ITEMS} other items`);
export type CustomItemInput = z.infer<typeof customItemInput>;

/** As stored. `amount` is qty x rate, worked out on the server. */
export type BillCustomItem = Omit<CustomItemInput, "taxId"> & { amount: number; tax: TaxSnapshot | null };

export const readCustomItems = (value: unknown): BillCustomItem[] => (Array.isArray(value) ? (value as BillCustomItem[]) : []);
