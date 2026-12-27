import { NOT_ACTIONED } from "@/lib/validation/serviceRecord";

type HistoryRecord = {
  id: string;
  serviceDate: Date;
  hourMeterAtService: number;
  items: {
    id: string;
    serviceItemId: string;
    action: string;
    brand: string | null;
    notes: string | null;
    cost: number;
    serviceItem: { name: string; category: string };
  }[];
};
type CatalogPart = { id: string; name: string; category: string };

/** One time a part was worked on. */
export type PartService = {
  id: string;
  date: Date;
  meter: number;
  action: string;
  brand: string | null;
  notes: string | null;
  cost: number;
};
export type PartResult = CatalogPart & { last: PartService | null; earlier: PartService[] };

/** `from` and `to` are yyyy-MM-dd, both included; an empty filter matches everything. */
export type PartFilter = { text: string; category: string; action: string; from: string; to: string };
export const NO_FILTER: PartFilter = { text: "", category: "", action: "", from: "", to: "" };

/**
 * Finds parts and the last time each was serviced, latest first. `history` must be newest first.
 *
 * "Not Done" and "Not Required" lines are not a service, so they never count as the last one unless
 * that action is what is being looked for. Parts with nothing recorded come last, and only when the
 * search is about the part itself: they cannot match an action or a date.
 */
export function searchParts(history: HistoryRecord[], catalog: CatalogPart[], filter: PartFilter): PartResult[] {
  const words = filter.text.toLowerCase().split(/\s+/).filter(Boolean);
  const matches = (...texts: (string | null)[]) => {
    const text = texts.join(" ").toLowerCase();
    return words.every((w) => text.includes(w));
  };

  const found = new Map<string, PartResult>();
  const serviced = new Set<string>();
  for (const record of history) {
    // Stored as midnight UTC of the chosen day.
    const day = record.serviceDate.toISOString().slice(0, 10);
    for (const item of record.items) {
      const { name, category } = item.serviceItem;
      if (!NOT_ACTIONED.has(item.action)) serviced.add(item.serviceItemId);
      if (filter.action ? item.action !== filter.action : NOT_ACTIONED.has(item.action)) continue;
      if (filter.category && category !== filter.category) continue;
      if ((filter.from && day < filter.from) || (filter.to && day > filter.to)) continue;
      if (!matches(name, category, item.brand, item.notes)) continue;
      const service: PartService = {
        id: item.id,
        date: record.serviceDate,
        meter: record.hourMeterAtService,
        action: item.action,
        brand: item.brand,
        notes: item.notes,
        cost: item.cost,
      };
      const part = found.get(item.serviceItemId);
      if (part) part.earlier.push(service);
      else found.set(item.serviceItemId, { id: item.serviceItemId, name, category, last: service, earlier: [] });
    }
  }

  const aboutPart = (words.length > 0 || filter.category) && !filter.action && !filter.from && !filter.to;
  const never = aboutPart
    ? catalog
        .filter((c) => !serviced.has(c.id) && (!filter.category || c.category === filter.category) && matches(c.name, c.category))
        .map(({ id, name, category }) => ({ id, name, category, last: null, earlier: [] }))
    : [];
  return [...found.values(), ...never];
}
