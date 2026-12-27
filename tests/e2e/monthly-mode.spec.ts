import { businessDay } from "@/lib/monthly";
import { expect, signIn, test } from "./fixtures";

/** Monthly Mode asks for the hour meter only when it is closed (or a month is complete), never at the start. */
test("Monthly Mode stays on until it is closed, asks for the reading then, and can be resumed", async ({ page, yard }) => {
  await signIn(page, yard);
  await page.goto(`/excavators/detail?id=${yard.machineId}`);
  const dialog = page.getByRole("dialog");

  await page.getByRole("button", { name: "Monthly Mode", exact: true }).click();
  await expect(dialog.getByLabel("Monthly rate (INR)")).toBeVisible();
  await expect(dialog.getByRole("spinbutton", { name: /hour meter/i })).toHaveCount(0);
  await page.waitForTimeout(400);
  await page.screenshot({ path: test.info().outputPath("start.png") });
  await dialog.getByLabel("Monthly rate (INR)").fill("90000");
  await dialog.getByRole("button", { name: "Start Monthly Mode" }).click();

  await page.getByRole("button", { name: "Monthly Mode active" }).click();
  await expect(page.getByText("Month-end Hour Meter")).toHaveCount(0);
  await expect(dialog).toContainText("Hour meter at the start: 1,200");
  await expect(dialog.getByRole("spinbutton", { name: /hour meter/i })).toHaveCount(0);
  await page.waitForTimeout(400);
  await page.screenshot({ path: test.info().outputPath("active.png") });
  // Closing takes two steps, with today filled in.
  await expect(dialog.getByRole("checkbox", { name: /Ask for the hour meter/ })).toBeChecked();
  await dialog.getByRole("button", { name: "Close Monthly Mode" }).click();
  await expect(dialog.getByLabel("Closing date")).toHaveValue(businessDay());
  await expect(dialog.getByLabel("Closing date")).toBeEditable();
  await page.waitForTimeout(400);
  await page.screenshot({ path: test.info().outputPath("close.png") });
  await dialog.getByRole("button", { name: "Keep it on" }).click();
  await dialog.getByRole("button", { name: "Close Monthly Mode" }).click();
  await dialog.getByRole("button", { name: "Yes, close" }).click();

  await expect(page.getByText("Month-end Hour Meter")).toBeVisible();
  await expect(page.getByLabel("Previous reading")).toHaveValue("1200");
  await page.getByLabel("Hour meter reading now").fill("1208");
  await page.screenshot({ path: test.info().outputPath("ended.png") });
  await page.getByRole("button", { name: "Save Reading" }).click();
  await expect(page.getByLabel("Hour meter reading now")).toHaveCount(0);
  await expect(page.getByText(/^Entered by/)).toBeVisible();

  // Closed by mistake: resume from the day it was closed.
  await page.getByRole("button", { name: "Monthly Mode", exact: true }).click();
  await expect(dialog.getByLabel("Resume from")).toHaveValue(businessDay());
  await expect(dialog.getByLabel("Resume from")).toBeEditable();
  await page.waitForTimeout(400);
  await page.screenshot({ path: test.info().outputPath("resume.png") });
  await dialog.getByRole("button", { name: "Resume Monthly Mode" }).click();
  await page.getByRole("button", { name: "Monthly Mode active" }).click();
  await expect(page.getByText(/^Entered by/)).toHaveCount(0);

  // The monthly reading can be switched off for this machine, and stays off.
  await dialog.getByRole("checkbox", { name: /Ask for the hour meter/ }).uncheck();
  await dialog.getByRole("button", { name: "Save changes" }).click();
  await expect(dialog).toHaveCount(0);
  await page.reload();
  await page.getByRole("button", { name: "Monthly Mode active" }).click();
  await expect(dialog.getByRole("checkbox", { name: /Ask for the hour meter/ })).not.toBeChecked();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);

  // The History tab lists the period as ongoing; its dates and rent can be edited there.
  await page.getByRole("tab", { name: "History" }).click();
  await expect(page.getByText("Ongoing")).toBeVisible();
  await expect(page.getByText("₹90,000 / month")).toBeVisible();
  await page.getByText("₹90,000 / month").evaluate((e) => e.scrollIntoView({ block: "center" })); // clear of the bottom menu
  await page.screenshot({ path: test.info().outputPath("history.png") });
  await page.getByRole("button", { name: /^Edit Monthly Mode from/ }).click();
  const earlier = new Date(Date.parse(businessDay()) - 3 * 86_400_000);
  await dialog.getByLabel("Start date").fill(earlier.toISOString().slice(0, 10));
  await dialog.getByLabel("Monthly rate (INR)").fill("60000");
  await page.waitForTimeout(400);
  await page.screenshot({ path: test.info().outputPath("history-edit.png") });
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByText("₹60,000 / month")).toBeVisible();
  await expect(page.getByText(earlier.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }))).toBeVisible();
});
