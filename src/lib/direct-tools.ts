/** The tools billed on a direct bill. Bucket and Breaker have their own columns;
 * any other tool (Chaining, or a name the owner types) is in Bill.otherTools. */

export type DirectTool = { name: string; hours: number; rate: number };

/** What the "add a tool" name box suggests. */
export const OTHER_TOOL_NAMES = ["Chaining"];

export const MAX_OTHER_TOOLS = 10;

type DirectBillTools = {
  bucketHours?: unknown;
  bucketRate?: unknown;
  breakerHours?: unknown;
  breakerRate?: unknown;
  otherTools?: unknown;
};

export const readOtherTools = (value: unknown): DirectTool[] => (Array.isArray(value) ? (value as DirectTool[]) : []);

/** Every tool with hours on a direct bill, in printing order. */
export function directTools(bill: DirectBillTools): DirectTool[] {
  return [
    { name: "Bucket", hours: Number(bill.bucketHours ?? 0), rate: Number(bill.bucketRate ?? 0) },
    { name: "Breaker", hours: Number(bill.breakerHours ?? 0), rate: Number(bill.breakerRate ?? 0) },
    ...readOtherTools(bill.otherTools),
  ].filter((t) => t.hours > 0);
}

/** Why these extra tools can't be billed, or null. Shared by the forms and the server. */
export function otherToolsProblem(tools: DirectTool[]): string | null {
  const seen = new Set(["bucket", "breaker"]);
  for (const t of tools) {
    const name = t.name.trim().toLowerCase();
    if (!name) return "Enter a name for every tool";
    if (seen.has(name)) return `${t.name.trim()} is on this bill twice`;
    seen.add(name);
    if (t.rate < 0.01) return "Enter a rate for every tool with hours";
  }
  return null;
}
