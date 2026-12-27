import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as loginPOST } from "@/app/api/support/login/route";
import { db } from "@/lib/db";
import { SUPPORT_FAIL_KEY, SUPPORT_LOCK_KEY, SUPPORT_LOCK_MS, trySupportPassword } from "@/lib/support-lock";
import { hashSupportToken, verifySupportToken } from "@/lib/supportTokens";
import { fakeRequest } from "../helpers/tenant";

const PASSWORD = "support-password-for-tests";
const saved = {
  password: process.env.SUPPORT_ACCESS_PASSWORD,
  key: process.env.RESEND_API_KEY,
  from: process.env.RESEND_FROM_EMAIL,
};
/** Every e-mail the app tried to send (nothing leaves the machine). */
const mails: { from: string; to: string; subject: string; text: string; html: string }[] = [];
let mailStatus = 200;
const fetchMock = vi.fn(async (_url: unknown, init?: RequestInit) => {
  mails.push(JSON.parse(String(init?.body)));
  return new Response("{}", { status: mailStatus });
});
vi.stubGlobal("fetch", fetchMock);

const clear = () => db.rateLimitBucket.deleteMany({ where: { key: { in: [SUPPORT_FAIL_KEY, SUPPORT_LOCK_KEY] } } });
const login = async (password: string, ip = "203.0.113.50", agent = "TestPhone/1.0") => {
  const res = await loginPOST(
    fakeRequest("https://app.example.test/api/support/login", {
      body: { password },
      headers: { "x-forwarded-for": `6.6.6.6, ${ip}`, "user-agent": agent },
    }),
    undefined,
  );
  return { status: res.status, retryAfter: Number(res.headers.get("Retry-After")), body: await res.json() };
};
const lockRow = () => db.rateLimitBucket.findFirst({ where: { key: SUPPORT_LOCK_KEY } });
const endLock = async () => {
  const row = (await lockRow())!;
  await db.rateLimitBucket.update({
    where: { key_windowStart: { key: row.key, windowStart: row.windowStart } },
    data: { windowStart: new Date(Date.now() - 1) },
  });
};

beforeEach(async () => {
  await clear();
  mails.length = 0;
  mailStatus = 200;
  process.env.SUPPORT_ACCESS_PASSWORD = PASSWORD;
  process.env.RESEND_API_KEY = "test-key";
  process.env.RESEND_FROM_EMAIL = "alerts@example.test";
});
afterAll(async () => {
  await clear();
  vi.unstubAllGlobals();
  for (const [name, value] of [
    ["SUPPORT_ACCESS_PASSWORD", saved.password],
    ["RESEND_API_KEY", saved.key],
    ["RESEND_FROM_EMAIL", saved.from],
  ] as const) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
});

describe("support console lock", () => {
  it("counts down, then the third wrong password locks the whole console for one hour", async () => {
    expect(await login("a")).toMatchObject({ status: 401, body: { error: expect.stringContaining("2 tries left") } });
    // A different address does not get its own three tries.
    expect(await login("b", "198.51.100.7")).toMatchObject({ status: 401, body: { error: expect.stringContaining("1 try left") } });
    const before = Date.now();
    const third = await login("c", "192.0.2.77");
    expect(third).toMatchObject({ status: 429, retryAfter: 3600, body: { code: "RATE_LIMITED" } });
    expect(third.body.error).toMatch(/locked after 3 wrong passwords.*60 minutes/);
    const until = (await lockRow())!.windowStart.getTime();
    expect(until - before).toBeGreaterThanOrEqual(SUPPORT_LOCK_MS);
    expect(until - Date.now()).toBeLessThanOrEqual(SUPPORT_LOCK_MS);
  });

  it("refuses even the right password while locked, from anywhere, without making the lock longer", async () => {
    for (const p of ["a", "b", "c"]) await login(p);
    const until = (await lockRow())!.windowStart;
    const sessions = await db.supportSession.count();
    for (const ip of ["203.0.113.50", "198.51.100.8"]) expect((await login(PASSWORD, ip)).status).toBe(429);
    await login("d");
    expect((await lockRow())!.windowStart).toEqual(until);
    expect(await db.supportSession.count()).toBe(sessions);
  });

  it("opens again when the hour is over, with three fresh tries", async () => {
    for (const p of ["a", "b", "c"]) await login(p);
    await endLock();
    expect((await login("x")).body.error).toContain("2 tries left");
    const ok = await login(PASSWORD);
    expect(ok.status).toBe(200);
    await db.supportSession.deleteMany({ where: { tokenHash: hashSupportToken(ok.body.token) } });
  });

  it("a correct password clears the count, and an old wrong try is forgotten after a day", async () => {
    await login("a");
    await login("b");
    const ok = await login(PASSWORD);
    expect(ok.status).toBe(200);
    expect((await login("c")).body.error).toContain("2 tries left");
    await db.rateLimitBucket.updateMany({
      where: { key: SUPPORT_FAIL_KEY },
      data: { windowStart: new Date(Date.now() - 25 * 60 * 60 * 1000) },
    });
    expect((await login("d")).body.error).toContain("2 tries left");
    // Someone already signed in is not thrown out by another person's wrong tries.
    await login("e");
    expect((await login("f")).status).toBe(429);
    expect(await verifySupportToken(ok.body.token)).toBe(true);
    await db.supportSession.deleteMany({ where: { tokenHash: hashSupportToken(ok.body.token) } });
  });

  it("guesses sent all at once still get only three looks at the password", async () => {
    const isCorrect = vi.fn(() => false);
    const results = [];
    for (let i = 0; i < 4; i++) results.push(...(await Promise.all(Array.from({ length: 4 }, () => trySupportPassword(isCorrect)))));
    expect(isCorrect).toHaveBeenCalledTimes(3);
    expect(results.filter((r) => r.outcome === "locked" && r.justLocked)).toHaveLength(1);
    expect(results.filter((r) => r.outcome === "wrong")).toHaveLength(2);
  });

  it("e-mails TrackMarg once per lock, with the caller's text made harmless", async () => {
    await login("a");
    await login("b");
    expect(mails).toHaveLength(0);
    await login("c", "192.0.2.99", "<img src=x onerror=alert(1)>");
    await vi.waitFor(() => expect(mails).toHaveLength(1));
    await login("d");
    await login(PASSWORD);
    await new Promise((r) => setTimeout(r, 100));
    expect(mails).toHaveLength(1);
    const [mail] = mails;
    expect(mail.to.toLowerCase()).toBe("trackmarg@gmail.com");
    expect(mail.text).toContain("192.0.2.99");
    expect(mail.text).toContain("India time");
    expect(mail.html).toContain("&lt;img");
    expect(mail.html).not.toContain("<img");
    expect(JSON.stringify(mail)).not.toContain(PASSWORD);
  });

  it("still locks when the e-mail can't be sent or isn't set up", async () => {
    mailStatus = 500;
    for (const p of ["a", "b"]) await login(p);
    expect((await login("c")).status).toBe(429);
    await vi.waitFor(() => expect(mails).toHaveLength(1));
    await clear();
    delete process.env.RESEND_API_KEY;
    for (const p of ["a", "b"]) await login(p);
    expect((await login("c")).status).toBe(429);
    expect((await login(PASSWORD)).status).toBe(429);
  });
});
