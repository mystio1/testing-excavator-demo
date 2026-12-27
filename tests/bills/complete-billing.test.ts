import "./pool";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db";
import { DEFAULT_BRANDING, readBranding, type BillBranding } from "@/lib/bill-themes";
import { cancelBill, createBill, createSummaryBill, getBillDetail, issueBill, setBillBranding, toBillPreviewData, updateBill } from "@/lib/services/bills";
import { buildBillWorkbook } from "@/lib/services/billExcel";
import { getDashboardSummary } from "@/lib/services/dashboard";
import { convertQuotation, createQuotation } from "@/lib/services/quotations";
import { updateBillBranding, updateBusinessProfile, updatePaymentQr } from "@/lib/services/settings";
import { setBusinessPlan } from "@/lib/services/support";
import { addWorkPhoto, removeSignature, signWorkSlip } from "@/lib/services/workSlips";
import { addDailyLog, deleteWorkSession } from "@/lib/services/workSessions";
import { withTx } from "@/lib/tx";
import { quotationSchema } from "@/lib/validation/quotation";
import { cleanupTenant, createCompletedSession, createTenant, taxOf, type TestTenant } from "../helpers/tenant";
import { billInput, failed, ok, summaryInput } from "./helpers";
import { body, ctx, req } from "./route-helpers";
import { actAs } from "./session-mock";

import { POST as paymentPOST } from "@/app/api/bills/[id]/payments/route";
import { PATCH as billPATCH } from "@/app/api/bills/[id]/route";
import { GET as previewGET } from "@/app/api/bills/preview-context/route";
import { PATCH as qrPATCH } from "@/app/api/settings/payment-qr/route";
import { PATCH as billBrandingPATCH } from "@/app/api/bills/[id]/branding/route";
import { GET as brandingGET, PATCH as brandingPATCH } from "@/app/api/settings/bill-branding/route";
import { POST as planPOST } from "@/app/api/support/plan/route";
import { PATCH as logPATCH } from "@/app/api/daily-logs/[logId]/route";
import { POST as signPOST } from "@/app/api/work-sessions/[id]/signature/route";
import { POST as photoPOST } from "@/app/api/work-sessions/[id]/photos/route";

vi.mock("@/lib/session", () => import("./session-mock"));

/** Work log -> sign -> bill -> issue -> payment -> cancel, quotations, taxes by state, themes and the plan. */

const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const SVG = `data:image/svg+xml;base64,${Buffer.from("<svg xmlns='http://www.w3.org/2000/svg' onload='alert(1)'/>").toString("base64")}`;
const look = (over: Partial<BillBranding>): BillBranding => ({ ...DEFAULT_BRANDING, ...over });

let t: TestTenant;
let other: TestTenant;

beforeAll(async () => {
  t = await createTenant("complete");
  other = await createTenant("complete-other");
});
afterAll(async () => {
  actAs(null);
  await cleanupTenant(t.businessId);
  await cleanupTenant(other.businessId);
  await db.$disconnect();
});
beforeEach(() => actAs(t));

const bill = (id: string) => db.bill.findUniqueOrThrow({ where: { id }, include: { items: true } });
const draftOf = async (over = {}) => ok(await createSummaryBill(t.businessId, t.actor, summaryInput(t, { draft: true, ...over }))).bill;
const issue = async (id: string) => ok(await issueBill(t.businessId, t.actor, id, {}));

