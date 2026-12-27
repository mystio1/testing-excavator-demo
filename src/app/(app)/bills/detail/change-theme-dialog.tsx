"use client";

import { useState } from "react";
import { Palette } from "lucide-react";
import useSWR, { mutate } from "swr";
import { apiFetch, swrFetcher } from "@/lib/api-client";
import { billDoc } from "@/lib/bill-doc";
import { DEFAULT_BRANDING, ORIGINAL_LOOK, premiumFeatures, type BillBranding, type Plan } from "@/lib/bill-themes";
import { useApiForm } from "@/lib/use-api-form";
import { BillPreview, type BillPreviewData } from "@/components/bill/bill-preview";
import { FormAlert } from "@/components/bill/editor/form-parts";
import { ColorPicker, ThemeGallery } from "@/components/bill/theme-picker";
import { UpgradeDialog } from "@/components/bill/upgrade-dialog";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";

/** Changes only how a bill looks: never its number, customer, items, tax or total. */
export function ChangeThemeButton({ billId, version, bill, className }: { billId: string; version: number; bill: BillPreviewData; className: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button type="button" variant="outline" className={className} aria-label="Change theme" onClick={() => setOpen(true)}>
        <Palette aria-hidden />
        Theme
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[92vh] sm:max-w-3xl">
          {open && <Chooser billId={billId} version={version} bill={bill} onDone={() => setOpen(false)} />}
        </DialogContent>
      </Dialog>
    </>
  );
}

function Chooser({ billId, version, bill, onDone }: { billId: string; version: number; bill: BillPreviewData; onDone: () => void }) {
  const { data } = useSWR<{ plan: Plan; branding: BillBranding | null }>("/api/settings/bill-branding", swrFetcher);
  const [look, setLook] = useState<BillBranding>(bill.branding ?? { ...DEFAULT_BRANDING, themeId: ORIGINAL_LOOK });
  const [upgrade, setUpgrade] = useState(false);
  const { error, pending, run } = useApiForm(async (allFuture: boolean) => {
    await apiFetch(`/api/bills/${billId}/branding`, {
      method: "PATCH",
      body: JSON.stringify({ branding: look, allFuture, expectedVersion: version }),
    });
    await mutate((k) => typeof k === "string" && (k.startsWith("/api/bills") || k === "/api/settings/bill-branding"));
  });
  const locked = data?.plan === "premium" ? [] : premiumFeatures(look);
  const save = async (allFuture: boolean) => {
    if (await run(allFuture)) onDone();
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>Change theme</DialogTitle>
      </DialogHeader>
      <p className="text-muted-foreground">Only the look changes. The bill number, items, tax and total stay the same.</p>
      <div className="max-h-[40vh] overflow-y-auto rounded-lg border">
        <BillPreview bill={{ ...bill, branding: look }} preview={locked.length > 0} />
      </div>
      <ColorPicker value={look.color} onChange={(color) => setLook({ ...look, color })} />
      <ThemeGallery doc={billDoc(bill)} value={look} onChange={(themeId) => setLook({ ...look, themeId })} />
      <div className="sticky -bottom-4 -mx-4 -mb-4 flex flex-col gap-2 border-t bg-popover p-4">
        {error && <FormAlert>{error}</FormAlert>}
        {locked.length > 0 ? (
          <>
            <p className="text-sm">Please upgrade your plan to use {locked.join(", ")}.</p>
            <Button type="button" size="lg" className="h-12 text-base" disabled={!data} onClick={() => setUpgrade(true)}>
              Upgrade to use it
            </Button>
          </>
        ) : (
          <div className="grid grid-cols-2 gap-2">
            <Button type="button" variant="outline" size="lg" className="h-12" disabled={pending || !data} onClick={() => void save(false)}>
              This bill only
            </Button>
            <Button type="button" size="lg" className="h-12" disabled={pending || !data} onClick={() => void save(true)}>
              All future bills
            </Button>
          </div>
        )}
      </div>
      <UpgradeDialog open={upgrade} onOpenChange={setUpgrade} />
    </>
  );
}
