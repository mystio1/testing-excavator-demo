"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { ZoomIn, ZoomOut } from "lucide-react";
import { cn } from "@/lib/utils";

/** Below this a whole document on one screen would only be a smudge: a longer one scrolls instead. */
const MIN_PAGE_SCALE = 0.4;

/** For the one document a page is about: all of it on the screen at once, like a page in a PDF viewer. */
export type WholePage = { zoomed: boolean; onZoom: (zoomed: boolean) => void };

/** The height left on the screen under `el`, above whatever the app keeps at the bottom (the phone's menu). */
function roomBelow(el: HTMLElement): number {
  const main = el.closest("main");
  const menu = main ? parseFloat(getComputedStyle(main).paddingBottom) || 0 : 0;
  return window.innerHeight - (el.getBoundingClientRect().top + window.scrollY) - Math.max(16, menu);
}

/** Shows a fixed-size document (themed-doc.tsx, the Machine Bill) scaled down to the room there is. On a
 * phone one tap shows it at full size, to scroll and read. Print and PDF take the document itself, never
 * this scale. */
export function DocFrame({
  children,
  thumbnail,
  whole,
  className,
}: {
  children: ReactNode;
  thumbnail?: boolean;
  whole?: WholePage;
  className?: string;
}) {
  const outer = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<{ scale: number; width: number; height: number } | null>(null);
  const [ownFull, setOwnFull] = useState(false);
  const full = whole ? whole.zoomed : ownFull;
  const setFull = whole ? whole.onZoom : setOwnFull;
  const fitHeight = !!whole;

  useEffect(() => {
    const measure = () => {
      if (!outer.current || !inner.current) return;
      const { offsetWidth: width, offsetHeight: height } = inner.current;
      if (!width) return;
      const across = Math.min(1, outer.current.clientWidth / width);
      const down = fitHeight ? Math.max(MIN_PAGE_SCALE, roomBelow(outer.current) / height) : 1;
      setSize({ scale: Math.min(across, down), width, height });
    };
    const observer = new ResizeObserver(measure);
    observer.observe(outer.current!);
    observer.observe(inner.current!);
    window.addEventListener("resize", measure);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [fitHeight]);

  const scale = full ? 1 : (size?.scale ?? 0.4);
  const zoomable = !thumbnail && !!size && (full || size.scale < 0.8);
  return (
    <div className={cn("bill-print-area relative", !whole && "bg-white", className)}>
      {!whole && zoomable && (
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
        // A shortcut for the Zoom button, which is what the keyboard uses. Links in the document still work.
        onClick={whole && zoomable ? (e) => !(e.target as Element).closest("a, button") && !window.getSelection()?.toString() && setFull(!full) : undefined}
      >
        <div
          data-doc-scale
          className={cn(
            "mx-auto print:h-auto! print:w-auto!",
            whole && "overflow-hidden rounded-lg bg-white shadow-lg print:rounded-none print:shadow-none",
            whole && zoomable && (full ? "cursor-zoom-out" : "cursor-zoom-in"),
          )}
          style={size ? { width: size.width * scale, height: size.height * scale } : undefined}>
          <div ref={inner} data-doc-scale className="w-max origin-top-left print:w-auto print:transform-none!" style={{ transform: `scale(${scale})` }}>
            {children}
          </div>
        </div>
      </div>
    </div>
  );
}
