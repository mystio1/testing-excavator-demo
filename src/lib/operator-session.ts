import { cookies } from "next/headers";
import { decode, encode } from "next-auth/jwt";
import { authSecrets } from "@/lib/auth-secrets";

const DAY = 24 * 60 * 60;

/** The longest a browser will keep any cookie (Chrome and Android cut anything longer to 400 days). */
export const OPERATOR_SESSION_MAX_AGE = 400 * DAY;

/** Auth.js uses the first name over https, the second over plain http (local development). */
const COOKIE_NAMES = ["__Secure-authjs.session-token", "authjs.session-token"] as const;

/**
 * Keeps an operator logged in until they log out themselves.
 *
 * Reading a session with auth() never extends it, so a login used to end 30 days after sign-in even for an
 * operator who used the app every day. The operator's app calls this on every open (/api/operator/layout): at
 * most once a day it re-issues the same login with a full 400 days ahead of it. Logins made before this
 * existed are extended the same way, without signing in again.
 *
 * It only makes the login LAST; it never makes one valid. getValidOperatorSession still checks the account on
 * every request, so a changed PIN, a disabled login or an archived operator ends it at once. Call it only
 * after that check has passed.
 */
export async function keepOperatorSignedIn(operatorId: string): Promise<void> {
  const secret = authSecrets();
  if (!secret) return;
  const jar = await cookies();
  for (const name of COOKIE_NAMES) {
    const value = jar.get(name)?.value;
    if (!value) continue;
    const token = await decode({ token: value, secret, salt: name }).catch(() => null);
    // Owner logins (and support sessions, which are owner logins) keep their 30 days.
    if (!token || token.role !== "OPERATOR" || token.sub !== operatorId) continue;
    const secondsLeft = (token.exp ?? 0) - Math.floor(Date.now() / 1000);
    if (secondsLeft > OPERATOR_SESSION_MAX_AGE - DAY) continue;

    const secure = name.startsWith("__Secure-");
    jar.set(name, await encode({ token, secret, salt: name, maxAge: OPERATOR_SESSION_MAX_AGE }), {
      httpOnly: true,
      path: "/",
      secure,
      // The same as src/lib/auth.ts: the Android app calls the API from another origin in production.
      sameSite: secure && process.env.NODE_ENV === "production" ? "none" : "lax",
      maxAge: OPERATOR_SESSION_MAX_AGE,
    });
  }
}
