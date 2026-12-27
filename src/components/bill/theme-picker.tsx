"use client";

import { memo, useState } from "react";
import { Check, Crown } from "lucide-react";
import { BILL_THEMES, COLOR_PRESETS, DEFAULT_BRANDING, ORIGINAL_LOOK, isPresetColor, type BillBranding, type ThemeId } from "@/lib/bill-themes";
import type { DocData } from "@/lib/bill-doc";
import { cn } from "@/lib/utils";
import { DocFrame } from "./doc-frame";
import { ThemedDoc } from "./themed-doc";

const FILTERS = ["All", "Free", "Premium"] as const;

const Thumbnail = memo(function Thumbnail({ doc, theme, color }: { doc: DocData; theme: ThemeId; color: string }) {
  return (
    <div inert className="h-36 overflow-hidden bg-white">
      <DocFrame thumbnail>
        <ThemedDoc doc={doc} branding={{ ...DEFAULT_BRANDING, themeId: theme, color }} />
      </DocFrame>
    </div>
  );
});

export function PremiumBadge() {
  return (
    <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-900">
      <Crown aria-hidden className="size-3" />
      Premium
    </span>
  );
}

/** The theme gallery. `doc` is what the thumbnails show. */
export function ThemeGallery({
  doc,
  value,
  onChange,
}: {
  doc: DocData;
  value: BillBranding;
  onChange: (themeId: BillBranding["themeId"]) => void;
}) {
  const [filter, setFilter] = useState<(typeof FILTERS)[number]>("All");
  const themes = BILL_THEMES.filter((t) => filter === "All" || t.premium === (filter === "Premium"));
  const tile = (selected: boolean) =>
    cn(
      "flex min-w-0 flex-col overflow-hidden rounded-lg border-2 bg-card text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
      selected ? "border-primary" : "border-border",
    );

  return (
    <div className="flex flex-col gap-3">
      <div role="group" aria-label="Show themes" className="grid grid-cols-3 gap-1 rounded-lg bg-muted p-1">
        {FILTERS.map((f) => (
          <button
            key={f}
            type="button"
            aria-pressed={filter === f}
            onClick={() => setFilter(f)}
            className={cn("min-h-11 rounded-md text-sm font-semibold", filter === f ? "bg-card text-foreground shadow-sm" : "text-foreground/70")}
          >
            {f}
          </button>
        ))}
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
        {filter !== "Premium" && (
          <button type="button" aria-pressed={value.themeId === ORIGINAL_LOOK} onClick={() => onChange(ORIGINAL_LOOK)} className={tile(value.themeId === ORIGINAL_LOOK)}>
            <div className="flex h-36 items-center justify-center bg-white p-2 text-center font-serif text-lg font-bold text-black italic">
              <span className="border-2 border-black px-3 py-6">MACHINE BILL</span>
            </div>
            <TileText name="Machine Bill" hint="The TrackMarg layout from before themes" selected={value.themeId === ORIGINAL_LOOK} />
          </button>
        )}
        {themes.map((t) => (
          <button key={t.id} type="button" aria-pressed={value.themeId === t.id} onClick={() => onChange(t.id)} className={tile(value.themeId === t.id)}>
            <Thumbnail doc={doc} theme={t.id} color={value.color} />
            <TileText name={t.name} hint={t.hint} selected={value.themeId === t.id} premium={t.premium} />
          </button>
        ))}
      </div>
    </div>
  );
}

const TileText = ({ name, hint, selected, premium }: { name: string; hint: string; selected: boolean; premium?: boolean }) => (
  <span className="flex flex-1 flex-col gap-1 border-t p-2">
    <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm font-semibold">
      {selected && <Check aria-hidden className="size-4 text-primary-text" />}
      {name}
      {premium && <PremiumBadge />}
    </span>
    <span className="text-xs text-muted-foreground">{hint}</span>
  </span>
);

export function ColorPicker({ value, onChange }: { value: string; onChange: (color: string) => void }) {
  const custom = !isPresetColor(value);
  return (
    <div role="group" aria-label="Colour" className="flex flex-wrap items-center gap-2">
      {COLOR_PRESETS.map((c) => (
        <button
          key={c.value}
          type="button"
          aria-label={c.name}
          aria-pressed={value === c.value}
          onClick={() => onChange(c.value)}
          className="flex size-11 items-center justify-center rounded-full border-2 border-border outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          style={{ backgroundColor: c.value }}
        >
          {value === c.value && <Check aria-hidden className="size-5 text-white" />}
        </button>
      ))}
      <label className={cn("flex min-h-11 items-center gap-2 rounded-lg border-2 px-2 text-sm font-medium", custom ? "border-primary" : "border-border")}>
        <input type="color" value={value} onChange={(e) => onChange(e.target.value.toLowerCase())} className="size-8 cursor-pointer" aria-label="Custom colour" />
        Custom
        <PremiumBadge />
      </label>
    </div>
  );
}
