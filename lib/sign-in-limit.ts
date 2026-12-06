import { createHash } from "node:crypto";
import { consumeRateLimits, peekRateLimit } from "@/lib/rate-limit-db";

// Per-account limit on failed password sign-ins. Better Auth's own limiter is
// per IP and in memory (it resets on restart and is per instance), so on its
// own it does nothing against guessing spread over many addresses. This one
// counts failures per submitted email in the database, so every process and
// every restart sees the same count.
//
// The count is per account, never global: a failure or a success on one account
// does not touch another's counter. Unknown emails count too, so a refusal does
// not tell a visitor whether an account exists. A success resets nothing; the
// fixed window just ends. The cost is that anyone can lock a known address out
// for the rest of the window by guessing wrongly 10 times; that was accepted.

export const SIGN_IN_FAILURE_LIMIT = 10;
export const SIGN_IN_FAILURE_WINDOW_MS = 15 * 60_000;

export const SIGN_IN_LOCKED_CODE = "TOO_MANY_SIGN_IN_ATTEMPTS";

/**
 * The counter key for an address. The address is normalized the way Better
 * Auth does (trimmed, lower case) and hashed, so the counter table and the logs
 * never hold an email.
 */
export function signInFailureKey(email: string): string {
  const normalized = email.trim().toLowerCase();
  return `sign-in-fail:${createHash("sha256").update(normalized).digest("hex")}`;
}

export function signInLockedMessage(retryAfterSeconds: number): string {
  const minutes = Math.max(1, Math.ceil(retryAfterSeconds / 60));
  return `Too many failed sign-in attempts for this account. Try again in ${minutes} ${minutes === 1 ? "minute" : "minutes"}.`;
}

/**
 * Whether this account may try to sign in now. Reads the counter without
 * adding to it, so a refused attempt costs nothing. Fails open: a database
 * error must not lock everyone out (the sign-in itself needs the database too).
 */
export async function checkSignInAllowed(
  email: string
): Promise<{ ok: true } | { ok: false; retryAfter: number }> {
  try {
    const decision = await peekRateLimit(
      signInFailureKey(email),
      SIGN_IN_FAILURE_LIMIT,
      SIGN_IN_FAILURE_WINDOW_MS
    );
    return decision.ok
      ? { ok: true }
      : { ok: false, retryAfter: decision.retryAfter };
  } catch (error) {
    console.error("[sign-in-limit] could not read the failure counter", error);
    return { ok: true };
  }
}

/** Counts one failed sign-in for this account. Never throws. */
export async function recordSignInFailure(email: string): Promise<void> {
  try {
    await consumeRateLimits([
      {
        key: signInFailureKey(email),
        limit: SIGN_IN_FAILURE_LIMIT,
        windowMs: SIGN_IN_FAILURE_WINDOW_MS,
      },
    ]);
  } catch (error) {
    console.error("[sign-in-limit] could not count a failed sign-in", error);
  }
}
