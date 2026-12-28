import { beforeEach, describe, expect, it, vi } from "vitest";
import { decode, encode } from "@auth/core/jwt";

type Set = { name: string; value: string; options: Record<string, unknown> };
const jar = vi.hoisted(() => ({ values: {} as Record<string, string>, set: [] as Set[] }));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => (name in jar.values ? { name, value: jar.values[name] } : undefined),
    set: (name: string, value: string, options: Record<string, unknown>) => jar.set.push({ name, value, options }),
  }),
}));
// The real encode/decode, by the path vitest can load.
vi.mock("next-auth/jwt", () => import("@auth/core/jwt"));

import { keepOperatorSignedIn, OPERATOR_SESSION_MAX_AGE } from "@/lib/operator-session";

const DAY = 24 * 60 * 60;
const HTTPS = "__Secure-authjs.session-token";
const HTTP = "authjs.session-token";
const secret = process.env.AUTH_SECRET!;
const operator = { sub: "op-1", businessId: "b-1", role: "OPERATOR", tokenVersion: 7 };
const cookie = (claims: Record<string, unknown>, daysLeft: number, salt = HTTPS, key = secret) =>
  encode({ token: claims, secret: key, salt, maxAge: daysLeft * DAY });

beforeEach(() => {
  jar.values = {};
  jar.set = [];
  vi.unstubAllEnvs();
});

describe("keepOperatorSignedIn", () => {
  it("extends a login about to end to the full 400 days, as the same login", async () => {
    jar.values[HTTPS] = await cookie(operator, 1);
    await keepOperatorSignedIn("op-1");
    expect(jar.set).toHaveLength(1);
    expect(jar.set[0]).toMatchObject({ name: HTTPS, options: { httpOnly: true, secure: true, path: "/", maxAge: 400 * DAY } });
    const token = await decode({ token: jar.set[0].value, secret, salt: HTTPS });
    // tokenVersion is carried over, so a PIN change still ends it.
    expect(token).toMatchObject(operator);
    expect(token!.exp! - Date.now() / 1000).toBeGreaterThan(OPERATOR_SESSION_MAX_AGE - 60);
  });

  it("extends a fresh 30-day login straight away, then at most once a day", async () => {
    jar.values[HTTPS] = await cookie(operator, 30);
    await keepOperatorSignedIn("op-1");
    expect(jar.set).toHaveLength(1);
    jar.values[HTTPS] = jar.set[0].value;
    await keepOperatorSignedIn("op-1");
    expect(jar.set).toHaveLength(1);
    jar.values[HTTPS] = await cookie(operator, 398);
    await keepOperatorSignedIn("op-1");
    expect(jar.set).toHaveLength(2);
  });

  it("uses the cookie the Android app can send in production, and a plain one on local http", async () => {
    vi.stubEnv("NODE_ENV", "production");
    jar.values[HTTPS] = await cookie(operator, 30);
    await keepOperatorSignedIn("op-1");
    expect(jar.set[0].options).toMatchObject({ sameSite: "none", secure: true });
    vi.stubEnv("NODE_ENV", "development");
    jar.values = { [HTTP]: await cookie(operator, 30, HTTP) };
    await keepOperatorSignedIn("op-1");
    expect(jar.set[1]).toMatchObject({ name: HTTP, options: { sameSite: "lax", secure: false } });
  });

  it("never extends an owner, another operator, an ended login or a forged one", async () => {
    for (const value of [
      await cookie({ ...operator, role: "OWNER" }, 5),
      await cookie({ ...operator, sub: "op-2" }, 5),
      await cookie(operator, -1),
      await cookie(operator, 5, HTTPS, "attacker-secret-attacker-secret-0123456789"),
      "not-a-token",
    ]) {
      jar.values[HTTPS] = value;
      await keepOperatorSignedIn("op-1");
    }
    jar.values = {};
    await keepOperatorSignedIn("op-1");
    expect(jar.set).toEqual([]);
  });

  it("moves a login to the new secret during a secret change, so the change does not log operators out", async () => {
    const next = "new-secret-new-secret-new-secret-9876543210";
    jar.values[HTTPS] = await cookie(operator, 30);
    vi.stubEnv("AUTH_SECRET_PREVIOUS", secret);
    vi.stubEnv("AUTH_SECRET", next);
    await keepOperatorSignedIn("op-1");
    expect(await decode({ token: jar.set[0].value, secret: next, salt: HTTPS })).toMatchObject(operator);
  });
});
