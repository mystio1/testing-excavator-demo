import Link from "next/link";
import { AlertTriangle } from "lucide-react";
import { formatHours } from "@/lib/utils/hours";
import type { getMissingRateSites } from "@/lib/services/siteAnalysis";

export type MissingRateSites = Awaited<ReturnType<typeof getMissingRateSites>>;

export function MissingRateAlert({ sites }: { sites?: MissingRateSites }) {
  if (!sites?.length) return null;
  return (
    <div role="alert" className="mb-2 flex gap-2.5 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-200">
      <AlertTriangle className="mt-0.5 size-4 shrink-0" />
      <div className="flex flex-col gap-1">
        <p className="font-semibold">Site rate not set — this work is counted as ₹0</p>
        <p>Update the rate for these sites so machine revenue is shown correctly:</p>
        <ul className="flex flex-col gap-0.5">
          {sites.map((s) => (
            <li key={s.id}>
              <Link href={`/site-analysis/detail?id=${encodeURIComponent(s.id)}`} className="font-semibold underline">
                {s.name}
              </Link>{" "}
              — {s.missing.join(" & ")} rate missing ({formatHours(s.hours)})
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
