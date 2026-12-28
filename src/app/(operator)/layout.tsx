"use client";

import useSWR, { SWRConfig } from "swr";
import { Capacitor } from "@capacitor/core";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useSyncExternalStore } from "react";
import Link from "next/link";
import { CloudOff, LogOut, Snowflake } from "lucide-react";
import { ApiError } from "@/lib/api-client";
import { OPERATOR_LANG_STORAGE_KEY, ot, type OperatorLang } from "@/lib/i18n/operator";
import type { HomeData } from "@/lib/operator-home";
import {
  clearSnapshot,
  isOffline,
  parseOutbox,
  parseSnapshot,
  readOutbox,
  readSnapshot,
  saveSnapshot,
  subscribeOperatorStorage,
} from "@/lib/operator-outbox";
import { useLogout } from "@/lib/use-logout";
import { SUPPORT_EMAIL, supportMailto } from "@/lib/support-contact";
import { ToolsProvider } from "@/components/tools-context";
import { ExcavatorLogo } from "@/components/excavator-logo";
import { Button } from "@/components/ui/button";
import { ThemeToggleButton } from "@/components/theme-toggle-button";
import { OfflineProvider } from "./offline-provider";
import { operatorFetcher } from "./operator-fetcher";

type LayoutData = { operatorId: string; operatorName: string; frozen: boolean; tools?: string[] };

const storedLang = () => (localStorage.getItem(OPERATOR_LANG_STORAGE_KEY) as OperatorLang | null) ?? "en";

/**
 * The operator is looking at a screen the admin can change underneath them — a
 * reading corrected or deleted, diesel adjusted, a job stopped — and they have
 * no reason to think to reload. So every fetch in the portal re-checks on a
 * short interval.
 *
 * SWR pauses this while the tab or app is in the background (refreshWhenHidden
 * is off by default), so a phone in a pocket costs nothing, and revalidates the
 * moment it comes back to the foreground.
 */
const LIVE_REFRESH = { refreshInterval: 10_000, revalidateOnFocus: true } as const;

export default function OperatorLayout({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  // The layout's own fetch sits outside the provider below, so it takes the
  // same options directly — a frozen account must reach the operator too.
  const { data: live, error, mutate } = useSWR<LayoutData>("/api/operator/layout", operatorFetcher, LIVE_REFRESH);
  // Without a network the last screen seen is shown, and new work is kept on the phone (offline-provider.tsx).
  const offline = !!error && isOffline(error);
  const rawSnapshot = useSyncExternalStore(subscribeOperatorStorage, readSnapshot, () => "");
  const snapshot = useMemo(() => parseSnapshot<LayoutData, HomeData>(rawSnapshot), [rawSnapshot]);
  const data = live ?? (offline ? snapshot?.layout : undefined);
  const { logout, pending } = useLogout("/operator-login");

  useEffect(() => {
    if (error instanceof ApiError && error.status === 401) {
      clearSnapshot();
      router.replace("/operator-login");
    }
  }, [error, router]);

  useEffect(() => {
    if (live) saveSnapshot(live.operatorId, { layout: live });
  }, [live]);

  // Lets this page open in a browser without a network. The Android app has its pages built in.
  useEffect(() => {
    if (process.env.NODE_ENV !== "production" || Capacitor.isNativePlatform() || !("serviceWorker" in navigator)) return;
    navigator.serviceWorker.register("/operator-sw.js", { scope: "/operator" }).catch(() => {});
  }, []);

  async function handleLogout() {
    const lang = snapshot?.home?.operatorLang ?? storedLang();
    // Always asked: the button sits beside the theme button, and one stray tap must not log them out.
    const unsent = !!data && parseOutbox(readOutbox(data.operatorId)).length > 0;
    if (!window.confirm(ot(lang, unsent ? "offline.logoutConfirm" : "logout.confirm"))) return;
    try {
      await logout();
    } catch (err) {
      if (!isOffline(err)) throw err;
      window.alert(ot(lang, "offline.logoutFailed"));
    }
  }

  if (!data && offline) {
    return (
      <main className="flex min-h-screen flex-col items-center justify-center gap-4 p-6 text-center">
        <CloudOff className="size-10 text-muted-foreground" />
        <h1 className="max-w-sm text-lg font-bold">{ot(storedLang(), "offline.needNetwork")}</h1>
        <Button className="h-11" onClick={() => void mutate()}>
          {ot(storedLang(), "offline.retry")}
        </Button>
      </main>
    );
  }

  if (!data) {
    return (
      <div role="status" className="flex min-h-screen flex-col items-center justify-center gap-4">
        <div className="flex size-16 items-center justify-center rounded-2xl bg-primary/10 text-primary-text">
          <ExcavatorLogo animated className="size-9" />
        </div>
        <span className="sr-only">Loading…</span>
      </div>
    );
  }

  if (data.frozen) {
    return (
      <main className="flex min-h-screen flex-col items-center justify-center gap-4 p-6 text-center">
        <div className="flex size-16 items-center justify-center rounded-2xl bg-primary/10 text-primary-text">
          <Snowflake className="size-9" />
        </div>
        <h1 className="text-xl font-bold">Account Temporarily Frozen</h1>
        <p className="max-w-sm text-sm text-muted-foreground">
          This account has been frozen by our support team. Your data is safe — contact support for recovery.
        </p>
        <a href={supportMailto("My account is frozen")} className="font-semibold text-primary-text underline underline-offset-4">
          {SUPPORT_EMAIL}
        </a>
        <Button onClick={logout} disabled={pending} variant="secondary">
          {pending ? "Logging out..." : "Log Out"}
        </Button>
      </main>
    );
  }

  return (
    <div className="flex min-h-screen flex-col bg-background text-foreground">
      <header className="sticky top-0 z-40 flex h-14 items-center justify-between border-b border-border bg-card px-4 pt-[env(safe-area-inset-top)]">
        <Link href="/operator" className="flex items-center gap-2">
          <div className="flex size-8 items-center justify-center rounded-lg bg-primary text-primary-foreground">
            <ExcavatorLogo className="size-5" />
          </div>
          <span className="font-bold">{data.operatorName}</span>
        </Link>
        <div className="flex items-center gap-1">
          <ThemeToggleButton />
          <Button type="button" size="icon-sm" variant="ghost" aria-label="Log out" onClick={handleLogout} disabled={pending}>
            <LogOut className="size-4" />
          </Button>
        </div>
      </header>
      <main className="flex-1 bg-background pb-8">
        <SWRConfig value={LIVE_REFRESH}>
          <OfflineProvider key={data.operatorId} operatorId={data.operatorId} offline={offline}>
            <ToolsProvider tools={data.tools}>{children}</ToolsProvider>
          </OfflineProvider>
        </SWRConfig>
      </main>
    </div>
  );
}
