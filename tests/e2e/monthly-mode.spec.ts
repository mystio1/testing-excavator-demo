import { expect, signIn, test } from "./fixtures";

/** Monthly Mode asks for the hour meter only when it is ended (or a month is complete), never at the start. */
test("Monthly Mode asks for the reading when it is ended, not when it starts", async ({ page, yard }) => {
  await signIn(page, yard);
  await page.goto(`/excavators/detail?id=${yard.machineId}`);
  const dialog = page.getByRole("dialog");

  await page.getByRole("button", { name: "Monthly Mode", exact: true }).click();
  await expect(dialog.getByLabel("Monthly rate (INR)")).toBeVisible();
  await expect(dialog.getByLabel(/hour meter/i)).toHaveCount(0);
  await page.waitForTimeout(400);
  await page.screenshot({ path: test.info().outputPath("start.png") });
  await dialog.getByLabel("Monthly rate (INR)").fill("90000");
  await dialog.getByRole("button", { name: "Start Monthly Mode" }).click();

  await page.getByRole("button", { name: "Monthly Mode active" }).click();
  await expect(page.getByText("Month-end Hour Meter")).toHaveCount(0);
  await expect(dialog).toContainText("Hour meter at the start: 1,200");
  await expect(dialog.getByLabel(/hour meter/i)).toHaveCount(0);
  await page.waitForTimeout(400);
  await page.screenshot({ path: test.info().outputPath("active.png") });
  await dialog.getByRole("button", { name: "End Monthly Mode" }).click();

  await expect(page.getByText("Month-end Hour Meter")).toBeVisible();
  await expect(page.getByLabel("Previous reading")).toHaveValue("1200");
  await page.getByLabel("Hour meter reading now").fill("1208");
  await page.screenshot({ path: test.info().outputPath("ended.png") });
  await page.getByRole("button", { name: "Save Reading" }).click();
  await expect(page.getByLabel("Hour meter reading now")).toHaveCount(0);
  await expect(page.getByText(/^Entered by/)).toBeVisible();
});
