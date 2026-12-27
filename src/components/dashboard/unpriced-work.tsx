import Link from "next/link";
import { AlertTriangle } from "lucide-react";
import type { Plain } from "@/lib/plain";
import type { getUnpricedWork } from "@/lib/services/siteAnalysis";
import { formatDate } from "@/lib/utils/dates";
import { formatHours } from "@/lib/utils/hours";

type Entry = Plain<Awaited<ReturnType<typeof getUnpricedWork>>>[number];

/** Why these hours count as ₹0, and what the owner can do about it. */
function reason(e: Entry) {
  if (e.workType === "BUCKET" || e.workType === "BREAKER") {
    const name = e.workType === "BUCKET" ? "Bucket" : "Breaker";
    return `This site has no ${name} rate. Set it with "Effective from" on or before ${formatDate(e.date)}.`;
  }
  return e.tool
    ? `Sites have rates only for Bucket and Breaker, not for ${e.tool}. Its price is entered on the bill.`
    : "No tool was chosen for this work, so there is no rate to use.";
}

/** The warning that some hours are counted as ₹0, naming each one: when, which tool, machine and site. */
export function UnpricedWork({ hours, entries = [] }: { hours: number; entries?: Entry[] }) {
  if (hours <= 0) return null;
  const more = Math.round((hours - entries.reduce((n, e) => n + e.hours, 0)) * 100) / 100;
  return (
    <div className="flex gap-1.5 rounded-md bg-amber-500/10 px-2 py-1.5 text-xs text-amber-800 dark:text-amber-300">
      <AlertTriangle aria-hidden className="mt-0.5 size-3.5 shrink-0" />
      <div className="min-w-0 flex-1">
        <p>{formatHours(hours)} worked with no rate set — counted as ₹0.</p>
        {entries.length > 0 && (
          <ul className="mt-1 divide-y divide-amber-500/20">
            {entries.map((e) => (
              <li key={e.id} className="py-1.5 break-words">
                <p className="flex justify-between gap-3 font-semibold">
                  <span>{formatDate(e.date)} · {e.tool ?? "No tool"}</span>
                  <span className="whitespace-nowrap">{formatHours(e.hours)}</span>
                </p>
                <p>
                  {e.machine} at{" "}
                  <Link href={`/site-analysis/detail?id=${encodeURIComponent(e.siteId)}`} className="font-semibold underline">
                    {e.site}
                  </Link>
                </p>
                <p className="opacity-80">{reason(e)}</p>
              </li>
            ))}
          </ul>
        )}
        {entries.length > 0 && more > 0 && <p>and {formatHours(more)} more on earlier days</p>}
      </div>
    </div>
  );
}
