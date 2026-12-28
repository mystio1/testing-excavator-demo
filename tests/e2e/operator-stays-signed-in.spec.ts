import bcrypt from "bcryptjs";
import { expect, test, withDb } from "./fixtures";

/** An operator stays logged in until they log out themselves. */
const PIN = "4826";
const DAY = 24 * 60 * 60;

test("an operator stays logged in, lands on their own page, and only leaves by choice", async ({ page, context, yard }) => {
  const mobile = `9${String(Date.now()).slice(-9)}`;
  const pinHash = await bcrypt.hash(PIN, 10);
  await withDb((c) =>
    c.query(`UPDATE "Operator" SET "mobile" = $2, "pinHash" = $3, "canLogin" = true WHERE "id" = $1`, [yard.operatorId, mobile, pinHash]),
  );
  await page.goto("/operator-login");
  await page.getByLabel("Mobile Number").fill(mobile);
  await page.getByLabel("PIN").fill(PIN);
  await page.getByRole("button", { name: "Log In" }).click();
  await expect(page.getByRole("heading", { name: yard.machineName })).toBeVisible({ timeout: 30_000 });

  // The login lasts as long as a browser allows, not 30 days.
  const daysLeft = async () => {
    const session = (await context.cookies()).find((c) => c.name.endsWith("authjs.session-token"));
    return session ? (session.expires - Date.now() / 1000) / DAY : 0;
  };
  await expect.poll(daysLeft).toBeGreaterThan(398);

  // Opening the app (its home address) goes to the operator's page, not a login screen.
  await page.goto("/");
  await expect(page).toHaveURL(/\/operator$/);
  await expect(page.getByRole("heading", { name: yard.machineName })).toBeVisible();

  // A stray tap on Log out changes nothing.
  page.once("dialog", (d) => void d.dismiss());
  await page.getByRole("button", { name: "Log out" }).click();
  await page.reload();
  await expect(page.getByRole("heading", { name: yard.machineName })).toBeVisible();

  // Choosing to log out does, and it stays that way.
  page.once("dialog", (d) => void d.accept());
  await page.getByRole("button", { name: "Log out" }).click();
  await expect(page).toHaveURL(/\/operator-login$/);
  expect(await daysLeft()).toBe(0);
  await page.goto("/");
  await expect(page).toHaveURL(/\/login$/);
});
