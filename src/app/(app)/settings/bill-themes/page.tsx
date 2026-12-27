"use client";

import { useEffect, useMemo, useState } from "react";
import useSWR, { mutate } from "swr";
import { apiFetch, swrFetcher } from "@/lib/api-client";
import { DOC_TYPES, sampleBill, sampleDoc } from "@/lib/bill-sample";
import type { DocType } from "@/lib/bill-doc";
import { DEFAULT_BRANDING, ORIGINAL_LOOK, premiumFeatures, type BillBranding, type Plan } from "@/lib/bill-themes";
import type { BillLetterhead } from "@/lib/services/bills";
import { useApiForm } from "@/lib/use-api-form";
import { cn } from "@/lib/utils";
import { BillPreview } from "@/components/bill/bill-preview";
import { DocFrame } from "@/components/bill/doc-frame";
import { FormAlert } from "@/components/bill/editor/form-parts";
import { SignaturePad } from "@/components/bill/signature-pad";
import { ColorPicker, PremiumBadge, ThemeGallery } from "@/components/bill/theme-picker";
import { ThemedDoc } from "@/components/bill/themed-doc";
import { UpgradeDialog } from "@/components/bill/upgrade-dialog";
import { ImageUploadField } from "@/components/image-upload-field";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import Loading from "../../loading";

const KEY = "/api/settings/bill-branding";
type Data = { plan: Plan; branding: BillBranding | null; letterhead: BillLetterhead };

const MAX_PICK_BYTES = 2 * 1024 * 1024;
const LEAVE = "You have changes that are not saved. Leave without saving?";

const SWITCHES: { key: keyof BillBranding["show"]; label: string; premium?: boolean }[] = [
  { key: "gstin", label: "GSTIN" },
  { key: "phone", label: "Phone numbers" },
  { key: "words", label: "Amount in words" },
  { key: "bank", label: "UPI and bank details" },
  { key: "terms", label: "Terms" },
  { key: "customerSignature", label: "Customer signature" },
  { key: "watermark", label: "Business name as watermark", premium: true },
  { key: "hideTrackmargLine", label: "Hide the TrackMarg line", premium: true },
];

export default function BillThemesPage() {
  const { data, error, mutate: reload } = useSWR<Data>(KEY, swrFetcher);
  if (error && !data) {
    return (
      <div>
        <PageHeader title="Bill Themes" backHref="/settings" />
        <div className="flex flex-col items-start gap-3 px-4 md:px-8">
          <FormAlert>Could not load your bill settings.</FormAlert>
          <Button type="button" className="h-11 px-4" onClick={() => void reload()}>
            Try again
          </Button>
        </div>
      </div>
    );
  }
  if (!data) return <Loading />;
  return <Editor data={data} />;
}

const saved = (d: Data) => ({
  branding: d.branding ?? { ...DEFAULT_BRANDING, themeId: ORIGINAL_LOOK as BillBranding["themeId"] },
  logo: d.letterhead.logoLeftUrl ?? "",
  logoRight: d.letterhead.logoRightUrl ?? "",
  signature: d.letterhead.signatureUrl ?? "",
});