describe("hours", () => {
  const activeJob = () =>
    db.workSession.create({
      data: {
        businessId: t.businessId, excavatorId: t.excavatorId, customerId: t.customerId, siteId: t.siteId, operatorId: t.operatorId,
        startDate: new Date("2026-10-01"), startHourMeter: 100, status: "ACTIVE",
      },
    });
  const log = (workSessionId: string, over: object) =>
    addDailyLog(t.businessId, t.actor, { workSessionId, date: "2026-10-01", ...over } as never);

  it("are the meter end minus the start minus the break", async () => {
    const job = await activeJob();
    expect(ok(await log(job.id, { startHourMeter: 100, endHourMeter: 109.5, breakMinutes: 90 })).hoursWorked).toBe(8);
  });

  it("refuse an end reading below the start, on adding and on editing", async () => {
    const job = await activeJob();
    failed(await log(job.id, { startHourMeter: 100, endHourMeter: 99 }));
    expect(await db.dailyWorkLog.count({ where: { workSessionId: job.id } })).toBe(0);
    const { logId } = ok(await log(job.id, { startHourMeter: 100, endHourMeter: 105 }));
    const res = await logPATCH(req("PATCH", "/x", { body: { date: "2026-10-01", startHourMeter: 105, endHourMeter: 100 } }), ctx({ logId }));
    expect(res.status).toBe(422);
    expect((await db.dailyWorkLog.findUniqueOrThrow({ where: { id: logId } })).hoursWorked).toBe(5);
  });

  it("are raised to the machine's minimum per working day, and the bill keeps what was worked", async () => {
    await db.excavator.update({ where: { id: t.excavatorId }, data: { minimumHours: 6 } });
    try {
      const work = await createCompletedSession(t, { totalHours: 11 });
      await db.dailyWorkLog.createMany({
        data: [[1, 3], [2, 8]].map(([d, h]) => ({
          workSessionId: work.id, date: new Date(`2026-10-0${d}`), hoursWorked: h, source: "ADMIN", status: "APPROVED",
        })),
      });
      const made = ok(await createBill(t.businessId, t.actor, billInput(t, [work.id]))).bill;
      const row = await bill(made.id);
      expect(Number(row.items[0].hours)).toBe(14); // 6 (raised from 3) + 8
      expect(row.totalAmount.toString()).toBe("14000");
      const detail = await getBillDetail(t.businessId, made.id);
      expect(JSON.stringify(detail!.items[0])).toContain('"workedHours":11');
    } finally {
      await db.excavator.update({ where: { id: t.excavatorId }, data: { minimumHours: null } });
    }
  });
});

describe("money", () => {
  const gst = (over = {}) => summaryInput(t, { billType: "GST", taxId: taxOf(t, "gst-18"), ...over });
  const states = async (seller: string | null, buyer: string | null) => {
    await db.business.update({ where: { id: t.businessId }, data: { state: seller } });
    await db.customer.update({ where: { id: t.customerId }, data: { state: buyer } });
  };
  afterAll(() => states(null, null));

  it("same state: CGST + SGST", async () => {
    await states("Maharashtra", "Maharashtra");
    const row = await bill(ok(await createSummaryBill(t.businessId, t.actor, gst())).bill.id);
    expect([row.cgst, row.sgst, row.igst].map((v) => v && Number(v))).toEqual([900, 900, null]);
    expect(row.totalAmount.toString()).toBe("11800");
  });

  it("another state: IGST of the same rate, whichever tax was picked", async () => {
    await states("Maharashtra", "Gujarat");
    const row = await bill(ok(await createSummaryBill(t.businessId, t.actor, gst())).bill.id);
    expect([row.cgst, row.sgst, row.igst].map((v) => v && Number(v))).toEqual([null, null, 1800]);
    expect(row.totalAmount.toString()).toBe("11800");
  });

  it("rounds each line to the paisa, and the total to the rupee only when asked", async () => {
    await states(null, null);
    const items = [{ ...summaryInput(t).items![0], hours: 3.33, ratePerHour: 1000.55 }]; // 3331.8315
    const plain = await bill(ok(await createSummaryBill(t.businessId, t.actor, summaryInput(t, { items }))).bill.id);
    expect([plain.totalAmount.toString(), Number(plain.roundOff ?? 0)]).toEqual(["3331.83", 0]);
    const rounded = await bill(ok(await createSummaryBill(t.businessId, t.actor, summaryInput(t, { items, roundToRupee: true }))).bill.id);
    expect([rounded.totalAmount.toString(), Number(rounded.roundOff)]).toEqual(["3332", 0.17]);
  });

  it("other items are priced on the server: an amount sent by the browser is ignored", async () => {
    const customItems = [
      { description: "Rock breaker", qty: 2.5, unit: "hour" as const, rate: 1200, amount: 1 },
      { description: "Machine transport to site", qty: 2, unit: "trip" as const, rate: 2500 },
    ];
    const row = await bill(ok(await createSummaryBill(t.businessId, t.actor, summaryInput(t, { items: [], customItems }))).bill.id);
    expect(row.subtotal.toString()).toBe("8000");
    expect((row.customItems as { amount: number }[]).map((i) => i.amount)).toEqual([3000, 5000]);
  });

  it("a transport bill needs no machine row", async () => {
    const row = await bill(
      ok(
        await createSummaryBill(t.businessId, t.actor, summaryInput(t, {
          kind: "TRANSPORT", items: [], customItems: [{ description: "Sand", qty: 3, unit: "trip", rate: 4000, date: "2026-10-01", from: "River", to: "Site" }],
        })),
      ).bill.id,
    );
    expect([row.kind, row.totalAmount.toString(), row.items.length]).toEqual(["TRANSPORT", "12000", 0]);
  });
});

