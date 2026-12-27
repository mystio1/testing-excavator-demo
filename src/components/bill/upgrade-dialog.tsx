"use client";

import { SUPPORT_EMAIL, supportMailto } from "@/lib/support-contact";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";

/** Placeholder: there is no payment yet. Premium is turned on by TrackMarg support. */
export function UpgradeDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Please upgrade your plan</DialogTitle>
        </DialogHeader>
        <p>This is a Premium feature. Premium adds:</p>
        <ul className="list-disc space-y-1 pl-5">
          <li>10 more bill themes</li>
          <li>Any colour you like</li>
          <li>A customized (centred) logo and a watermark</li>
          <li>Bills without the TrackMarg line</li>
        </ul>
        <p className="text-muted-foreground">
          Online payment is not available yet. To turn Premium on, write to{" "}
          <a href={supportMailto("Upgrade to Premium")} className="font-semibold text-primary-text underline underline-offset-4">
            {SUPPORT_EMAIL}
          </a>{" "}
          (24/7). GST details, customer
          signatures and PDF download are always free.
        </p>
        <Button type="button" size="lg" className="h-12 text-base" onClick={() => onOpenChange(false)}>
          OK
        </Button>
      </DialogContent>
    </Dialog>
  );
}