function Editor({ data }: { data: Data }) {
  // What is saved, as of opening the page or the last save. A background refresh never undoes typing.
  const [base, setBase] = useState(() => saved(data));
  const [draft, setDraft] = useState(base);
  // Bumped to restart the picture fields when the draft is replaced as a whole.
  const [round, setRound] = useState(0);
  const [type, setType] = useState<DocType>("excavator");
  const [upgrade, setUpgrade] = useState(false);
  const [done, setDone] = useState(false);

  const { branding } = draft;
  const dirty = JSON.stringify(draft) !== JSON.stringify(base);
  const locked = data.plan === "premium" ? [] : premiumFeatures(branding);
  const set = (change: Partial<BillBranding>) => {
    setDone(false);
    setDraft((d) => ({ ...d, branding: { ...d.branding, ...change } }));
  };
  const setImage = (change: { logo?: string; logoRight?: string; signature?: string }) => {
    setDone(false);
    setDraft((d) => ({ ...d, ...change }));
  };
  const replace = (next: typeof draft) => {
    setDone(false);
    setDraft(next);
    setRound((n) => n + 1);
  };

  const { error, pending, run } = useApiForm(async (next: typeof draft) => {
    await apiFetch(KEY, {
      method: "PATCH",
      body: JSON.stringify({
        branding: next.branding,
        // The right logo goes along with any logo change: it tells the server each side is meant exactly.
        ...(next.logo === base.logo ? {} : { logoUrl: next.logo }),
        ...(next.logo === base.logo && next.logoRight === base.logoRight ? {} : { logoRightUrl: next.logoRight }),
        ...(next.signature === base.signature ? {} : { signatureUrl: next.signature }),
      }),
    });
    setBase(next);
    await mutate((k) => typeof k === "string" && (k.startsWith("/api/settings") || k.startsWith("/api/bills/preview-context")));
  });

  // Leaving with unsaved changes: closing the tab, or tapping any link in the app.
  useEffect(() => {
    if (!dirty) return;
    const onUnload = (e: BeforeUnloadEvent) => e.preventDefault();
    const onClick = (e: MouseEvent) => {
      const link = e.target instanceof Element ? e.target.closest("a[href]") : null;
      if (!link || window.confirm(LEAVE)) return;
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener("beforeunload", onUnload);
    document.addEventListener("click", onClick, true);
    return () => {
      window.removeEventListener("beforeunload", onUnload);
      document.removeEventListener("click", onClick, true);
    };
  }, [dirty]);

  const letterhead = useMemo<BillLetterhead>(
    () => ({ ...data.letterhead, logoLeftUrl: draft.logo || null, logoRightUrl: draft.logoRight || null, signatureUrl: draft.signature || null }),
    [data.letterhead, draft.logo, draft.logoRight, draft.signature],
  );
  const doc = useMemo(() => sampleDoc(type, letterhead), [type, letterhead]);
  const original = branding.themeId === ORIGINAL_LOOK;
  const premiumMark = locked.length > 0;
  const customLogo = branding.logoPosition === "center";
  // Machine Bill has always printed a logo on each side that has one.
  const twoLogos = branding.logoPosition === "both" || original;

  return (
    <div>
      <PageHeader title="Bill Themes" backHref="/settings" />
      <div className="grid grid-cols-1 items-start gap-4 px-4 pb-6 md:px-8 xl:grid-cols-2">
        <Card className="min-w-0 xl:sticky xl:top-4">
          <CardContent className="flex flex-col gap-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-base font-semibold">Preview</h2>
              <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-semibold">Sample data</span>
            </div>
            <div role="group" aria-label="Document" className="flex flex-wrap gap-1">
              {DOC_TYPES.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  aria-pressed={type === t.id}
                  onClick={() => setType(t.id)}
                  className={cn("min-h-11 rounded-md px-3 text-sm font-semibold", type === t.id ? "bg-primary text-primary-foreground" : "bg-muted text-foreground/80")}
                >
                  {t.label}
                </button>
              ))}
            </div>
            <div className="max-h-[70vh] overflow-y-auto rounded-lg border">
              {original && (type === "excavator" || type === "transport") ? (
                <BillPreview bill={{ ...sampleBill(type, letterhead), branding }} />
              ) : (
                <DocFrame>
                  <ThemedDoc doc={doc} branding={branding} preview={premiumMark} />
                </DocFrame>
              )}
            </div>
            {original && (
              <p className="text-xs text-muted-foreground">
                Machine Bill is for bills only. Quotations, work slips and receipts use Classic. Its own colour and tagline
                are under Bill Letterhead in Settings.
              </p>
            )}
          </CardContent>
        </Card>

        <div className="flex min-w-0 flex-col gap-4">
          <Section title="Theme">
            <ThemeGallery doc={doc} value={branding} onChange={(themeId) => set({ themeId })} />
          </Section>

          <Section title="Colour">
            <ColorPicker value={branding.color} onChange={(color) => set({ color })} />
          </Section>

          <Section title="Logo">
            <Choice
              label="Logo style"
              value={customLogo ? "custom" : "existing"}
              options={[
                { value: "existing", label: "Existing" },
                { value: "custom", label: "Customized", premium: true },
              ]}
              onChange={(style) => {
                if ((style === "custom") !== customLogo) set({ logoPosition: style === "custom" ? "center" : draft.logo && draft.logoRight ? "both" : "left" });
              }}
            />
            {customLogo ? (
              <div className="flex flex-col items-start gap-2 text-sm">
                <p>Your logo is printed in the centre, above your business name.</p>
                {data.plan !== "premium" && (
                  <>
                    <p className="font-semibold">A customized logo needs Premium. You can see it in the preview, but not save it.</p>
                    <Button type="button" variant="outline" className="h-11 px-4" onClick={() => setUpgrade(true)}>
                      How to get Premium
                    </Button>
                  </>
                )}
              </div>
            ) : (
              <Choice
                label="Logo position"
                value={branding.logoPosition}
                options={[
                  { value: "left", label: "Left only" },
                  { value: "right", label: "Right only" },
                  { value: "both", label: "Both sides" },
                ]}
                onChange={(logoPosition) => set({ logoPosition })}
              />
            )}
            {original && <p className="text-xs text-muted-foreground">Machine Bill prints a logo on each side where you add one. Position is for the other documents.</p>}
            {twoLogos ? (
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <ImageUploadField key={`left-${round}`} name="logo" label="Left logo" defaultValue={draft.logo} maxBytes={MAX_PICK_BYTES} onChange={(logo) => setImage({ logo })} />
                <ImageUploadField key={`right-${round}`} name="logoRight" label="Right logo" defaultValue={draft.logoRight} maxBytes={MAX_PICK_BYTES} onChange={(logoRight) => setImage({ logoRight })} />
              </div>
            ) : (
              <ImageUploadField
                key={`logo-${round}`}
                name="logo"
                label="Picture"
                defaultValue={draft.logo || draft.logoRight}
                maxBytes={MAX_PICK_BYTES}
                // One logo is shown, so removing it must not bring up the other side's.
                onChange={(logo) => setImage(logo ? { logo } : { logo, logoRight: "" })}
              />
            )}
          </Section>

          <Section title="Your signature">
            <Choice
              label="Signature"
              value={branding.signatureType}
              options={[
                { value: "upload", label: "Upload" },
                { value: "draw", label: "Draw" },
              ]}
              onChange={(signatureType) => set({ signatureType })}
            />
            {branding.signatureType === "draw" ? (
              <>
                {draft.signature && (
                  <div className="flex items-center gap-3">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={draft.signature} alt="Your signature" className="h-14 w-36 rounded-lg border bg-white object-contain" />
                    <Button
                      type="button"
                      variant="outline"
                      className="h-11 px-3"
                      onClick={() => {
                        setImage({ signature: "" });
                        setRound((n) => n + 1);
                      }}
                    >
                      Remove
                    </Button>
                  </div>
                )}
                <SignaturePad key={`pad-${round}`} onChange={(signature) => setImage({ signature })} />
              </>
            ) : (
              <ImageUploadField
                key={`sign-${round}`}
                name="signature"
                label="Signature picture"
                shape="wide"
                defaultValue={draft.signature}
                maxBytes={MAX_PICK_BYTES}
                onChange={(signature) => setImage({ signature })}
              />
            )}
          </Section>

          <Section title="Text and details">
            <Choice
              label="Text size"
              value={String(branding.textScale)}
              options={[
                { value: "0.9", label: "Small" },
                { value: "1", label: "Normal" },
                { value: "1.15", label: "Large" },
              ]}
              onChange={(v) => set({ textScale: Number(v) })}
            />
            <div className="flex flex-col">
              {SWITCHES.map((s) => (
                <label key={s.key} className="flex min-h-11 cursor-pointer items-center gap-3 border-b py-1 text-sm last:border-0">
                  <input
                    type="checkbox"
                    className="size-5 shrink-0 accent-primary"
                    checked={branding.show[s.key]}
                    onChange={(e) => set({ show: { ...branding.show, [s.key]: e.target.checked } })}
                  />
                  <span className="min-w-0 flex-1">{s.label}</span>
                  {s.premium && <PremiumBadge />}
                </label>
              ))}
            </div>
          </Section>

          <div className="sticky bottom-20 z-10 flex flex-col gap-2 rounded-xl border bg-card p-3 shadow-lg md:bottom-4">
            {error && <FormAlert>{error}</FormAlert>}
            <p role="status" className="text-sm text-muted-foreground">
              {premiumMark
                ? `Please upgrade your plan to use ${locked.join(", ")}.`
                : dirty
                  ? "You have unsaved changes."
                  : done
                    ? "Saved. New bills will use this look."
                    : "New bills use this look. Bills already made keep theirs."}
            </p>
            <div className="flex flex-wrap gap-2">
              {premiumMark ? (
                <Button type="button" className="h-11 flex-1 px-4" onClick={() => setUpgrade(true)}>
                  Upgrade to save
                </Button>
              ) : (
                <Button type="button" className="h-11 flex-1 px-4" disabled={!dirty || pending} onClick={async () => setDone(await run(draft))}>
                  {pending ? "Saving..." : "Save"}
                </Button>
              )}
              <Button type="button" variant="outline" className="h-11 px-4" disabled={!dirty || pending} onClick={() => replace(base)}>
                Undo changes
              </Button>
              <Button type="button" variant="ghost" className="h-11 px-4" disabled={pending} onClick={() => replace({ ...draft, branding: DEFAULT_BRANDING })}>
                Reset
              </Button>
            </div>
          </div>
        </div>
      </div>
      <UpgradeDialog open={upgrade} onOpenChange={setUpgrade} />
    </div>
  );
}

const Section = ({ title, children }: { title: string; children: React.ReactNode }) => (
  <Card className="min-w-0">
    <CardContent className="flex flex-col gap-3">
      <h2 className="text-base font-semibold">{title}</h2>
      {children}
    </CardContent>
  </Card>
);

function Choice<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: { value: T; label: string; premium?: boolean }[];
  onChange: (value: T) => void;
}) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-2">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          aria-pressed={value === o.value}
          onClick={() => onChange(o.value)}
          className={cn("flex min-h-11 items-center gap-2 rounded-lg border-2 px-3 text-sm font-semibold", value === o.value ? "border-primary" : "border-border")}
        >
          {o.label}
          {o.premium && <PremiumBadge />}
        </button>
      ))}
    </div>
  );
}
