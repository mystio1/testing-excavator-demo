import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError, apiFetch, NetworkError } from "@/lib/api-client";
import { withOutbox, type HomeData } from "@/lib/operator-home";
import {
  addToOutbox,
  clearSnapshot,
  localRequestId,
  parseOutbox,
  parseSnapshot,
  readOutbox,
  readSnapshot,
  removeFromOutbox,
  retryRefused,
  saveSnapshot,
  sendOutbox,
  STORAGE_FULL_MESSAGE,
  type OutboxItem,
} from "@/lib/operator-outbox";

const store = new Map<string, string>();
let full = false;
vi.stubGlobal("localStorage", {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => {
    if (full) throw new Error("QuotaExceededError");
    store.set(k, v);
  },
  removeItem: (k: string) => void store.delete(k),
});
vi.stubGlobal("window", new EventTarget());

const OP = "op-1";
const list = () => parseOutbox(readOutbox(OP));
const item = (key: string, kind: OutboxItem["kind"], body: Record<string, unknown> = {}): OutboxItem => ({
  key, kind, body, savedAt: "2026-10-05T10:00:00.000Z",
});
const start = item("s1", "start", { startHourMeter: "100", startDate: "2026-10-05", attachment: "Bucket" });
const end = item("e1", "end", { requestId: localRequestId("s1"), endHourMeter: "108", endDate: "2026-10-05" });

beforeEach(() => {
  store.clear();
  full = false;
});

describe("operator outbox", () => {
  it("sends in order, and the end of a job started offline gets the job's real id", async () => {
    for (const i of [start, end, item("d1", "diesel", { dieselLiters: "40" })]) addToOutbox(OP, i);
    const seen: OutboxItem[] = [];
    const sent = await sendOutbox(OP, async (i) => {
      seen.push(i);
      return i.kind === "start" ? { request: { id: "real-1" } } : {};
    });
    expect(seen.map((i) => i.key)).toEqual(["s1", "e1", "d1"]);
    expect(seen[1].body.requestId).toBe("real-1");
    expect(sent[0].requestId).toBe("real-1");
    expect(list()).toEqual([]);
  });

  it("keeps everything, unchanged and in order, when the network fails; the retry uses the same key", async () => {
    addToOutbox(OP, start);
    addToOutbox(OP, end);
    const keys: string[] = [];
    for (const err of [
      new NetworkError("x"), new ApiError("down", 503), new ApiError("login page of a wifi", 200),
      new ApiError("signed out", 401), new ApiError("frozen", 423), new ApiError("slow down", 429),
    ]) {
      expect(await sendOutbox(OP, async (i) => { keys.push(i.key); throw err; })).toEqual([]);
      expect(list()).toEqual([start, end]);
    }
    expect(new Set(keys)).toEqual(new Set(["s1"]));
    // The first gets through, the second does not: only the second is left.
    await sendOutbox(OP, async (i) => {
      if (i.kind === "end") throw new NetworkError("x");
      return { request: { id: "real-1" } };
    });
    expect(list()).toEqual([{ ...end, body: { ...end.body, requestId: "real-1" } }]);
  });

  it("a refused entry stays with its reason and holds back the rest until retried or removed", async () => {
    addToOutbox(OP, start);
    addToOutbox(OP, end);
    const send = vi.fn(async () => { throw new ApiError("Not assigned", 403); });
    await sendOutbox(OP, send);
    await sendOutbox(OP, send);
    expect(send).toHaveBeenCalledTimes(1);
    expect(list()[0].refused).toBe("Not assigned");
    retryRefused(OP);
    await sendOutbox(OP, send);
    expect(send).toHaveBeenCalledTimes(2);
    removeFromOutbox(OP, "s1"); // its end goes with it
    expect(list()).toEqual([]);
  });

  it("work added while another entry is being sent is not lost", async () => {
    addToOutbox(OP, start);
    await sendOutbox(OP, async (i) => {
      if (i.key === "s1") addToOutbox(OP, end);
      if (i.key === "e1") throw new NetworkError("x");
      return { request: { id: "real-1" } };
    });
    expect(list().map((i) => i.key)).toEqual(["e1"]);
    expect(list()[0].body.requestId).toBe("real-1");
  });

  it("each operator has their own list, and a full phone says so instead of pretending", () => {
    addToOutbox(OP, start);
    expect(parseOutbox(readOutbox("op-2"))).toEqual([]);
    full = true;
    expect(() => addToOutbox(OP, end)).toThrow(STORAGE_FULL_MESSAGE);
    expect(list()).toEqual([start]);
    store.set("operator-outbox:op-3", "{broken");
    expect(parseOutbox(readOutbox("op-3"))).toEqual([]);
  });

  it("the saved screen belongs to one operator, brings dates back as dates, and is cleared", () => {
    saveSnapshot(OP, { layout: { operatorName: "A" } });
    saveSnapshot(OP, { home: { at: new Date("2026-10-05T00:00:00.000Z") } });
    expect(parseSnapshot(readSnapshot())).toMatchObject({ operatorId: OP, layout: { operatorName: "A" }, home: { at: new Date("2026-10-05") } });
    saveSnapshot("op-2", { layout: { operatorName: "B" } });
    expect(parseSnapshot(readSnapshot())).toEqual({ operatorId: "op-2", layout: { operatorName: "B" } });
    addToOutbox(OP, start);
    clearSnapshot();
    expect(parseSnapshot(readSnapshot())).toBeNull();
    expect(list()).toEqual([start]); // unsent work survives a sign-out
  });
});

