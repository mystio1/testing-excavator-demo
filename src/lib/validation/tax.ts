import { z } from "zod";

const name = z.string().trim().min(1, "Enter a name").max(60, "That name is too long");
const rate = z.coerce.number().min(0, "The rate can't be negative").max(100, "The rate can't be more than 100%");
const id = z.string().min(1).max(200);

/** POST /api/settings/taxes: a single rate, or a CGST + SGST group (whose rate is worked out on the server). */
export const createTaxSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.enum(["CGST", "SGST", "IGST"]), name, rate }),
  z.object({ kind: z.literal("GROUP"), name, cgstTaxId: id, sgstTaxId: id }),
]);
export type CreateTaxInput = z.infer<typeof createTaxSchema>;

/** PATCH /api/settings/taxes/[id]: only the fields being changed. */
export const updateTaxSchema = z.object({
  name: name.optional(),
  rate: rate.optional(),
  cgstTaxId: id.optional(),
  sgstTaxId: id.optional(),
  isActive: z.boolean().optional(),
  expectedVersion: z.number().int().min(0).optional(),
});
export type UpdateTaxInput = z.infer<typeof updateTaxSchema>;
