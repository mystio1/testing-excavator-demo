import { throttleMessage } from "@/lib/auth-throttle";
import { db } from "@/lib/db";

/**
 * The support console's password lock.
 *
 * One shared password opens every business on the platform, so three wrong tries
 * lock the WHOLE console (not just the caller's IP, which an attacker can change)
 * for one hour, and the owner is e-mailed (see the login route).
 *
 * - Every try is checked one at a time (advisory lock), so many guesses sent
 *   together can't get past the count.
 * - While locked the password is not looked at: even the right one is refused, so a
 *   lock never tells a guesser that they found it.
 * - Tries made while locked neither extend the lock nor send another e-mail.
 * - A correct password clears the count. Wrong tries older than a day no longer count.
 * - A session that is already open keeps working.
 *
 * State lives in RateLimitBucket, so it is shared by every server and survives a
 * restart: `:fail` rows are the wrong tries, and the `:lock` row's windowStart is the
 * moment the lock ends.
 */
export const SUPPORT_MAX_TRIES = 3;
export const SUPPORT_LOCK_MS = 60 * 60 * 1000;
const FAILURE_MEMORY_MS = 24 * 60 * 60 * 1000;

export const SUPPORT_FAIL_KEY = "support-console:fail";
export const SUPPORT_LOCK_KEY = "support-console:lock";

export type SupportLoginResult =
  | { outcome: "ok" }
  | { outcome: "wrong"; triesLeft: number }
  | { outcome: "locked"; retryAfterSec: number; lockedUntil: Date; justLocked: boolean };

export async function trySupportPassword(isCorrect: () => boolean): Promise<SupportLoginResult> {
  return db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${SUPPORT_LOCK_KEY}, 0))`;
    const now = Date.now();

    const lock = await tx.rateLimitBucket.findFirst({
      where: { key: SUPPORT_LOCK_KEY, windowStart: { gt: new Date(now) } },
    });
    if (lock) {
      const retryAfterSec = Math.max(1, Math.ceil((lock.windowStart.getTime() - now) / 1000));
      return { outcome: "locked", retryAfterSec, lockedUntil: lock.windowStart, justLocked: false };
    }

    if (isCorrect()) {
      await tx.rateLimitBucket.deleteMany({ where: { key: { in: [SUPPORT_FAIL_KEY, SUPPORT_LOCK_KEY] } } });
      return { outcome: "ok" };
    }

    const at = new Date(now);
    await tx.rateLimitBucket.upsert({
      where: { key_windowStart: { key: SUPPORT_FAIL_KEY, windowStart: at } },
      create: { key: SUPPORT_FAIL_KEY, windowStart: at, count: 1 },
      update: { count: { increment: 1 } },
    });
    const recent = await tx.rateLimitBucket.aggregate({
      where: { key: SUPPORT_FAIL_KEY, windowStart: { gt: new Date(now - FAILURE_MEMORY_MS) } },
      _sum: { count: true },
    });
    const failures = recent._sum.count ?? 1;
    if (failures < SUPPORT_MAX_TRIES) return { outcome: "wrong", triesLeft: SUPPORT_MAX_TRIES - failures };

    const lockedUntil = new Date(now + SUPPORT_LOCK_MS);
    await tx.rateLimitBucket.deleteMany({ where: { key: { in: [SUPPORT_FAIL_KEY, SUPPORT_LOCK_KEY] } } });
    await tx.rateLimitBucket.create({ data: { key: SUPPORT_LOCK_KEY, windowStart: lockedUntil, count: 1 } });
    return { outcome: "locked", retryAfterSec: SUPPORT_LOCK_MS / 1000, lockedUntil, justLocked: true };
  });
}

export const supportLockedMessage = (retryAfterSec: number) =>
  throttleMessage(retryAfterSec).replace("Too many attempts.", "The support console is locked after 3 wrong passwords.");
