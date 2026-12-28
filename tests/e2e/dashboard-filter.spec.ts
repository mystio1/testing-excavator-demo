import { expect, signIn, test, withDb } from "./fixtures";

/** Choosing dates on Home changes the figures, the charts and the activity, and survives a reload. */
test("the Home date filter changes everything below it", async ({ page, yard }) => {
  const id = yard.businessId;
  try {
    await withDb((c) =>
      c.query(
        `INSERT INTO "Bill" ("id","businessId","billNumber","billType","customerId","billDate","subtotal","totalAmount","letterhead","updatedAt")
         VALUES ($1,$2,'OLD-1','NON_GST',$3,'2025-09-15',4321,4321,'{}',NOW())`,
        [`bill-${id}`, id, yard.customerId],
      ),
    );
    await signIn(page, yard);
    const cards = page.locator('[data-agent-id="dashboard-cards"]');
    await expect(page.getByText("All-time pending: ₹4,321")).toBeVisible();
    await expect(cards).not.toContainText("₹4,321");
    await expect(page.getByText("No activity in these dates.")).toBeVisible();

    await page.getByRole("button", { name: /^Date range/ }).click();
    await page.getByLabel("From", { exact: true }).fill("2025-09-01");
    await page.getByLabel("To", { exact: true }).fill("2025-09-30");
    await page.getByRole("button", { name: "Apply" }).click();

    const shown = async () => {
      await expect(cards.getByText("₹4,321")).toHaveCount(2); // Total and Pending; a bill is not revenue
      await expect(page.getByText("Revenue — 1 Sep 25 – 30 Sep 25")).toBeVisible();
      await expect(page.getByText("Bill OLD-1 generated for Shree Constructions")).toBeVisible();
    };
    await shown();
    await page.reload();
    await shown();
    const chart = page.locator('[data-slot="card"]', { hasText: "Revenue — 1 Sep 25" });
    await chart.scrollIntoViewIfNeeded();
    await expect(chart.locator(".recharts-area-curve")).toBeAttached(); // flat: no work in these dates
    await page.waitForTimeout(2_500); // the charts draw themselves in
    await chart.screenshot({ path: test.info().outputPath("chart.png") });
    await page.screenshot({ path: test.info().outputPath("september.png"), fullPage: true });

    await page.getByRole("button", { name: "Total Amount detail" }).click();
    const detail = page.getByRole("dialog");
    await expect(detail).toContainText("Total Amount — 1 Sep 25 – 30 Sep 25");
    await expect(detail).toContainText("Bills made (1)₹4,321");
    await expect(detail).toContainText("Paid on these bills₹0");
    await expect(detail).toContainText("Pending Amount₹4,321");
    await page.waitForTimeout(400); // let it finish opening
    await page.screenshot({ path: test.info().outputPath("total-detail.png") });
    await page.keyboard.press("Escape");
    await expect(detail).toHaveCount(0);

    await page.getByRole("button", { name: "Revenue detail" }).click();
    await expect(detail).toContainText("Revenue — 1 Sep 25 – 30 Sep 25");
    await expect(detail).toContainText("Work done (hours × set rate)");
    await expect(detail).toContainText("− Diesel₹0");
    await expect(detail).not.toContainText("₹4,321");
    await page.waitForTimeout(400);
    await page.screenshot({ path: test.info().outputPath("revenue-detail.png") });
    await page.keyboard.press("Escape");
    await expect(detail).toHaveCount(0);

    await page.getByRole("button", { name: "Pending Amount detail" }).click();
    await expect(detail).toContainText("Not paid on bills₹4,321");
    await expect(detail).toContainText("Pending Amount₹4,321");
    await expect(detail).toContainText(/Who has to pay \(bills\)Shree Constructions.*₹4,321/);
    await expect(detail.getByRole("link", { name: /Site Analysis/ })).toHaveAttribute("href", /\/site-analysis/);
    await page.waitForTimeout(400);
    await page.screenshot({ path: test.info().outputPath("pending-detail.png") });
    await page.keyboard.press("Escape");
    await expect(detail).toHaveCount(0);

    await expect(page.getByText("Share of the Total Amount, 1 Sep 25 – 30 Sep 25")).toBeVisible();
    await expect(chart.locator(".recharts-surface").first()).toContainText("₹");
    await page.getByRole("button", { name: "Collection Summary detail" }).click();
    await expect(detail.getByRole("row", { name: /Shree Constructions/ })).toHaveText(/Shree Constructions.*₹0₹4,321/);
    await expect(detail.getByRole("columnheader")).toHaveText(["Name", "Received", "Remaining"]);
    await page.waitForTimeout(400);
    await page.screenshot({ path: test.info().outputPath("collection-detail.png") });
    await page.keyboard.press("Escape");
    await expect(detail).toHaveCount(0);
    await page.locator('[data-slot="card"]', { hasText: "Collection Summary" }).screenshot({ path: test.info().outputPath("collection-card.png") });
    await cards.scrollIntoViewIfNeeded();
    await cards.screenshot({ path: test.info().outputPath("cards.png") });

    // A broken link falls back to this month instead of loading for ever.
    await page.goto("/dashboard?from=2025-09-30&to=2025-09-01");
    await expect(page.getByText("Revenue — This Month")).toBeVisible();
  } finally {
    await withDb((c) => c.query(`DELETE FROM "Bill" WHERE "businessId" = $1`, [id]));
  }
});

test("a tool added to a site's rates can be chosen for work", async ({ page, yard }) => {
  await page.setViewportSize({ width: 360, height: 760 });
  await signIn(page, yard);
  const siteId = `site-${yard.businessId}`;
  await withDb((c) => c.query(`INSERT INTO "Site" ("id","businessId","name","customerId","bucketRate") VALUES ($1,$2,'Tool Site',$3,1200)`, [siteId, yard.businessId, yard.customerId]));
  await page.goto(`/site-analysis/detail?id=${siteId}`);
  await page.getByRole("button", { name: "Add Tool" }).click();
  const tool = page.getByLabel("Tool Name");
  await expect(tool).toBeFocused();
  const box = await tool.boundingBox();
  expect(box!.y + box!.height).toBeLessThan(680); // above the phone's bottom bar
  await tool.fill("Rock Cutter");
  await page.getByLabel("Rate of Rock Cutter (₹/hour)").fill("2100");
  await page.screenshot({ path: test.info().outputPath("add-tool.png") });
  await page.getByRole("button", { name: "Save Rates" }).click();
  await expect(page.getByText("Rock Cutter Rate", { exact: true })).toBeVisible();
  await expect(page.getByText("₹2,100/hour")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  await page.screenshot({ path: test.info().outputPath("rates.png") });
  await page.goto(`/excavators/detail?id=${yard.machineId}`);
  await page.getByRole("button", { name: "Start New Work" }).click();
  await expect(page.getByRole("dialog").getByRole("button", { name: "Rock Cutter" })).toBeVisible();
  await page.screenshot({ path: test.info().outputPath("picker.png") });
});
