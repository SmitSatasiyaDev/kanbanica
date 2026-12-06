import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  consumeRateLimits: vi.fn(),
  refundRateLimit: vi.fn(),
}));

vi.mock("@/lib/rate-limit-db", () => ({
  consumeRateLimits: h.consumeRateLimits,
  refundRateLimit: h.refundRateLimit,
}));

import {
  releaseSignInAttempt,
  reserveSignInAttempt,
  SIGN_IN_ACCOUNT_FAILURE_LIMIT,
  SIGN_IN_FAILURE_WINDOW_MS,
  SIGN_IN_IP_FAILURE_LIMIT,
  signInAccountKey,
  signInIpKey,
} from "@/lib/sign-in-limit";

const decision = (key: string, ok: boolean, retryAfter = 0) => ({
  key,
  ok,
  retryAfter,
});

beforeEach(() => {
  h.consumeRateLimits.mockReset();
  h.refundRateLimit.mockReset();
  h.refundRateLimit.mockResolvedValue(undefined);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

describe("the limits", () => {
  it("is 10 per account and address and 100 per account, in 15 minutes", () => {
    expect(SIGN_IN_IP_FAILURE_LIMIT).toBe(10);
    expect(SIGN_IN_ACCOUNT_FAILURE_LIMIT).toBe(100);
    expect(SIGN_IN_FAILURE_WINDOW_MS).toBe(15 * 60_000);
  });
});

describe("the keys", () => {
  it("are the same for the same address however it is typed", () => {
    expect(signInAccountKey("Victim@Example.com")).toBe(
      signInAccountKey("  victim@example.com ")
    );
    expect(signInIpKey("Victim@Example.com", "1.2.3.4")).toBe(
      signInIpKey("victim@example.com", "1.2.3.4")
    );
  });

  it("differ per account and per client address", () => {
    expect(signInAccountKey("a@example.com")).not.toBe(
      signInAccountKey("b@example.com")
    );
    expect(signInIpKey("a@example.com", "1.2.3.4")).not.toBe(
      signInIpKey("a@example.com", "1.2.3.5")
    );
    expect(signInIpKey("a@example.com", "1.2.3.4")).not.toBe(
      signInIpKey("b@example.com", "1.2.3.4")
    );
    expect(signInIpKey("a@example.com", "1.2.3.4")).not.toBe(
      signInAccountKey("a@example.com")
    );
  });

  it("hold no address, neither the email nor the IP", () => {
    for (const key of [
      signInAccountKey("victim@example.com"),
      signInIpKey("victim@example.com", "203.0.113.9"),
    ]) {
      expect(key).not.toContain("victim");
      expect(key).not.toContain("@");
      expect(key).not.toContain("203");
      expect(key).toMatch(/^sign-in-fail(-ip)?:[0-9a-f]{64}$/u);
    }
  });
});

describe("reserveSignInAttempt", () => {
  const account = signInAccountKey("victim@example.com");
  const ip = signInIpKey("victim@example.com", "1.2.3.4");

  it("takes a slot on both keys in one statement before the password is checked", async () => {
    h.consumeRateLimits.mockResolvedValue([
      decision(ip, true),
      decision(account, true),
    ]);

    const result = await reserveSignInAttempt("Victim@example.com", "1.2.3.4");

    expect(result).toEqual({
      ok: true,
      slot: { reservedAt: expect.any(Number) },
    });
    expect(h.consumeRateLimits).toHaveBeenCalledTimes(1);
    expect(h.consumeRateLimits.mock.calls[0][0]).toEqual([
      { key: ip, limit: 10, windowMs: 15 * 60_000 },
      { key: account, limit: 100, windowMs: 15 * 60_000 },
    ]);
    expect(h.refundRateLimit).not.toHaveBeenCalled();
  });

  it.each([
    ["the address bucket is full", [false, true]],
    ["the account bucket is full", [true, false]],
    ["both are full", [false, false]],
  ])(
    "refuses when %s, and gives the slot back",
    async (_label, [ipOk, accountOk]) => {
      h.consumeRateLimits.mockResolvedValue([
        decision(ip, ipOk, 300),
        decision(account, accountOk, 421),
      ]);

      const result = await reserveSignInAttempt(
        "victim@example.com",
        "1.2.3.4"
      );

      expect(result).toEqual({
        ok: false,
        retryAfter: expect.any(Number),
      });
      // A refused attempt costs nothing.
      expect(h.refundRateLimit).toHaveBeenCalledTimes(1);
      expect(h.refundRateLimit.mock.calls[0][0]).toEqual([
        { key: ip, windowMs: 15 * 60_000 },
        { key: account, windowMs: 15 * 60_000 },
      ]);
    }
  );

  it("tells the caller to wait for the longest full bucket", async () => {
    h.consumeRateLimits.mockResolvedValue([
      decision(ip, false, 300),
      decision(account, false, 421),
    ]);

    expect(await reserveSignInAttempt("victim@example.com", "1.2.3.4")).toEqual(
      { ok: false, retryAfter: 421 }
    );
  });

  it("lets the attempt through when the database fails, and never logs an address", async () => {
    h.consumeRateLimits.mockRejectedValue(new Error("db down"));

    expect(
      await reserveSignInAttempt("victim@example.com", "203.0.113.9")
    ).toEqual({ ok: true, slot: null });
    const logged = JSON.stringify(
      (console.error as ReturnType<typeof vi.fn>).mock.calls
    );
    expect(logged).not.toContain("victim");
    expect(logged).not.toContain("203.0.113");
  });
});

describe("releaseSignInAttempt", () => {
  it("gives back the slot in the window it was taken in", async () => {
    await releaseSignInAttempt("victim@example.com", "1.2.3.4", {
      reservedAt: 1234,
    });

    expect(h.refundRateLimit).toHaveBeenCalledWith(
      [
        {
          key: signInIpKey("victim@example.com", "1.2.3.4"),
          windowMs: 15 * 60_000,
        },
        {
          key: signInAccountKey("victim@example.com"),
          windowMs: 15 * 60_000,
        },
      ],
      1234
    );
  });

  it("does nothing when no slot was taken (the counter store was down)", async () => {
    await releaseSignInAttempt("victim@example.com", "1.2.3.4", null);

    expect(h.refundRateLimit).not.toHaveBeenCalled();
  });

  it("never throws into the sign-in, and never logs an address", async () => {
    h.refundRateLimit.mockRejectedValue(new Error("db down"));

    await expect(
      releaseSignInAttempt("victim@example.com", "203.0.113.9", {
        reservedAt: 1,
      })
    ).resolves.toBeUndefined();
    const logged = JSON.stringify(
      (console.error as ReturnType<typeof vi.fn>).mock.calls
    );
    expect(logged).not.toContain("victim");
    expect(logged).not.toContain("203.0.113");
  });
});
