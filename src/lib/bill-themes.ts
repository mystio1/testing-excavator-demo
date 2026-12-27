/**
 * Bill themes: the 15 looks, the branding saved on a business and copied onto each bill, and what
 * the free plan may use. No Prisma and no React, so the server and the screens share one rulebook.
 */
import { z } from "zod";

export type Plan = "free" | "premium";
export const planOf = (value: unknown): Plan => (value === "premium" ? "premium" : "free");

export const BILL_THEMES = [
  { id: "classic", name: "Classic", hint: "Coloured table header and total", premium: false },
  { id: "ledger", name: "Ledger", hint: "Full black grid", premium: false },
  { id: "clean", name: "Clean", hint: "Thin lines, little ink", premium: false },
  { id: "compact", name: "Compact", hint: "Small spacing for long bills", premium: false },
  { id: "slip", name: "Slip", hint: "Narrow slip for thermal printers", premium: false },
  { id: "banner", name: "Banner", hint: "Full-width coloured header", premium: true },
  { id: "side", name: "Side strip", hint: "Colour strip down the left edge", premium: true },
  { id: "twin", name: "Twin rule", hint: "Double rules and serif headings", premium: true },
  { id: "land", name: "Landscape", hint: "A4 landscape page", premium: true },
  { id: "hazard", name: "Hazard", hint: "Site stripes at top and bottom", premium: true },
  { id: "route", name: "Route", hint: "Timeline of stops, for transport", premium: true },
  { id: "machine", name: "Machine card", hint: "Machine, dates, meter and hours on top", premium: true },
  { id: "blocks", name: "Blocks", hint: "Soft rounded panels", premium: true },
  { id: "total", name: "Big total", hint: "Large title and total", premium: true },
  { id: "letter", name: "Letterhead", hint: "Framed, with a centred letterhead", premium: true },
] as const;

export type ThemeId = (typeof BILL_THEMES)[number]["id"];
/** The layouts from before themes (Machine Bill and Daily Summary), kept as a choice of their own. */
export const ORIGINAL_LOOK = "original";
const THEME_IDS = BILL_THEMES.map((t) => t.id) as [ThemeId, ...ThemeId[]];

export const COLOR_PRESETS = [
  { value: "#1f4e8c", name: "Blue" },
  { value: "#166534", name: "Green" },
  { value: "#b45309", name: "Amber" },
  { value: "#9f1239", name: "Red" },
  { value: "#1f2937", name: "Charcoal" },
] as const;

export const brandingSchema = z
  .object({
    themeId: z.enum([ORIGINAL_LOOK, ...THEME_IDS]).default("classic"),
    color: z
      .string()
      .regex(/^#[0-9a-fA-F]{6}$/, "Colour must look like #1f4e8c")
      .transform((v) => v.toLowerCase())
      .default(COLOR_PRESETS[0].value),
    // "both" prints the left and the right logo; the others print one.
    logoPosition: z.enum(["left", "right", "both", "center"]).default("left"),
    signatureType: z.enum(["upload", "draw"]).default("upload"),
    textScale: z.number().min(0.85).max(1.25).default(1),
    show: z
      .object({
        gstin: z.boolean().default(true),
        phone: z.boolean().default(true),
        words: z.boolean().default(true),
        bank: z.boolean().default(true),
        terms: z.boolean().default(true),
        customerSignature: z.boolean().default(true),
        watermark: z.boolean().default(false),
        hideTrackmargLine: z.boolean().default(false),
      })
      .prefault({}),
  })
  .strict();

export type BillBranding = z.output<typeof brandingSchema>;
export const DEFAULT_BRANDING: BillBranding = brandingSchema.parse({});

/** Branding from the database. null (no choice made yet, or unreadable) = the original layout. */
export function readBranding(value: unknown): BillBranding | null {
  if (value == null) return null;
  const parsed = brandingSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

export const isPremiumTheme = (id: string) => BILL_THEMES.some((t) => t.id === id && t.premium);
export const isPresetColor = (color: string) => COLOR_PRESETS.some((c) => c.value === color.toLowerCase());

/** The premium features a look uses, by name. Empty = the free plan may save it. */
export function premiumFeatures(b: BillBranding): string[] {
  return [
    isPremiumTheme(b.themeId) && "this theme",
    !isPresetColor(b.color) && "a custom colour",
    b.logoPosition === "center" && "a centred logo",
    b.show.watermark && "the watermark",
    b.show.hideTrackmargLine && "hiding the TrackMarg line",
  ].filter((v): v is string => !!v);
}

/** What a new bill of this plan gets: premium choices fall back to free ones, the rest is kept. */
export function effectiveBranding(b: BillBranding, plan: Plan): BillBranding {
  if (plan === "premium") return b;
  return {
    ...b,
    themeId: isPremiumTheme(b.themeId) ? DEFAULT_BRANDING.themeId : b.themeId,
    color: isPresetColor(b.color) ? b.color : DEFAULT_BRANDING.color,
    logoPosition: b.logoPosition === "center" ? "left" : b.logoPosition,
    show: { ...b.show, watermark: false, hideTrackmargLine: false },
  };
}

// ---- readable colours -------------------------------------------------------

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const hex = (parts: number[]) => `#${parts.map((v) => Math.round(v).toString(16).padStart(2, "0")).join("")}`;

/** WCAG relative luminance, 0 (black) to 1 (white). */
export function luminance(color: string): number {
  const [r, g, b] = rgb(color).map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** Black or white, whichever reads better on `color` (always at least 4.5:1). */
export const textOn = (color: string): string => (contrast("#ffffff", color) >= contrast("#000000", color) ? "#ffffff" : "#000000");

/** `color` for text on white, darkened until it can be read. */
export function inkOf(color: string): string {
  let parts = rgb(color);
  while (contrast("#ffffff", hex(parts)) < 4.5) parts = parts.map((v) => v * 0.9);
  return hex(parts);
}

/** A pale version of `color` for panels behind black text. */
export const tintOf = (color: string): string => hex(rgb(color).map((v) => v + (255 - v) * 0.9));
