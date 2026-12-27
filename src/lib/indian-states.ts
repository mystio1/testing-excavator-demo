import { z } from "zod";
import type { TaxSnapshot } from "@/lib/tax";

export const INDIAN_STATES = [
  "Andaman and Nicobar Islands", "Andhra Pradesh", "Arunachal Pradesh", "Assam", "Bihar", "Chandigarh", "Chhattisgarh",
  "Dadra and Nagar Haveli and Daman and Diu", "Delhi", "Goa", "Gujarat", "Haryana", "Himachal Pradesh", "Jammu and Kashmir",
  "Jharkhand", "Karnataka", "Kerala", "Ladakh", "Lakshadweep", "Madhya Pradesh", "Maharashtra", "Manipur", "Meghalaya",
  "Mizoram", "Nagaland", "Odisha", "Puducherry", "Punjab", "Rajasthan", "Sikkim", "Tamil Nadu", "Telangana", "Tripura",
  "Uttar Pradesh", "Uttarakhand", "West Bengal",
] as const;

/** "" clears it; left out = unchanged. */
export const stateField = z.union([z.literal(""), z.enum(INDIAN_STATES, "Choose a state from the list")]).optional();

/** true = other state (IGST), false = same state (CGST + SGST), null = not known: the chosen tax is used as it is. */
export const isInterState = (seller?: string | null, buyer?: string | null): boolean | null =>
  seller && buyer ? seller !== buyer : null;

/** The tax to charge once the two states are known: a GST group becomes IGST of the same rate for
 * another state, and the other way round. The rate, and so the amount, never changes. */
export function taxForStates<T extends TaxSnapshot>(tax: T, interState: boolean | null): T {
  if (interState === null || tax.kind === "EXEMPT" || (tax.kind === "IGST") === interState) return tax;
  const half = tax.rate / 2;
  return interState
    ? { ...tax, name: `IGST@${tax.rate}%`, kind: "IGST", cgstRate: null, sgstRate: null, igstRate: tax.rate }
    : { ...tax, name: `GST@${tax.rate}%`, kind: "GROUP", cgstRate: half, sgstRate: half, igstRate: null };
}

