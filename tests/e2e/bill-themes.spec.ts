import { readFileSync } from "node:fs";
import { BILL_THEMES } from "@/lib/bill-themes";
import { expect, signIn, test, withDb } from "./fixtures";

/**
 * A real PDF of one long bill in every theme, made by the app's own Share button. Only a browser can
 * prove this: pages are split by measuring the laid-out bill.
 */
test("every theme downloads as a PDF, split into pages", async ({ page, yard }) => {
  test.setTimeout(240_000);
  await withDb((c) => c.query(`UPDATE "Business" SET "plan" = 'premium' WHERE "id" = $1`, [yard.businessId]));
  // The phone's share sheet can't be driven; without it the app downloads the file.
  await page.addInitScript(() => Object.defineProperty(navigator, "canShare", { value: () => false }));
  page.on("popup", (p) => void p.close().catch(() => {}));
  await signIn(page, yard);

  const api = (path: string, method: string, data?: unknown) => page.request.fetch(path, { method, data, headers: { origin: new URL(page.url()).origin } });
  const created = await api("/api/bills/summary", "POST", {
    customerId: yard.customerId,
    billDate: "2026-10-08",
    billType: "NON_GST",
    items: [{ excavatorId: yard.machineId, siteName: "रिंग रोड, नाशिक", attachment: "Bucket", fromDate: "2026-10-01", toDate: "2026-10-01", hours: 8, ratePerHour: 1500 }],
    customItems: Array.from({ length: 45 }, (_, i) => ({ description: `Extra item ${i + 1}`, qty: 1, unit: "trip", rate: 100 })),
  });
  expect(created.ok(), await created.text()).toBe(true);
  const id = (await created.json()).bill.id as string;
  try {
    for (const theme of BILL_THEMES) {
      const saved = await api(`/api/bills/${id}/branding`, "PATCH", { branding: { themeId: theme.id } });
      expect(saved.ok(), theme.id).toBe(true);
      await page.goto(`/bills/detail?id=${id}`);
      await page.locator(`.bt-${theme.id}`).first().waitFor();
      const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: /Share/ }).click()]);
      const pdf = readFileSync(await download.path()).toString("latin1");
      expect(pdf.startsWith("%PDF-"), theme.id).toBe(true);
      const pages = pdf.match(/\/Type\s*\/Page\b/g)?.length ?? 0;
      // The thermal slip is one long page; 46 rows never fit on one A4 page.
      if (theme.id === "slip") expect(pages).toBe(1);
      else expect(pages, theme.id).toBeGreaterThan(1);
    }
  } finally {
    await api(`/api/bills/${id}`, "DELETE");
    // The yard's own clean-up does not know about bills.
    await withDb(async (c) => {
      for (const table of ["BillNumberSequence", "IdempotencyKey", "TaxRate"]) await c.query(`DELETE FROM "${table}" WHERE "businessId" = $1`, [yard.businessId]);
    });
  }
});
