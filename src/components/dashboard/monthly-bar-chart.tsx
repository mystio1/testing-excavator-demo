"use client";

import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { formatCurrency, formatCurrencyCompact } from "@/lib/utils/currency";

// Functions can't be passed as props from a Server Component to a Client
// Component (not serializable), so the formatter is picked here from a
// plain string flag instead of being handed in as a callback.
const FORMATTERS = {
  currency: (v: number) => formatCurrency(v),
  hours: (v: number) => `${v} hrs`,
} as const;

// Short, so the axis stays narrow on a phone: ₹50K, ₹1.5L, 8 h.
const AXIS_FORMATTERS = {
  currency: (v: number) => {
    const abs = Math.abs(v);
    return abs >= 1000 && abs < 1_00_000 ? `${v < 0 ? "-" : ""}₹${Math.round(abs / 100) / 10}K` : formatCurrencyCompact(v);
  },
  hours: (v: number) => `${v} h`,
} as const;

export function MonthlyBarChart({
  data,
  dataKey,
  seriesLabel,
  valueKind,
}: {
  data: Record<string, string | number>[];
  dataKey: string;
  seriesLabel: string;
  valueKind: keyof typeof FORMATTERS;
}) {
  const formatValue = FORMATTERS[valueKind];
  const gradientId = `fill-${dataKey}`;

  if (data.length === 0) {
    return <p className="flex h-[200px] items-center justify-center text-sm text-muted-foreground">These dates have not come yet.</p>;
  }

  return (
    <ResponsiveContainer width="100%" height={200}>
      <AreaChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
        <defs>
          <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--primary)" stopOpacity={0.35} />
            <stop offset="100%" stopColor="var(--primary)" stopOpacity={0} />
          </linearGradient>
        </defs>
        <CartesianGrid vertical={false} stroke="var(--border)" strokeDasharray="3 5" />
        <XAxis
          dataKey="month"
          axisLine={false}
          tickLine={false}
          tick={{ fontSize: 12, fill: "var(--muted-foreground)" }}
          minTickGap={16}
        />
        <YAxis
          width={valueKind === "currency" ? 52 : 40}
          axisLine={false}
          tickLine={false}
          tick={{ fontSize: 12, fill: "var(--muted-foreground)" }}
          tickCount={5}
          tickFormatter={AXIS_FORMATTERS[valueKind]}
        />
        <Tooltip
          cursor={{ stroke: "var(--primary)", strokeWidth: 1, strokeDasharray: "3 3" }}
          contentStyle={{
            background: "var(--popover)",
            border: "1px solid var(--border)",
            borderRadius: 10,
            fontSize: 13,
            boxShadow: "0 8px 24px -8px rgba(0,0,0,0.25)",
          }}
          formatter={(value) => [formatValue(Number(value)), seriesLabel]}
        />
        <Area
          type="monotone"
          dataKey={dataKey}
          stroke="var(--primary)"
          strokeWidth={2.5}
          fill={`url(#${gradientId})`}
          dot={data.length === 1 ? { r: 4, fill: "var(--primary)", stroke: "none" } : false}
          activeDot={{ r: 4, fill: "var(--primary)", stroke: "var(--card)", strokeWidth: 2 }}
        />
      </AreaChart>
    </ResponsiveContainer>
  );
}
