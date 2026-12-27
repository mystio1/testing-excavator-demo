import { ApiError, apiFetch, NetworkError, parseApiJson } from "@/lib/api-client";

/**
 * Work an operator entered while there was no network.
 *
 * It is kept on the phone (localStorage, one list per operator) and sent in the order
 * it was entered once the network is back. Every entry carries its own Idempotency-Key,
 * so sending it twice (the answer got lost on the way back) records it once.
 *
 * Nothing is ever dropped silently: an entry leaves the list only when the server has
 * it, or when the operator removes it. One the server refuses stays, with the reason,
 * and holds back the entries after it because their readings follow on from it.
 */
export type OutboxKind = "start" | "end" | "reading" | "diesel";

export type OutboxItem = {
  key: string;
  kind: OutboxKind;
  body: Record<string, unknown>;
  /** ISO time the operator pressed the button. */
  savedAt: string;
  /** Hours of a reading, only to show it in the list. */
  hours?: number;
  /** Why the server refused it. */
  refused?: string;
  /** Set once a "start" is on the server: the job's real id. */
  requestId?: string;
};

export const OPERATOR_PATHS: Record<OutboxKind, string> = {
  start: "/api/operator/work/start",
  end: "/api/operator/work/end",
  reading: "/api/operator/daily-log",
  diesel: "/api/operator/diesel",
};

const SEND_TIMEOUT_MS = 20_000;
const CHANGED = "operator-storage";
const SNAPSHOT_KEY = "operator-offline";
const outboxKey = (operatorId: string) => `operator-outbox:${operatorId}`;

/** The id a job has on the phone until the server gives it a real one. */
export const localRequestId = (startKey: string) => `local:${startKey}`;

function read(key: string): string {
  try {
    return localStorage.getItem(key) ?? "";
  } catch {
    return ""; // storage blocked
  }
}

/** For useSyncExternalStore: any change to the list or snapshot, in this tab or another. */
export function subscribeOperatorStorage(onChange: () => void) {
  window.addEventListener(CHANGED, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(CHANGED, onChange);
    window.removeEventListener("storage", onChange);
  };
}
const changed = () => window.dispatchEvent(new Event(CHANGED));

export const readOutbox = (operatorId: string) => read(outboxKey(operatorId));

export function parseOutbox(raw: string): OutboxItem[] {
  try {
    const items: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(items) ? items : [];
  } catch {
    return [];
  }
}

/** Reads the stored list afresh each time, so an entry added meanwhile is never overwritten.
 * Throws when the phone can't store it. */
function update(operatorId: string, change: (items: OutboxItem[]) => OutboxItem[]) {
  const next = change(parseOutbox(readOutbox(operatorId)));
  if (next.length) localStorage.setItem(outboxKey(operatorId), JSON.stringify(next));
  else localStorage.removeItem(outboxKey(operatorId));
  changed();
}

export const STORAGE_FULL_MESSAGE = "This phone could not save the work. Free up some space and try again.";

export function addToOutbox(operatorId: string, item: OutboxItem) {
  try {
    update(operatorId, (items) => [...items, item]);
  } catch {
    throw new Error(STORAGE_FULL_MESSAGE);
  }
}

/** Removing a job's start also removes the end that belongs to it. */
export function removeFromOutbox(operatorId: string, key: string) {
  update(operatorId, (items) => items.filter((i) => i.key !== key && i.body.requestId !== localRequestId(key)));
}

export function retryRefused(operatorId: string) {
  update(operatorId, (items) => items.map((i) => ({ ...i, refused: undefined })));
}

/** The server could not be reached, or something in between answered for it. */
export const isOffline = (err: unknown) =>
  err instanceof NetworkError || (err instanceof ApiError && (err.status < 400 || err.status >= 500));

/** Not a verdict on the entry itself: keep it and try again later. That includes being signed
 * out (401) and a frozen account (423), which are put right outside the entry. */
export const isRetryLater = (err: unknown) =>
  isOffline(err) || (err instanceof ApiError && [401, 408, 423, 425, 429].includes(err.status));

export const sendToServer = (item: Pick<OutboxItem, "kind" | "body" | "key">) =>
  apiFetch<{ request?: { id: string } }>(OPERATOR_PATHS[item.kind], {
    method: "POST",
    body: JSON.stringify(item.body),
    idempotencyKey: item.key,
    timeoutMs: SEND_TIMEOUT_MS,
  });

/** Sends the waiting entries one after another. Stops at the first that can't go through now or
 * is refused. Returns what the server has accepted. */
export async function sendOutbox(
  operatorId: string,
  send: (item: OutboxItem) => Promise<{ request?: { id: string } }> = sendToServer,
): Promise<OutboxItem[]> {
  const sent: OutboxItem[] = [];
  for (;;) {
    const [item] = parseOutbox(readOutbox(operatorId));
    if (!item || item.refused) return sent;
    let requestId: string | undefined;
    try {
      requestId = (await send(item)).request?.id;
    } catch (err) {
      if (!isRetryLater(err)) {
        const refused = err instanceof Error ? err.message : "Something went wrong";
        update(operatorId, (items) => items.map((i) => (i.key === item.key ? { ...i, refused } : i)));
      }
      return sent;
    }
    // In one write: the entry leaves the list and the end of the same job gets the job's real id.
    // If the app is killed just before it, the entry is sent again and the server answers as before.
    update(operatorId, (items) =>
      items
        .filter((i) => i.key !== item.key)
        .map((i) =>
          item.kind === "start" && i.body.requestId === localRequestId(item.key)
            ? { ...i, body: { ...i.body, requestId } }
            : i,
        ),
    );
    sent.push({ ...item, requestId });
  }
}

/** The last screens seen, so the app can open without a network. Cleared when anyone signs in or out. */
export type OperatorSnapshot<Layout, Home> = { operatorId: string; layout?: Layout; home?: Home };

export const readSnapshot = () => read(SNAPSHOT_KEY);

export function parseSnapshot<L, H>(raw: string): OperatorSnapshot<L, H> | null {
  try {
    return raw ? (parseApiJson(raw) as OperatorSnapshot<L, H>) : null;
  } catch {
    return null;
  }
}

export function saveSnapshot(operatorId: string, part: { layout?: unknown; home?: unknown }) {
  try {
    const old = parseSnapshot(readSnapshot());
    const next = JSON.stringify({ ...(old?.operatorId === operatorId ? old : {}), operatorId, ...part });
    if (next === readSnapshot()) return;
    localStorage.setItem(SNAPSHOT_KEY, next);
    changed();
  } catch {
    // Storage full or blocked: the app still works online.
  }
}

export function clearSnapshot() {
  try {
    localStorage.removeItem(SNAPSHOT_KEY);
    changed();
  } catch {
    // Storage blocked: nothing was saved either.
  }
}
