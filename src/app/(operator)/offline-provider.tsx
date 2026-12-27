"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useSWRConfig } from "swr";
import { newIdempotencyKey } from "@/lib/api-client";
import {
  addToOutbox,
  isRetryLater,
  parseOutbox,
  readOutbox,
  removeFromOutbox,
  retryRefused,
  sendOutbox,
  sendToServer,
  subscribeOperatorStorage,
  type OutboxItem,
  type OutboxKind,
} from "@/lib/operator-outbox";
import type { HomeData } from "@/lib/operator-home";
import { useApiForm } from "@/lib/use-api-form";
import { operatorFetcher } from "./operator-fetcher";

const RETRY_EVERY_MS = 10_000;
const HOME = "/api/operator/home";

type OperatorOffline = {
  operatorId: string;
  /** The server can't be reached right now. */
  offline: boolean;
  /** Entries still on this phone, oldest first. */
  items: OutboxItem[];
  /** Entries the server has, until the screen has been refreshed from it. */
  settling: OutboxItem[];
  sending: boolean;
  /** What went through after waiting, until the operator dismisses it. */
  sent: "approval" | "sent" | null;
  dismissSent: () => void;
  submit: (kind: OutboxKind, body: Record<string, unknown>, hours?: number) => Promise<void>;
  sync: () => Promise<void>;
  retry: () => void;
  remove: (key: string) => void;
};

const Context = createContext<OperatorOffline | null>(null);

export function useOperatorOffline() {
  const value = useContext(Context);
  if (!value) throw new Error("useOperatorOffline needs OfflineProvider");
  return value;
}

/** useApiForm for the operator's entries: without a network the entry is kept on the phone, which
 * counts as done. Only a refusal by the server is an error. */
export function useOperatorForm(kind: OutboxKind) {
  const { submit } = useOperatorOffline();
  return useApiForm(({ hours, ...body }: Record<string, unknown> & { hours?: number }) => submit(kind, body, hours));
}

export function OfflineProvider({
  operatorId,
  offline,
  children,
}: {
  operatorId: string;
  offline: boolean;
  children: React.ReactNode;
}) {
  const { mutate } = useSWRConfig();
  const raw = useSyncExternalStore(subscribeOperatorStorage, () => readOutbox(operatorId), () => "");
  const items = useMemo(() => parseOutbox(raw), [raw]);
  const [settling, setSettling] = useState<OutboxItem[]>([]);
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState<OperatorOffline["sent"]>(null);
  const busy = useRef(false);

  const sync = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    setSending(navigator.onLine);
    try {
      const done = await sendOutbox(operatorId);
      if (done.length) {
        setSettling((prev) => [...prev, ...done]);
        setSent((prev) => (prev === "approval" || done.some((i) => i.kind !== "start") ? "approval" : "sent"));
      }
      const home = await operatorFetcher<HomeData>(HOME);
      await mutate(HOME, home, { revalidate: false });
      setSettling([]);
      void mutate("/api/operator/layout");
    } catch {
      // Still no network (or signed out, which the layout deals with). Tried again below.
    } finally {
      busy.current = false;
      setSending(false);
    }
  }, [operatorId, mutate]);

  // Send as soon as there is anything to send and a chance that it works.
  const waiting = settling.length > 0 || (items.length > 0 && !items[0].refused);
  const needsSync = waiting || offline;
  useEffect(() => {
    if (!needsSync) return;
    const attempt = () => {
      if (!document.hidden) void sync();
    };
    const first = setTimeout(attempt, 0);
    const timer = setInterval(attempt, RETRY_EVERY_MS);
    window.addEventListener("online", attempt);
    document.addEventListener("visibilitychange", attempt);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
      window.removeEventListener("online", attempt);
      document.removeEventListener("visibilitychange", attempt);
    };
  }, [needsSync, sync]);

  const submit = useCallback(
    async (kind: OutboxKind, body: Record<string, unknown>, hours?: number) => {
      const item: OutboxItem = { key: newIdempotencyKey(), kind, body, hours, savedAt: new Date().toISOString() };
      // Behind entries that are still waiting, or it would arrive before the ones it follows on from.
      const mustWait = !navigator.onLine || parseOutbox(readOutbox(operatorId)).length > 0;
      if (!mustWait) {
        try {
          await sendToServer(item);
          await mutate(HOME);
          return;
        } catch (err) {
          if (!isRetryLater(err)) throw err;
        }
      }
      setSent(null);
      addToOutbox(operatorId, item);
    },
    [operatorId, mutate],
  );

  const value: OperatorOffline = {
    operatorId,
    offline,
    items,
    settling,
    sending,
    sent,
    dismissSent: () => setSent(null),
    submit,
    sync,
    retry: () => {
      retryRefused(operatorId);
      void sync();
    },
    remove: (key) => removeFromOutbox(operatorId, key),
  };
  return <Context.Provider value={value}>{children}</Context.Provider>;
}
