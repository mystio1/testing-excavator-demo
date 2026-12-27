import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ThemedDoc, pageOf } from "@/components/bill/themed-doc";
import { billDoc } from "@/lib/bill-doc";
import { DOC_TYPES, sampleBill, sampleDoc, sampleLetterhead } from "@/lib/bill-sample";
import {
  BILL_THEMES, COLOR_PRESETS, DEFAULT_BRANDING, brandingSchema, contrast, effectiveBranding, inkOf, premiumFeatures, readBranding, textOn, tintOf,
  type BillBranding, type ThemeId,
} from "@/lib/bill-themes";
import { isInterState, taxForStates } from "@/lib/indian-states";
import { billableHours } from "@/lib/services/billableHours";
import { financialYear } from "@/lib/services/billNumbers";
import type { BillLetterhead } from "@/lib/services/bills";

const EVIL = `<script>alert(1)</script>"><img src=x onerror=alert(1)>`;
const LETTERHEAD = sampleLetterhead({
  businessName: "श्री गणेश अर्थमूव्हर्स", ownerName: "Owner", businessAddress: "Nashik", businessPhone: "9000000000", businessGstin: "27AAAAA0000A1Z5",
  businessTagline: null, logoLeftUrl: null, logoRightUrl: null, signatureUrl: null, accentColor: "#0B2B5E", bankAccount: null,
} as BillLetterhead);
const render = (doc: ReturnType<typeof sampleDoc>, branding: BillBranding, more = {}) =>
  renderToStaticMarkup(createElement(ThemedDoc, { doc, branding, ...more }));
const themed = (themeId: ThemeId, over: Partial<BillBranding> = {}): BillBranding => ({ ...DEFAULT_BRANDING, themeId, ...over });

