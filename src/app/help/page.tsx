"use client";

import { useRouter } from "next/navigation";
import { ArrowLeft, Headset } from "lucide-react";
import { SupportContact } from "@/components/support-contact";
import { usePageTitle } from "@/components/page-title";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { useHelpMailto } from "@/lib/use-help-mailto";

/** Customer support, open to everyone: signed in or not, owner or operator, frozen account or not.
 * (/support is something else: TrackMarg's own console.) */
export default function HelpPage() {
  const router = useRouter();
  const mailto = useHelpMailto();
  usePageTitle("Help & Support");
  return (
    <main className="mx-auto flex min-h-screen w-full max-w-lg flex-col gap-5 px-4 pt-[max(env(safe-area-inset-top),1.25rem)] pb-8">
      <Button
        type="button"
        variant="ghost"
        className="h-11 self-start px-3"
        onClick={() => (window.history.length > 1 ? router.back() : router.push("/"))}
      >
        <ArrowLeft className="size-5" /> Back
      </Button>
      <div className="flex items-center gap-3">
        <span className="flex size-12 shrink-0 items-center justify-center rounded-2xl bg-primary text-primary-foreground">
          <Headset aria-hidden className="size-6" />
        </span>
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight">Help &amp; Support</h1>
          <p className="text-muted-foreground">We are here 24/7. Write to us any time.</p>
        </div>
      </div>
      <Card>
        <CardContent className="flex flex-col gap-5">
          <SupportContact />
          <Button size="lg" className="h-12 text-base" nativeButton={false} render={<a href={mailto} />}>
            Email support
          </Button>
        </CardContent>
      </Card>
      <p className="text-sm text-muted-foreground">
        The email opens with your business code, name and phone number. Fill in anything left blank and write your reason to contact. Never send your password or PIN.
      </p>
    </main>
  );
}
