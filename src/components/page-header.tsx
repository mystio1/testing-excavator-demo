"use client";

import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { usePageTitle } from "@/components/page-title";

export function PageHeader({
  title,
  action,
  backHref,
}: {
  title: string;
  action?: React.ReactNode;
  /** Renders a circular back button before the title, linking here. */
  backHref?: string;
}) {
  usePageTitle(title);
  return (
    // print-hidden: this is a plain div, not a semantic <header> — the
    // @media print rule that hides `header`/`nav`/`aside` never caught it,
    // so the back button + page title (e.g. a bill's own "NG-0001") were
    // printing right on top of the actual document. Every page uses this
    // component, but window.print()/the native print bridge is only ever
    // triggered from the bill detail page, so hiding it globally on print
    // has no effect anywhere else.
    <div className="print-hidden flex animate-fade-in-up flex-col gap-4 px-4 pt-6 pb-4 sm:flex-row sm:items-center sm:justify-between md:px-8 md:pt-8">
      <div className="flex min-w-0 items-center gap-4">
        {backHref && (
          <Link
            href={backHref}
            aria-label="Back"
            className="flex size-10 shrink-0 items-center justify-center rounded-full bg-secondary text-secondary-foreground transition-colors hover:bg-secondary/80"
          >
            <ArrowLeft className="size-5" aria-hidden="true" />
          </Link>
        )}
        {/* Stacked below sm: so the title always gets the full row width —
            on a phone, action buttons wide enough to matter (e.g. two
            labeled buttons) used to share this row with the title and
            could squeeze it down to a couple of characters + ellipsis. */}
        <h1 className="min-w-0 flex-1 text-2xl leading-10 font-extrabold tracking-tight sm:truncate sm:text-[26px]">{title}</h1>
      </div>
      {action}
    </div>
  );
}