describe("draft, issue, cancel", () => {
  it("a draft counts nowhere and takes no payment until it is issued, then it can be part paid", async () => {
    const before = (await getDashboardSummary(t.businessId)) as unknown as Record<string, unknown>;
    const draft = await draftOf();
    expect(draft.billNumber).toMatch(/^DRAFT-/);
    expect((await getDashboardSummary(t.businessId)) as unknown).toEqual(before);
    const pay = (amount: number) => paymentPOST(req("POST", "/x", { body: { amount, date: "2026-10-03", reference: "UPI 42" } }), ctx({ id: draft.id }));
    expect((await pay(4000)).status).toBe(409);

    const { billNumber } = await issue(draft.id);
    expect(billNumber).toMatch(/^NG-\d{4}$/);
    expect((await pay(4000)).status).toBe(201);
    expect(await bill(draft.id)).toMatchObject({ status: "PARTIAL", lifecycle: "ISSUED" });
    expect((await pay(6000.01)).status).toBe(409); // more than is left
    expect((await pay(6000)).status).toBe(201);
    expect((await bill(draft.id)).status).toBe("PAID");
    expect(failed(await issueBill(t.businessId, t.actor, draft.id, {})).code).toBe("CONFLICT");
  });

  it("people issuing at the same moment get different numbers with no gap", async () => {
    const drafts = await Promise.all(
      Array.from({ length: 8 }, () => draftOf({ billType: "GST", taxId: taxOf(t, "gst-18"), billDate: "2027-04-01" })),
    );
    const numbers = (await Promise.all(drafts.map((d) => issue(d.id)))).map((r) => r.billNumber).sort();
    expect(numbers).toEqual(Array.from({ length: 8 }, (_, i) => `INV/27-28/${String(i + 1).padStart(4, "0")}`));
  });

  it("GST numbers restart with the financial year, 31 March to 1 April", async () => {
    const on = async (billDate: string) =>
      (await issue((await draftOf({ billType: "GST", taxId: taxOf(t, "gst-18"), billDate })).id)).billNumber;
    expect(await on("2030-03-31")).toBe("INV/29-30/0001");
    expect(await on("2030-04-01")).toBe("INV/30-31/0001");
  });

  it("two businesses keep their own series", async () => {
    const mine = ok(await createSummaryBill(other.businessId, other.actor, summaryInput(other)));
    expect(mine.bill.billNumber).toBe("NG-0001");
  });

  it("work is billed once, even by a draft, and cancelling releases it", async () => {
    const work = await createCompletedSession(t);
    const first = ok(await createBill(t.businessId, t.actor, billInput(t, [work.id], { draft: true }))).bill;
    const again = () => createBill(t.businessId, t.actor, billInput(t, [work.id]));
    expect(failed(await again()).code).toBe("WORK_SESSION_ALREADY_BILLED");
    await issue(first.id);
    expect(failed(await again()).code).toBe("WORK_SESSION_ALREADY_BILLED");

    ok(await cancelBill(t.businessId, t.actor, first.id, { reason: "Wrong customer" }));
    const cancelled = await bill(first.id);
    expect(cancelled).toMatchObject({ lifecycle: "CANCELLED", cancelReason: "Wrong customer" });
    expect(cancelled.items).toHaveLength(1); // it stays readable
    ok(await again());

    // and it can no longer change
    const res = await billPATCH(
      req("PATCH", "/x", { body: { ...summaryInput(t), billNumber: cancelled.billNumber } }),
      ctx({ id: first.id }),
    );
    expect(res.status).toBe(409);
    failed(await setBillBranding(t.businessId, t.actor, first.id, { branding: look({ themeId: "ledger" }), allFuture: false }));
  });

  it("a bill with money received can't be cancelled, and a draft is deleted instead", async () => {
    const draft = await draftOf();
    expect(failed(await cancelBill(t.businessId, t.actor, draft.id, { reason: "test" })).code).toBe("CONFLICT");
    await issue(draft.id);
    await paymentPOST(req("POST", "/x", { body: { amount: 1, date: "2026-10-03" } }), ctx({ id: draft.id }));
    expect(failed(await cancelBill(t.businessId, t.actor, draft.id, { reason: "test" })).code).toBe("CONFLICT");
  });
});

