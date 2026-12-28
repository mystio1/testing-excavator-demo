// Canonical values are always stored/submitted in English regardless of the
// displayed label's language, so downstream string-matching (e.g. Site
// Analysis's bucket/breaker hour split) keeps working no matter which
// operator language is active. Lives outside the "use client" picker so server
// code (validation, services) can import it as a real value.
export const ATTACHMENT_VALUES = ["Bucket", "Breaker", "Chaining"] as const;

export type AttachmentValue = (typeof ATTACHMENT_VALUES)[number];

export const TOOL_REQUIRED_MESSAGE = "Select the tool used (Bucket, Breaker or Chaining)";

/** Hourly rates by tool name, as stored on a site (Bucket and Breaker have their own columns). */
export type ToolRates = Record<string, number>;

export const MAX_SITE_TOOLS = 20;

export const sameTool = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

export const readToolRates = (value: unknown): ToolRates =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as ToolRates) : {};

/** The rate stored for exactly this tool, ignoring capitals; null when it has none. */
export function toolRateOf(rates: unknown, tool: string | null | undefined): number | null {
  const found = tool && Object.entries(readToolRates(rates)).find(([name]) => sameTool(name, tool));
  return found ? found[1] : null;
}
