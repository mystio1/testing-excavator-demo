"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { apiFetch, ApiError } from "@/lib/api-client";
import { isOffline, parseSnapshot, readSnapshot } from "@/lib/operator-outbox";
import { ExcavatorLogo } from "@/components/excavator-logo";

export default function Home() {
  const router = useRouter();

  useEffect(() => {
    // Same session check (auth)/layout.tsx uses — role-gated (OWNER only). The app opens
    // here, so a signed-in operator (401 from the owner check) goes on to their own page
    // instead of being shown a login screen while still logged in.
    apiFetch("/api/layout")
      .then(() => router.replace("/dashboard"))
      .catch(async (err) => {
        if (!(err instanceof ApiError && err.status === 401)) throw err;
        await apiFetch("/api/operator/layout");
        router.replace("/operator");
      })
      .catch((err) => {
        // Only a signed-in operator has a saved screen: they can go on working without a network.
        router.replace(isOffline(err) && parseSnapshot(readSnapshot()) ? "/operator" : "/login");
        if (!(err instanceof ApiError && err.status === 401)) {
          console.error("Session check failed:", err);
        }
      });
  }, [router]);

  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-4">
      <div className="flex size-16 items-center justify-center rounded-2xl bg-primary/10 text-primary-text">
        <ExcavatorLogo animated className="size-9" />
      </div>
    </div>
  );
}
