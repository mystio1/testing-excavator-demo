"use client";

import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

/** A start reading that follows the last ending reading. Locked, it can't be typed over. */
export function StartReadingInput({
  locked,
  className,
  ...props
}: Omit<React.ComponentProps<"input">, "type" | "readOnly"> & { locked: boolean }) {
  return (
    <Input
      type="number"
      step="0.01"
      min="0"
      inputMode="decimal"
      readOnly={locked}
      className={cn("h-12 text-base", locked && "bg-muted text-muted-foreground dark:bg-muted", className)}
      {...props}
    />
  );
}

/** For the owner only: the meter really shows something else (missed work, a changed meter). */
export function MeterCorrectionCheckbox({ checked, onChange }: { checked: boolean; onChange: (checked: boolean) => void }) {
  return (
    <label className="flex min-h-11 cursor-pointer items-center gap-3 text-sm font-medium">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="size-5 shrink-0 cursor-pointer" />
      The meter shows a different start reading
    </label>
  );
}
