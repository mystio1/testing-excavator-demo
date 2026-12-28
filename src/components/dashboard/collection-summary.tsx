"use client";

import { Cell, Pie, PieChart, ResponsiveContainer } from "recharts";
import { formatCurrency } from "@/lib/utils/currency";

/** How much of the period's Total Amount has been collected. Work and monthly rent that are not billed yet
 * count as still to collect, so the ring agrees with the Total Amount and Pending Amount cards. */
export function CollectionSummary({ collected, unpaid, unbilled }: { collected: number; unpaid: number; unbilled: number }) {
  const total = collected + unpaid + unbilled;
  const pct = total > 0 ? (collected / total) * 100 : 0;
  // Never "0%" when something came in, nor "100%" while something is left.
  const shownPct = pct > 0 && pct < 1 ? "<1" : pct > 99 && pct < 100 ? ">99" : Math.round(pct);
  const parts = [
    { name: "Collected", value: collected, color: "var(--working)" },
    { name: "Billed, not paid", value: unpaid, color: "var(--destructive)" },
    { name: "Not billed yet", value: unbilled, color: "var(--primary)" },
  ];
  const slices = total > 0 ? parts.filter((p) => p.value > 0) : [{ name: "Nothing yet", value: 1, color: "var(--muted)" }];

  return (
    <div className="flex flex-col gap-5">
      <div className="relative mx-auto size-[200px] shrink-0">
        <ResponsiveContainer width="100%" height="100%">
          <PieChart>
            <Pie data={slices} dataKey="value" innerRadius={68} outerRadius={100} startAngle={90} endAngle={-270} stroke="none">
              {slices.map((s) => (
                <Cell key={s.name} fill={s.color} />
              ))}
            </Pie>
          </PieChart>
        </ResponsiveContainer>
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
          <p className="text-3xl font-extrabold tabular-nums">{shownPct}%</p>
          <p className="text-xs text-muted-foreground">Collected</p>
        </div>
      </div>

      <div className="flex flex-col gap-2.5">
        {parts.map((p) => (
          <div key={p.name} className="flex items-center justify-between gap-3 text-sm">
            <span className="flex items-center gap-2 text-muted-foreground">
              <span className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: p.color }} />
              {p.name}
            </span>
            <span className="font-bold tabular-nums">{formatCurrency(p.value)}</span>
          </div>
        ))}
        <div className="mt-1 flex items-center justify-between border-t pt-3 text-sm">
          <span className="font-semibold text-muted-foreground">Total Amount</span>
          <span className="font-bold tabular-nums text-primary-text">{formatCurrency(total)}</span>
        </div>
      </div>
    </div>
  );
}
