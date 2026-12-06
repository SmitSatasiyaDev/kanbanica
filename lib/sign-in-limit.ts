import { createHash } from "node:crypto";
import { consumeRateLimits, refundRateLimit } from "@/lib/rate-limit-db";

// Limits on failed password sign-ins. Better Auth's own limiter is per IP and
// in memory (it resets on restart and is per instance), so on its own it does
// nothing against guessing spread over many addresses. These count in the
// database, so every process and every restart sees the same counts. Two
// buckets per attempt, and an attempt is refused when either is full:
//
//   - account + client address: 10 per 15 minutes. One address can lock itself
//     out of an account, but nobody else, so a single attacker cannot keep a
//     known address locked out for everyone.
//   - the account across all addresses: 100 per 15 minutes. A guess spread over
//     many addresses is capped here.
//
// A slot is taken BEFORE the password is checked (one atomic upsert), so a burst
// of parallel guesses cannot all pass a check that has not counted anyone yet.
// The slot is given back when the attempt turns out not to be a failed guess (a
// success, a correct password refused for another reason, a malformed request)
// and when the attempt was refused. Only a 401 keeps its slot.
//
// Unknown emails count the same, so a refusal does not tell a visitor whether
// an account exists. A success resets nothing; the fixed window just ends.
// Neither key holds an address: the email and the IP are hashed.
//
// To let a locked-out person in before the window ends, an admin deletes the
// counters (docs/authentication.md has the SQL): the account key clears every
// address, the address key clears one.

export const SIGN_IN_IP_FAILURE_LIMIT = 10;
export const SIGN_IN_ACCOUNT_FAILURE_LIMIT = 100;
export const SIGN_IN_FAILURE_WINDOW_MS = 15 * 60_000;

export const SIGN_IN_LOCKED_CODE = "TOO_MANY_SIGN_IN_ATTEMPTS";

const sha256 = (text: string) =>
  createHash("sha256").update(text).digest("hex");

// Normalized the way Better Auth does it (trimmed, lower case).
const normalize = (email: string) => email.trim().toLowerCase();

/** Counter key for an account across every client address. */
export function signInAccountKey(email: string): string {
  return `sign-in-fail:${sha256(normalize(email))}`;
}

/** Counter key for an account from one client address. */
export function signInIpKey(email: string, ip: string): string {
  return `sign-in-fail-ip:${sha256(`${normalize(email)}\n${ip}`)}`;
}

export function signInLockedMessage(retryAfterSeconds: number): string {
  const minutes = Math.max(1, Math.ceil(retryAfterSeconds / 60));
  return `Too many failed sign-in attempts for this account. Try again in ${minutes} ${minutes === 1 ? "minute" : "minutes"}.`;
}

/** What `reserveSignInAttempt` took, to give back with `releaseSignInAttempt`. */
export type SignInSlot = { reservedAt: number };

function refundTargets(email: string, ip: string) {
  return [
    { key: signInIpKey(email, ip), windowMs: SIGN_IN_FAILURE_WINDOW_MS },
    { key: signInAccountKey(email), windowMs: SIGN_IN_FAILURE_WINDOW_MS },
  ];
}

/**
 * Takes one slot on both buckets, atomically, before the password is checked.
 * Refused when either bucket is full (the slot is given back at once, so a
 * refused attempt costs nothing). Fails open: a database error must not lock
 * everyone out (the sign-in itself needs the database too); the slot is then
 * `null` and there is nothing to give back.
 */
export async function reserveSignInAttempt(
  email: string,
  ip: string
): Promise<
  { ok: true; slot: SignInSlot | null } | { ok: false; retryAfter: number }
> {
  const reservedAt = Date.now();
  try {
    const decisions = await consumeRateLimits(
      [
        {
          key: signInIpKey(email, ip),
          limit: SIGN_IN_IP_FAILURE_LIMIT,
          windowMs: SIGN_IN_FAILURE_WINDOW_MS,
        },
        {
          key: signInAccountKey(email),
          limit: SIGN_IN_ACCOUNT_FAILURE_LIMIT,
          windowMs: SIGN_IN_FAILURE_WINDOW_MS,
        },
      ],
      reservedAt
    );
    if (decisions.every((d) => d.ok)) {
      return { ok: true, slot: { reservedAt } };
    }
    await releaseSignInAttempt(email, ip, { reservedAt });
    return {
      ok: false,
      retryAfter: Math.max(...decisions.map((d) => d.retryAfter)),
    };
  } catch (error) {
    console.error("[sign-in-limit] could not take a sign-in slot", error);
    return { ok: true, slot: null };
  }
}

/**
 * Gives back a slot taken by `reserveSignInAttempt`, in the window it was taken
 * in. Does nothing for a `null` slot. Never throws: a slot that cannot be given
 * back only makes the limit a little stricter until the window ends.
 */
export async function releaseSignInAttempt(
  email: string,
  ip: string,
  slot: SignInSlot | null
): Promise<void> {
  if (!slot) {
    return;
  }
  try {
    await refundRateLimit(refundTargets(email, ip), slot.reservedAt);
  } catch (error) {
    console.error("[sign-in-limit] could not give back a sign-in slot", error);
  }
}
