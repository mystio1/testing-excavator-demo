"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { ZoomIn, ZoomOut } from "lucide-react";
import { cn } from "@/lib/utils";

/** Shows a fixed-size document (themed-doc.tsx) scaled down to the room there is. On a phone one tap
 * shows it at full size, to scroll and read. Print and PDF take the document itself, never this scale. */
export function DocFrame({ children, thumbnail, className }: { children: ReactNode; thumbnail?: boolean; className?: string }) {
  const outer = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<{ scale: number; width: number; height: number } | null>(null);
  const [full, setFull] = useState(false);

  useEffect(() => {
    const measure = () => {
      if (!outer.current || !inner.current) return;
      const { offsetWidth: width, offsetHeight: height } = inner.current;
      if (width) setSize({ scale: Math.min(1, outer.current.clientWidth / width), width, height });
    };
    const observer = new ResizeObserver(measure);
    observer.observe(outer.current!);
    observer.observe(inner.current!);
    return () => observer.disconnect();
  }, []);

  const scale = full ? 1 : (size?.scale ?? 0.4);
  return (
    <div className={cn("bill-print-area relative bg-white", className)}>
      {!thumbnail && size && size.scale < 0.8 && (
        <button
          type="button"
          data-screen-only
          onClick={() => setFull(!full)}
          className="print-hidden sticky left-0 flex min-h-11 w-full items-center justify-center gap-2 border-b bg-secondary text-sm font-semibold text-secondary-foreground"
        >
          {full ? <ZoomOut aria-hidden className="size-4" /> : <ZoomIn aria-hidden className="size-4" />}
          {full ? "Fit to screen" : "Zoom in to read"}
        </button>
      )}
      <div
        ref={outer}
        className={thumbnail ? "overflow-hidden" : "overflow-x-auto"}
        {...(thumbnail ? {} : { tabIndex: 0, role: "region", "aria-label": "Document" })}
      >
        <div className="mx-auto" style={size ? { width: size.width * scale, height: size.height * scale } : undefined}>
          <div ref={inner} className="w-max origin-top-left" style={{ transform: `scale(${scale})` }}>
            {children}
          </div>
        </div>
      </div>
    </div>
  );
}