describe("signed work", () => {
  const sign = (id: string) => signWorkSlip(t.businessId, t.actor, id, { signedBy: "Site engineer", imageUrl: PNG });

  it("is locked: no edits, photos, deletion or second signature until the signature is removed", async () => {
    const work = await createCompletedSession(t);
    const log = await db.dailyWorkLog.create({
      data: { workSessionId: work.id, date: new Date("2026-10-01"), hoursWorked: 8, startHourMeter: 100, endHourMeter: 108, source: "ADMIN", status: "APPROVED" },
    });
    ok(await sign(work.id));
    const edit = () => logPATCH(req("PATCH", "/x", { body: { date: "2026-10-01", startHourMeter: 100, endHourMeter: 104 } }), ctx({ logId: log.id }));
    expect((await edit()).status).toBe(409);
    await expect(sign(work.id)).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(addWorkPhoto(t.businessId, t.actor, work.id, PNG)).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(deleteWorkSession(t.businessId, t.actor, work.id)).rejects.toMatchObject({ code: "CONFLICT" });
    expect((await db.dailyWorkLog.findUniqueOrThrow({ where: { id: log.id } })).hoursWorked).toBe(8);

    // An issued bill rests on the signature; once cancelled it can be removed.
    const made = ok(await createBill(t.businessId, t.actor, billInput(t, [work.id]))).bill;
    expect(failed(await removeSignature(t.businessId, t.actor, work.id)).code).toBe("WORK_SESSION_ALREADY_BILLED");
    ok(await cancelBill(t.businessId, t.actor, made.id, { reason: "Redo" }));
    ok(await removeSignature(t.businessId, t.actor, work.id));
    expect((await edit()).status).toBe(200);
  });

  it("two signatures at once leave one", async () => {
    const work = await createCompletedSession(t);
    const results = await Promise.allSettled([sign(work.id), sign(work.id)]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(await db.workAttachment.count({ where: { workSessionId: work.id, kind: "SIGNATURE" } })).toBe(1);
  });

  it("pictures are checked by content: SVG, a renamed file and an oversize file are refused", async () => {
    const work = await createCompletedSession(t);
    const fake = `data:image/png;base64,${Buffer.from("<svg onload=alert(1)>").toString("base64")}`;
    const big = `data:image/png;base64,${"A".repeat(3_000_000)}`;
    for (const imageUrl of [SVG, fake, big, "https://example.com/a.png", "javascript:alert(1)"]) {
      for (const send of [
        () => signPOST(req("POST", "/x", { body: { signedBy: "A", imageUrl } }), ctx({ id: work.id })),
        () => photoPOST(req("POST", "/x", { body: { imageUrl } }), ctx({ id: work.id })),
        () => brandingPATCH(req("PATCH", "/x", { body: { branding: DEFAULT_BRANDING, logoUrl: imageUrl } }), undefined),
      ]) {
        expect([413, 422], imageUrl.slice(0, 40)).toContain((await send()).status);
      }
    }
    expect(await db.workAttachment.count({ where: { workSessionId: work.id } })).toBe(0);
    expect((await photoPOST(req("POST", "/x", { body: { imageUrl: PNG } }), ctx({ id: work.id }))).status).toBe(200);
  });
});

describe("quotations", () => {
  const make = async () =>
    ok(
      await createQuotation(t.businessId, t.actor, quotationSchema.parse({
        customerId: t.customerId, date: "2026-10-01", billType: "GST", taxId: taxOf(t, "gst-18"), siteName: "New site",
        items: [{ description: "Trenching", qty: 2, unit: "day", rate: 9000 }], discount: 500,
      })),
    );
  const convert = (id: string) => withTx(undefined, (tx) => convertQuotation(t.businessId, t.actor, id, { billDate: "2026-10-05" }, { tx }));

  it("become one draft bill with the same money, however often Convert is pressed", async () => {
    const quote = await make();
    const saved = await db.quotation.findUniqueOrThrow({ where: { id: quote.id } });
    const [a, b] = await Promise.all([convert(quote.id), convert(quote.id)]);
    expect(ok(a).billId).toBe(ok(b).billId);
    const row = await bill(ok(a).billId);
    expect(row).toMatchObject({ lifecycle: "DRAFT", siteName: "New site" });
    expect(row.totalAmount.toString()).toBe(saved.totalAmount.toString()); // (18000 - 500) x 1.18
    expect(row.totalAmount.toString()).toBe("20650");
    expect((await db.quotation.findUniqueOrThrow({ where: { id: quote.id } })).status).toBe("CONVERTED");
  });
});

describe("themes and the plan", () => {
  const plan = (p: "free" | "premium") => setBusinessPlan(t.businessCode, p);
  const premiumLooks: [string, BillBranding][] = [
    ["a premium theme", look({ themeId: "banner" })],
    ["a custom colour", look({ color: "#123456" })],
    ["a centred logo", look({ logoPosition: "center" })],
    ["the watermark", look({ show: { ...DEFAULT_BRANDING.show, watermark: true } })],
    ["hiding the TrackMarg line", look({ show: { ...DEFAULT_BRANDING.show, hideTrackmargLine: true } })],
  ];

  it.each(premiumLooks)("free plan: %s is refused with 403 PREMIUM_REQUIRED, in Settings and on a bill", async (_name, branding) => {
    const made = await draftOf();
    const before = await db.business.findUniqueOrThrow({ where: { id: t.businessId } });
    for (const res of [
      await brandingPATCH(req("PATCH", "/x", { body: { branding } }), undefined),
      await billBrandingPATCH(req("PATCH", "/x", { body: { branding, allFuture: true } }), ctx({ id: made.id })),
    ]) {
      expect(res.status).toBe(403);
      const refused = await body<{ code: string; error: string }>(res);
      expect(refused.code).toBe("PREMIUM_REQUIRED");
      expect(refused.error).toMatch(/^Please upgrade your plan to use /);
    }
    expect((await db.business.findUniqueOrThrow({ where: { id: t.businessId } })).billBranding).toEqual(before.billBranding);
  });

  it("the plan can't be changed by an owner: not through branding, and not through the support route", async () => {
    await brandingPATCH(req("PATCH", "/x", { body: { branding: DEFAULT_BRANDING, plan: "premium" } }), undefined);
    const res = await planPOST(req("POST", "/x", { body: { businessCode: t.businessCode, plan: "premium" } }), undefined);
    expect(res.status).toBe(401);
    expect((await db.business.findUniqueOrThrow({ where: { id: t.businessId } })).plan).toBe("free");
  });

  it("GST details, the customer's signature and terms are never premium", async () => {
    const show = { ...DEFAULT_BRANDING.show, gstin: false, customerSignature: false, terms: false, bank: false, words: false, phone: false };
    ok(await updateBillBranding(t.businessId, t.actor, { branding: look({ show }) }));
    ok(await updateBillBranding(t.businessId, t.actor, { branding: DEFAULT_BRANDING }));
  });

  it("the free plan saves a logo on each side, and each side can be removed on its own", async () => {
    const save = async (images: object) =>
      expect((await brandingPATCH(req("PATCH", "/x", { body: { branding: look({ logoPosition: "both" }), ...images } }), undefined)).status).toBe(200);
    const stored = () => db.business.findUniqueOrThrow({ where: { id: t.businessId }, select: { logoLeftUrl: true, logoRightUrl: true } });
    await save({ logoUrl: PNG, logoRightUrl: PNG });
    expect(await stored()).toEqual({ logoLeftUrl: PNG, logoRightUrl: PNG });
    await save({});
    expect(await stored()).toEqual({ logoLeftUrl: PNG, logoRightUrl: PNG });
    await save({ logoUrl: "", logoRightUrl: PNG });
    expect(await stored()).toEqual({ logoLeftUrl: null, logoRightUrl: PNG });
    // An installed app only knows "the" logo: removing it there clears both sides.
    await save({ logoUrl: "" });
    expect(await stored()).toEqual({ logoLeftUrl: null, logoRightUrl: null });
    expect((await brandingPATCH(req("PATCH", "/x", { body: { branding: look({}), logoRightUrl: SVG } }), undefined)).status).toBe(422);
  });

  it("premium saves it; after a downgrade issued bills keep their look and new ones use free options", async () => {
    await plan("premium");
    const fancy = look({ themeId: "machine", color: "#123456", textScale: 1.1 });
    ok(await updateBillBranding(t.businessId, t.actor, { branding: fancy, logoUrl: PNG }));
    const issued = await draftOf();
    await issue(issued.id);
    const pending = await draftOf();
    await plan("free");

    const get = await body<{ plan: string }>(await brandingGET(req("GET", "/x"), undefined));
    expect(get.plan).toBe("free");
    expect(readBranding((await bill(issued.id)).branding)).toEqual(fancy);
    await issue(pending.id);
    const fresh = await draftOf({ draft: false });
    for (const id of [pending.id, fresh.id]) {
      expect(readBranding((await bill(id)).branding)).toEqual(look({ themeId: "classic", textScale: 1.1 }));
    }
  });

  it("an issued bill keeps its own copy of the look and business details when Settings change", async () => {
    ok(await updateBillBranding(t.businessId, t.actor, { branding: look({ themeId: "ledger" }) }));
    const made = await draftOf();
    await issue(made.id);
    const before = await bill(made.id);
    ok(await updateBillBranding(t.businessId, t.actor, { branding: look({ themeId: "clean" }), logoUrl: "", signatureUrl: PNG }));
    const b = await db.business.findUniqueOrThrow({ where: { id: t.businessId } });
    await updateBusinessProfile(t.businessId, t.actor, {
      name: "New Name", ownerName: b.ownerName, phone: b.phone, billTerms: "New terms",
      defaultServiceIntervalHrs: 350, maintenanceAlertThresholdHrs: 50,
    } as never);
    expect(await bill(made.id)).toEqual(before);
  });

  it("Change theme changes only the look; All future bills also saves it for new ones", async () => {
    ok(await updateBillBranding(t.businessId, t.actor, { branding: look({ themeId: "clean" }) }));
    const made = await draftOf();
    await issue(made.id);
    const before = await bill(made.id);
    const change = async (themeId: "compact" | "slip", allFuture: boolean) =>
      ok(await setBillBranding(t.businessId, t.actor, made.id, { branding: look({ themeId }), allFuture }));
    const saved = async () => readBranding((await db.business.findUniqueOrThrow({ where: { id: t.businessId } })).billBranding)?.themeId;

    await change("compact", false);
    expect(await saved()).toBe("clean");
    await change("slip", true);
    expect(await saved()).toBe("slip");

    const after = await bill(made.id);
    expect(readBranding(after.branding)?.themeId).toBe("slip");
    const money = ({ branding: _b, letterhead: _l, version: _v, updatedAt: _u, ...rest }: typeof before & { updatedAt?: Date }) => rest;
    expect(money(after)).toEqual(money(before));
  });

  it("an issued bill can still be edited, as the owner chose", async () => {
    const made = await draftOf();
    const { billNumber } = await issue(made.id);
    const items = (await bill(made.id)).items;
    const edited = await updateBill(t.businessId, t.actor, made.id, {
      ...summaryInput(t), billNumber, items: summaryInput(t).items!.map((i) => ({ ...i, id: items[0].id, hours: 4 })),
    } as never);
    ok(edited);
    expect(await bill(made.id)).toMatchObject({ lifecycle: "ISSUED", billNumber });
    expect((await bill(made.id)).totalAmount.toString()).toBe("4000");
  });
});

describe("payment QR code", () => {
  const setQr = (over: { qrUrl?: string; onGst?: boolean; onNonGst?: boolean }) =>
    updatePaymentQr(t.businessId, t.actor, { onGst: false, onNonGst: false, ...over });
  const qrOf = async (id: string) => {
    const b = await bill(id);
    return [b.showQr, (b.letterhead as { paymentQrUrl?: string }).paymentQrUrl ?? null];
  };
  const gst = () => ({ billType: "GST", taxId: taxOf(t, "gst-18"), draft: false });

  it("is added by default only to the bill types chosen in Settings, and the owner's tick wins", async () => {
    await setQr({ qrUrl: PNG, onGst: true });
    expect(await qrOf((await draftOf(gst())).id)).toEqual([true, PNG]);
    expect(await qrOf((await draftOf({ draft: false })).id)).toEqual([false, null]);
    expect(await qrOf((await draftOf({ ...gst(), showQr: false })).id)).toEqual([false, null]);
    expect(await qrOf((await draftOf({ draft: false, showQr: true })).id)).toEqual([true, PNG]);
  });

  it("stays on a bill already made when the picture is removed, and removing it clears the defaults", async () => {
    await setQr({ qrUrl: PNG, onNonGst: true });
    const made = await draftOf({ draft: false });
    await setQr({ qrUrl: "", onNonGst: true });
    expect(await qrOf(made.id)).toEqual([true, PNG]);
    expect(await db.business.findUniqueOrThrow({ where: { id: t.businessId } })).toMatchObject({ paymentQrUrl: null, qrOnGst: false, qrOnNonGst: false });
    expect(await qrOf((await draftOf({ draft: false })).id)).toEqual([false, null]);
  });

  it("a draft gets the picture saved at the time it is issued; editing can add or take it off", async () => {
    await setQr({ qrUrl: "" });
    const made = await draftOf({ showQr: true });
    expect(await qrOf(made.id)).toEqual([true, null]);
    await setQr({ qrUrl: PNG });
    const { billNumber } = await issue(made.id);
    expect(await qrOf(made.id)).toEqual([true, PNG]);
    const edit = async (over: object) => {
      const items = (await bill(made.id)).items;
      ok(await updateBill(t.businessId, t.actor, made.id, {
        ...summaryInput(t), billNumber, items: summaryInput(t).items!.map((i) => ({ ...i, id: items[0].id })), ...over,
      } as never));
    };
    await edit({ showQr: false });
    expect(await qrOf(made.id)).toEqual([false, null]);
    await edit({ showQr: true });
    await edit({}); // an app that does not know the field leaves the choice alone
    expect(await qrOf(made.id)).toEqual([true, PNG]);
  });

  it("is in the Excel file too, except a WebP picture, which Excel cannot show", async () => {
    await setQr({ qrUrl: PNG });
    const made = await draftOf({ draft: false, showQr: true });
    const data = toBillPreviewData((await getBillDetail(t.businessId, made.id))!);
    const inExcel = (paymentQrUrl: string) => {
      const sheet = buildBillWorkbook({ ...data, letterhead: { ...data.letterhead, logoLeftUrl: null, logoRightUrl: null, signatureUrl: null, paymentQrUrl } }).worksheets[0];
      return [sheet.getImages().length, JSON.stringify(sheet.getSheetValues()).includes("Scan to pay")];
    };
    expect(inExcel(PNG)).toEqual([1, true]);
    expect(inExcel("data:image/webp;base64,UklGRg==")).toEqual([0, false]);
  });

  it("the preview shows it only when asked, and Settings refuses anything but a picture", async () => {
    await setQr({ qrUrl: PNG });
    const preview = async (q: string) =>
      (await body<{ letterhead: { paymentQrUrl?: string } }>(await previewGET(req("GET", `/x${q}`), undefined))).letterhead.paymentQrUrl;
    expect(await preview("?qr=1")).toBe(PNG);
    expect(await preview("")).toBeUndefined();
    const patch = (qrUrl: string) => qrPATCH(req("PATCH", "/x", { body: { onGst: true, onNonGst: true, qrUrl } }), undefined);
    expect((await patch(SVG)).status).toBe(422);
    expect((await patch("https://example.com/qr.png")).status).toBe(422);
    expect((await db.business.findUniqueOrThrow({ where: { id: t.businessId } })).paymentQrUrl).toBe(PNG);
    // The audit log keeps a fingerprint, never the picture.
    const audit = await db.auditLog.findMany({ where: { businessId: t.businessId, action: "business.payment_qr.update" } });
    expect(audit.length).toBeGreaterThan(0);
    expect(JSON.stringify(audit)).not.toContain(PNG);
  });
});
