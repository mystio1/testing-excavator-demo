"use client";

import { Capacitor } from "@capacitor/core";
import { Printer } from "lucide-react";
import { Print } from "@/lib/native/print";
import { Button } from "@/components/ui/button";
import { printThemedDoc, themedDocIn } from "@/lib/bill-pages";
import { cn } from "@/lib/utils";
import { BILL_PDF_AREA_ID } from "./share-bill-button";

export function PrintButton({ className }: { /** Set where it is one of a row of equal buttons. */ className?: string }) {
  async function handlePrint() {
    const print = () => (Capacitor.isNativePlatform() ? Print.printCurrentPage() : window.print());
    // Only a document that is the page itself, not a thumbnail in an open dialog.
    const area = document.getElementById(BILL_PDF_AREA_ID);
    const themed = area && themedDocIn(area);
    try {
      await (themed ? printThemedDoc(themed, print) : print());
    } catch {
      window.alert("Could not open the print dialog");
    }
  }

  return (
    <Button size="lg" variant={className ? "outline" : "default"} className={cn("h-11 px-2.5 print-hidden sm:px-3", className)} onClick={handlePrint}>
      <Printer className="size-5" />
      <span className="hidden sm:inline">Print / PDF</span>
      <span className="sm:hidden">Print</span>
    </Button>
  );
}
