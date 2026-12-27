import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { apiFetch } from "@/lib/api-client";
import { MonthlyMode, type ActiveHire } from "@/app/(app)/excavators/detail/monthly-mode";

afterEach(() => vi.unstubAllGlobals());

describe("Monthly Mode on the machine page", () => {
  it("renders an active hire exactly as the API client delivers it", async () => {
    const wire = { hire: { id: "h1", start: "2026-12-01T00:00:00.000Z", end: null, rate: 90000, party: null } };
    vi.stubGlobal("fetch", async () => new Response(JSON.stringify(wire)));
    const { hire } = await apiFetch<{ hire: ActiveHire }>("/api/excavators/m1");
    expect(renderToString(createElement(MonthlyMode, { id: "m1", hire }))).toContain("Monthly Mode active");
  });

  it("renders a machine that is not on monthly hire", () => {
    expect(renderToString(createElement(MonthlyMode, { id: "m1", hire: null }))).toContain("Monthly Mode");
  });
});