describe("the 15 themes", () => {
  it("are 5 free and 10 premium", () => {
    expect(BILL_THEMES.filter((t) => !t.premium).map((t) => t.id)).toEqual(["classic", "ledger", "clean", "compact", "slip"]);
    expect(BILL_THEMES.filter((t) => t.premium)).toHaveLength(10);
  });

  it.each(BILL_THEMES.map((t) => t.id))("%s prints all five documents with the same facts", (id) => {
    for (const { id: type } of DOC_TYPES) {
      const doc = sampleDoc(type, LETTERHEAD);
      const html = render(doc, themed(id));
      expect(html).toContain(`bt-${id}`);
      expect(html).toContain(`data-page="${pageOf(id)}"`);
      for (const text of [doc.title, doc.number, doc.party.name, LETTERHEAD.businessName]) expect(html, `${id}/${type}`).toContain(text);
      if (doc.grand) expect(html, `${id}/${type}`).toContain(doc.grand.value);
    }
  });

  it.each(BILL_THEMES.map((t) => t.id))("%s prints one logo or one on each side, as chosen", (id) => {
    const logos = (over: Partial<BillLetterhead>, logoPosition: BillBranding["logoPosition"]) =>
      (render(sampleDoc("excavator", { ...LETTERHEAD, ...over }), themed(id, { logoPosition })).match(/<img class="bt-logo[^>]*>/g) ?? []).map((t) => /src="([^"]*)"/.exec(t)![1]);
    const two = { logoLeftUrl: "L", logoRightUrl: "R" };
    expect(logos(two, "both")).toEqual(["L", "R"]);
    expect(logos(two, "left")).toEqual(["L"]);
    expect(logos({ logoRightUrl: "R" }, "both")).toEqual(["R"]);
    expect(logos({ logoRightUrl: "R" }, "left")).toEqual(["R"]);
  });

  it("escape whatever a user typed", () => {
    const bill = sampleBill("excavator", { ...LETTERHEAD, businessName: EVIL, terms: EVIL });
    const html = render(billDoc({ ...bill, customerName: EVIL, notes: EVIL } as never), themed("classic"));
    expect(html).not.toContain("<script");
    expect(html).not.toContain("<img");
    expect(html).toContain("&lt;script&gt;");
  });

  it("the add links are on screen only, and never appear unless asked for", () => {
    const doc = sampleDoc("excavator", LETTERHEAD);
    expect(render(doc, themed("classic"))).not.toContain("+ Add logo");
    const links = render(doc, themed("classic"), { editLinks: true }).match(/<a [^>]*>/g) ?? [];
    expect(links.length).toBeGreaterThan(0);
    expect(links.every((a) => a.includes("data-screen-only"))).toBe(true);
  });

  it("a free business trying a premium look sees Preview on it", () => {
    expect(render(sampleDoc("excavator", LETTERHEAD), themed("banner"), { preview: true })).toContain("Preview");
  });
});

describe("colours stay readable", () => {
  it("text on, and in, any colour reaches 4.5:1", () => {
    const colors: string[] = COLOR_PRESETS.map((c) => c.value);
    for (let r = 0; r < 256; r += 51) for (let g = 0; g < 256; g += 51) for (let b = 0; b < 256; b += 51) {
      colors.push(`#${[r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("")}`);
    }
    for (const c of colors) {
      expect(contrast(textOn(c), c), `on ${c}`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(inkOf(c), "#ffffff"), `ink ${c}`).toBeGreaterThanOrEqual(4.5);
      expect(contrast("#111111", tintOf(c)), `tint ${c}`).toBeGreaterThanOrEqual(4.5);
    }
  });
});

describe("branding rules", () => {
  it("only what is on the list is accepted", () => {
    for (const bad of [{ themeId: "neon" }, { color: "red;}body{display:none" }, { textScale: 9 }, { extra: 1 }]) {
      expect(brandingSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
    expect(readBranding({ themeId: "neon" })).toBeNull();
    expect(readBranding(null)).toBeNull();
  });

  it("a logo on both sides is free, a centred one is not", () => {
    expect(premiumFeatures(themed("classic", { logoPosition: "both" }))).toEqual([]);
    expect(effectiveBranding(themed("classic", { logoPosition: "both" }), "free").logoPosition).toBe("both");
    expect(premiumFeatures(themed("classic", { logoPosition: "center" }))).toEqual(["a centred logo"]);
  });

  it("what a free business falls back to is always free, and premium keeps everything", () => {
    for (const t of BILL_THEMES) {
      const fancy = themed(t.id, { color: "#123456", logoPosition: "center", show: { ...DEFAULT_BRANDING.show, watermark: true, hideTrackmargLine: true } });
      expect(premiumFeatures(effectiveBranding(fancy, "free"))).toEqual([]);
      expect(effectiveBranding(fancy, "premium")).toEqual(fancy);
    }
  });
});

describe("billing rules", () => {
  const log = (day: string, hoursWorked: number) => ({ date: new Date(day), hoursWorked });

  it("minimum hours count per working day", () => {
    const run = (total: number, logs: ReturnType<typeof log>[], min: number | null) => {
      const r = billableHours(total, logs, min);
      return [Number(r.hours), r.worked && Number(r.worked)];
    };
    expect(run(3, [], null)).toEqual([3, null]);
    expect(run(3, [], 5)).toEqual([5, 3]);
    expect(run(9, [log("2026-10-01", 9)], 5)).toEqual([9, null]);
    expect(run(11, [log("2026-10-01", 3), log("2026-10-02", 8)], 5)).toEqual([13, 11]);
    expect(run(4, [log("2026-10-01", 2), log("2026-10-01", 2)], 4)).toEqual([4, null]); // two readings, one day
    expect(run(0, [], 5)).toEqual([0, null]); // no work, nothing to bill
  });

  it("the financial year turns on 1 April", () => {
    expect([financialYear(new Date("2027-03-31")), financialYear(new Date("2027-04-01"))]).toEqual(["26-27", "27-28"]);
    expect(financialYear(new Date("2100-03-31"))).toBe("99-00");
  });

  it("states pick CGST + SGST or IGST at the same rate, and an unknown state changes nothing", () => {
    const gst = { id: "x", name: "GST@12%", kind: "GROUP" as const, rate: 12, cgstRate: 6, sgstRate: 6, igstRate: null };
    expect(taxForStates(gst, isInterState("Goa", "Kerala"))).toMatchObject({ kind: "IGST", rate: 12, igstRate: 12, cgstRate: null });
    expect(taxForStates(gst, isInterState("Goa", "Goa"))).toBe(gst);
    expect(taxForStates(gst, isInterState("Goa", null))).toBe(gst);
  });
});
