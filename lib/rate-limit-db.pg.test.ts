import { eq, inArray, like, or } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { rateLimitCounter } from "@/db/schema";
import { db, dbClient } from "@/lib/db";
import {
  consumeRateLimits,
  refundRateLimit,
  windowStartFor,
} from "@/lib/rate-limit-db";
import {
  releaseSignInAttempt,
  reserveSignInAttempt,
  signInAccountKey,
  signInIpKey,
} from "@/lib/sign-in-limit";

// The mocked tests stand in for the counter upsert and the refund with plain
// code. This runs the real SQL: the upsert is one atomic statement, so a burst
// of parallel callers gets exactly `limit` slots, and the refund takes one off
// without going below zero or touching another counter.
// Off by default: set RATE_LIMIT_PG_TEST=1 and DATABASE_URL to a scratch
// database with the migrations applied. DATABASE_URL must be set explicitly:
// lib/env.ts falls back to the developer's dev database when it is unset, and
// this test must never write there. It writes counters under the "rlpg-"
// prefix and the sign-in keys of "rlpg-*" addresses, and deletes them afterwards.
const enabled =
  process.env.RATE_LIMIT_PG_TEST === "1" && Boolean(process.env.DATABASE_URL);

const EMAIL = "rlpg-victim@example.test";
const IP = "203.0.113.50";
const MINUTE = 60_000;
const STRESS_IPS = Array.from({ length: 12 }, (_, i) => `203.0.113.${100 + i}`);

async function cleanup() {
  await db
    .delete(rateLimitCounter)
    .where(
      or(
        like(rateLimitCounter.key, "rlpg-%"),
        inArray(rateLimitCounter.key, [
          signInAccountKey(EMAIL),
          signInIpKey(EMAIL, IP),
          ...STRESS_IPS.map((ip) => signInIpKey(EMAIL, ip)),
        ])
      )
    );
}

async function countOf(key: string): Promise<number | undefined> {
  const [row] = await db
    .select({ count: rateLimitCounter.count })
    .from(rateLimitCounter)
    .where(eq(rateLimitCounter.key, key));
  return row?.count;
}

describe.skipIf(!enabled)("rate limit counters on a real Postgres", () => {
  beforeEach(cleanup);
  afterAll(async () => {
    await cleanup();
    await dbClient.end();
  });

  it("30 parallel callers get exactly 10 slots from a limit of 10", async () => {
    const results = await Promise.all(
      Array.from({ length: 30 }, () =>
        consumeRateLimits([{ key: "rlpg-burst", limit: 10, windowMs: MINUTE }])
      )
    );

    const ok = results.filter(([d]) => d.ok).length;
    expect(ok).toBe(10);
    expect(await countOf("rlpg-burst")).toBe(30);
  });

  it("a refund takes one off the right counter and stops at zero", async () => {
    const now = Date.now();
    await consumeRateLimits(
      [
        { key: "rlpg-a", limit: 5, windowMs: MINUTE },
        { key: "rlpg-b", limit: 5, windowMs: MINUTE },
      ],
      now
    );
    await consumeRateLimits(
      [{ key: "rlpg-a", limit: 5, windowMs: MINUTE }],
      now
    );

    await refundRateLimit([{ key: "rlpg-a", windowMs: MINUTE }], now);
    expect(await countOf("rlpg-a")).toBe(1);
    expect(await countOf("rlpg-b")).toBe(1);

    await refundRateLimit([{ key: "rlpg-a", windowMs: MINUTE }], now);
    await refundRateLimit([{ key: "rlpg-a", windowMs: MINUTE }], now);
    expect(await countOf("rlpg-a")).toBe(0);
    expect(await countOf("rlpg-b")).toBe(1);
  });

  it("a refund leaves the counters of other windows alone", async () => {
    const now = Date.now();
    const earlier = now - 5 * MINUTE;
    await consumeRateLimits(
      [{ key: "rlpg-w", limit: 5, windowMs: MINUTE }],
      earlier
    );
    await consumeRateLimits(
      [{ key: "rlpg-w", limit: 5, windowMs: MINUTE }],
      now
    );

    await refundRateLimit([{ key: "rlpg-w", windowMs: MINUTE }], now);

    const rows = await db
      .select({
        start: rateLimitCounter.windowStart,
        count: rateLimitCounter.count,
      })
      .from(rateLimitCounter)
      .where(eq(rateLimitCounter.key, "rlpg-w"));
    const byStart = new Map(rows.map((r) => [r.start.getTime(), r.count]));
    expect(byStart.get(windowStartFor(earlier, MINUTE))).toBe(1);
    expect(byStart.get(windowStartFor(now, MINUTE))).toBe(0);
  });

  it("30 parallel sign-in attempts from one address: 10 get a slot, the 20 refused cost nothing", async () => {
    const results = await Promise.all(
      Array.from({ length: 30 }, () => reserveSignInAttempt(EMAIL, IP))
    );

    expect(results.filter((r) => r.ok)).toHaveLength(10);
    expect(await countOf(signInIpKey(EMAIL, IP))).toBe(10);
    expect(await countOf(signInAccountKey(EMAIL))).toBe(10);
  });

  it("parallel reserves and give-backs across many addresses never deadlock", async () => {
    // Every address shares the account counter, and each refused or finished
    // attempt gives its slot back while others are still taking theirs. A
    // deadlock shows as a failed reserve, which fails open with a null slot.
    const results = await Promise.all(
      Array.from({ length: 120 }, async (_, i) => {
        const ip = STRESS_IPS[i % STRESS_IPS.length];
        const taken = await reserveSignInAttempt(EMAIL, ip);
        if (taken.ok) {
          await releaseSignInAttempt(EMAIL, ip, taken.slot);
        }
        return taken;
      })
    );

    expect(results.every((r) => !r.ok || r.slot !== null)).toBe(true);
    expect(await countOf(signInAccountKey(EMAIL))).toBe(0);
  });

  it("giving a sign-in slot back frees it", async () => {
    const taken = await reserveSignInAttempt(EMAIL, IP);
    expect(taken.ok).toBe(true);
    if (!taken.ok) {
      return;
    }

    await releaseSignInAttempt(EMAIL, IP, taken.slot);

    expect(await countOf(signInIpKey(EMAIL, IP))).toBe(0);
    expect(await countOf(signInAccountKey(EMAIL))).toBe(0);
  });
});