describe("operator screen with work still on the phone", () => {
  const home: HomeData = {
    operatorLang: "en",
    excavator: { id: "m1", name: "JCB", machineNumber: null, currentHourMeter: 100, currentSite: { name: "Wagholi" } },
    activeSession: null, openRequests: [], recentRequests: [], latestEndMeter: 100,
  };

  it("a job started offline can be ended offline, and the next one starts at its ending reading", () => {
    const started = withOutbox(home, [start]);
    expect(started.openRequests[0]).toMatchObject({ id: "local:s1", status: "ACTIVE", startHourMeter: 100, siteName: "Wagholi", waiting: true });
    const ended = withOutbox(home, [start, end]);
    expect(ended.openRequests[0]).toMatchObject({ status: "PENDING", endHourMeter: 108, waiting: true });
    expect(ended.latestEndMeter).toBe(108);
    const second = withOutbox(home, [start, end, item("s2", "start", { startHourMeter: "108", startDate: "2026-10-06" })]);
    expect(second.openRequests.map((r) => [r.status, r.startHourMeter])).toEqual([["ACTIVE", 108], ["PENDING", 100]]);
    expect(home.openRequests).toEqual([]);
  });

  it("does not show an entry twice once the server has it", () => {
    const real = { ...withOutbox(home, [start]).openRequests[0], id: "real-1", waiting: undefined };
    const fresh = { ...home, openRequests: [real] };
    expect(withOutbox(fresh, [{ ...start, requestId: "real-1" }]).openRequests).toHaveLength(1);
    const pending = { ...home, openRequests: [{ ...real, status: "PENDING", endHourMeter: 108 }] };
    const sentEnd = { ...end, body: { ...end.body, requestId: "real-1" } };
    expect(withOutbox(pending, [sentEnd])).toEqual(pending);
  });

  it("shows readings and diesel with the running job, one per day", () => {
    const session = { id: "w1", startHourMeter: 100, customer: { name: "C" }, site: { name: "S" }, dailyLogs: [] };
    const running = { ...home, activeSession: session };
    const reading = { ...item("r1", "reading", { workSessionId: "w1", date: "2026-10-05", startHourMeter: "100", endHourMeter: "107" }), hours: 7 };
    const diesel = item("d1", "diesel", { dieselLiters: "40", date: "2026-10-06" });
    const shown = withOutbox(running, [reading, diesel, { ...reading, key: "r2" }]).activeSession!.dailyLogs;
    expect(shown.map((l) => [l.kind, l.hoursWorked, l.waiting])).toEqual([["DIESEL_ONLY", 0, true], ["WORK", 7, true]]);
    expect(withOutbox(running, [{ ...reading, body: { ...reading.body, workSessionId: "other" } }])).toEqual(running);
  });
});

describe("apiFetch without a network", () => {
  it("reports one plain message for a failed request and for one that takes too long", async () => {
    const saved = globalThis.fetch;
    try {
      vi.stubGlobal("fetch", async () => { throw new TypeError("Failed to fetch"); });
      await expect(apiFetch("/x")).rejects.toThrow(/^No internet connection/);
      vi.stubGlobal("fetch", (_: unknown, init: RequestInit) =>
        new Promise((_, reject) => init.signal!.addEventListener("abort", () => reject(new Error("aborted")))));
      await expect(apiFetch("/x", { timeoutMs: 20 })).rejects.toBeInstanceOf(NetworkError);
    } finally {
      vi.stubGlobal("fetch", saved);
    }
  });
});
