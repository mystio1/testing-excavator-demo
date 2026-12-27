import { describe, expect, it } from "vitest";
import { NO_FILTER, searchParts } from "@/lib/service-search";

const part = (id: string, name: string, category = "Engine") => ({ id, name, category });
const oil = part("oil", "Engine Oil");
const belt = part("belt", "Fan Belt");
const pump = part("pump", "Hydraulic Pump", "Hydraulic System");
const turbo = part("turbo", "Turbocharger");
const catalog = [oil, belt, pump, turbo];

const record = (day: string, meter: number, ...items: [typeof oil, string, string?][]) => ({
  id: day,
  serviceDate: new Date(day),
  hourMeterAtService: meter,
  items: items.map(([p, action, brand]) => ({
    id: `${day}-${p.id}`, serviceItemId: p.id, action, brand: brand ?? null, notes: null, cost: 100, serviceItem: p,
  })),
});
// Newest first, as the server sends it.
const history = [
  record("2026-10-20", 1500, [oil, "Serviced"], [belt, "Not Done"], [turbo, "Not Required"]),
  record("2026-08-05", 1300, [belt, "Replaced", "Gates"], [pump, "Repaired"]),
  record("2026-06-01", 1000, [oil, "Changed", "Castrol"], [belt, "Inspected"]),
];
const search = (filter: Partial<typeof NO_FILTER>) =>
  searchParts(history, catalog, { ...NO_FILTER, ...filter }).map((p) => [p.name, p.last?.meter ?? null, p.earlier.map((e) => e.meter)]);

describe("searching the parts of a machine's services", () => {
  it("lists every serviced part with its last service, latest first", () => {
    expect(search({})).toEqual([["Engine Oil", 1500, [1000]], ["Fan Belt", 1300, [1000]], ["Hydraulic Pump", 1300, []]]);
  });

  it("does not take Not Done as the last service, but can look for it", () => {
    expect(search({ text: "belt" })).toEqual([["Fan Belt", 1300, [1000]]]);
    expect(search({ action: "Not Done" })).toEqual([["Fan Belt", 1500, []]]);
  });

  it("matches every word typed, in the name, category, brand or notes", () => {
    expect(search({ text: " OIL  engine" })).toEqual([["Engine Oil", 1500, [1000]]]);
    expect(search({ text: "castrol" })).toEqual([["Engine Oil", 1000, []]]);
    expect(search({ text: "gearbox" })).toEqual([]);
  });

  it("filters by category, action and dates, both days included", () => {
    expect(search({ category: "Hydraulic System" })).toEqual([["Hydraulic Pump", 1300, []]]);
    expect(search({ action: "Replaced" })).toEqual([["Fan Belt", 1300, []]]);
    expect(search({ from: "2026-06-01", to: "2026-08-05" }).map((r) => r.slice(0, 2))).toEqual([["Fan Belt", 1300], ["Hydraulic Pump", 1300], ["Engine Oil", 1000]]);
    expect(search({ from: "2026-08-06", to: "2026-10-19" })).toEqual([]);
  });

  it("says when a part was never serviced, but not under an action or date filter", () => {
    expect(search({ text: "turbo" })).toEqual([["Turbocharger", null, []]]);
    expect(search({ text: "turbo", from: "2026-01-01" })).toEqual([]);
    expect(search({ text: "belt", action: "Repaired" })).toEqual([]);
  });
});
