import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { StatusBadge } from "@/components/status-badge";
import { db } from "@/lib/db";
import { listExcavators } from "@/lib/services/excavators";
import { changeHire } from "@/lib/services/monthly";
import { globalSearch } from "@/lib/services/search";
import { getMachineEarnings } from "@/lib/services/siteAnalysis";
import { businessDay } from "@/lib/monthly";
import { cleanupTenant, createTenant, type TestTenant } from "../helpers/tenant";
import { newMachine, ok } from "./helpers";

let t: TestTenant;
beforeAll(async () => {
  t = await createTenant("monthly-badge");
});
afterAll(() => cleanupTenant(t.businessId));

const badge = (status: string, monthlyMode?: boolean) => renderToString(createElement(StatusBadge, { status, monthlyMode }));

describe("Monthly Mode badge", () => {
  it("replaces Idle only, with a green dot", () => {
    expect(badge("IDLE", true)).toContain("Monthly Mode");
    expect(badge("IDLE", true)).toContain("🟢");
    expect(badge("IDLE", true)).not.toContain("Idle");
    expect(badge("IDLE")).toContain("Idle");
    expect(badge("WORKING", true)).toContain("Working");
    expect(badge("SERVICE", true)).toContain("Under Service");
  });

  it("is on for every machine list while the hire runs, and off once it ends", async () => {
    const m = await newMachine(t, { name: "Hired Machine" });
    const other = await newMachine(t, { name: "Hired Not" });
    const flags = async (id: string) => [
      (await listExcavators(t.businessId)).find((e) => e.id === id)?.monthlyMode,
      (await globalSearch(t.businessId, "Hired")).excavators.find((e) => e.id === id)?.monthlyMode,
      (await getMachineEarnings(t.businessId, "month", businessDay())).machines.find((e) => e.id === id)?.monthlyMode,
    ];
    ok(await changeHire(t.businessId, m.id, { mode: "start", date: businessDay(), rate: 90000 }, t.actor));
    expect(await flags(m.id)).toEqual([true, true, true]);
    expect(await flags(other.id)).toEqual([false, false, false]);

    const hire = await db.monthlyHire.findFirstOrThrow({ where: { excavatorId: m.id } });
    ok(await changeHire(t.businessId, m.id, { mode: "end", date: businessDay(), hireId: hire.id }, t.actor));
    expect(await flags(m.id)).toEqual([false, false, false]);
  });
});
