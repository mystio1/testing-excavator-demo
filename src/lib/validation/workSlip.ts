import { z } from "zod";
import { inspectLetterheadImage } from "@/lib/validation/settings";

const version = z.number().int().min(0).optional();

/** PNG / JPG / WebP, checked by content; SVG is refused (see inspectLetterheadImage). */
const image = z.string().superRefine((value, ctx) => {
  const check = inspectLetterheadImage(value);
  if (!check.ok) ctx.addIssue({ code: "custom", message: check.message });
});

export const signWorkSchema = z.object({
  signedBy: z.string().trim().min(1, "Enter the name of the person signing").max(120, "That name is too long"),
  imageUrl: image,
  expectedVersion: version,
});
export type SignWorkInput = z.infer<typeof signWorkSchema>;

export const updateWorkSlipSchema = z.object({
  overtimeHours: z.number().min(0).max(10_000, "That many hours is too large").nullable().optional(),
  dieselBy: z.enum(["OWNER", "CUSTOMER"]).nullable().optional(),
  expectedVersion: version,
});
export type UpdateWorkSlipInput = z.infer<typeof updateWorkSlipSchema>;

export const workPhotoSchema = z.object({ imageUrl: image });
