import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  peekRateLimit: vi.fn(),
  consumeRateLimits: vi.fn(),
}));

vi.mock("@/lib/rate-limit-db", () => ({
  peekRateLimit: h.peekRateLimit,
  consumeRateLimits: h.consumeRateLimits,
}));

import {
  checkSignInAllowed,
  recordSignInFailure,
  SIGN_IN_FAILURE_LIMIT,
  SIGN_IN_FAILURE_WINDOW_MS,
  signInFailureKey,
} from "@/lib/sign-in-limit";

beforeEach(() => {
  h.peekRateLimit.mockReset();
  h.consumeRateLimits.mockReset();
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

describe("the limit", () => {
  it("is 10 failures in 15 minutes", () => {
    expect(SIGN_IN_FAILURE_LIMIT).toBe(10);
    expect(SIGN_IN_FAILURE_WINDOW_MS).toBe(15 * 60_000);
  });
});

describe("signInFailureKey", () => {
  it("is the same for the same address however it is typed", () => {
    const key = signInFailureKey("Victim@Example.com");
    expect(signInFailureKey("victim@example.com")).toBe(key);
    expect(signInFailureKey("  VICTIM@example.COM  ")).toBe(key);
  });

  it("differs per address", () => {
    expect(signInFailureKey("a@example.com")).not.toBe(
      signInFailureKey("b@example.com")
    );
  });

  it("never contains the address, so the counter table holds no email", () => {
    const key = signInFailureKey("victim@example.com");
    expect(key).not.toContain("victim");
    expect(key).not.toContain("@");
    expect(key).not.toContain("example");
    expect(key).toMatch(/^sign-in-fail:[0-9a-f]{64}$/u);
  });
});

describe("checkSignInAllowed", () => {
  it("peeks the account's counter without adding to it", async () => {
    h.peekRateLimit.mockResolvedValue({ ok: true, retryAfter: 0, key: "k" });

    const result = await checkSignInAllowed("Victim@example.com");

    expect(result).toEqual({ ok: true });
    expect(h.peekRateLimit).toHaveBeenCalledWith(
      signInFailureKey("victim@example.com"),
      10,
      15 * 60_000
    );
    expect(h.consumeRateLimits).not.toHaveBeenCalled();
  });

  it("refuses once the window has counted 10, with the seconds to wait", async () => {
    h.peekRateLimit.mockResolvedValue({ ok: false, retryAfter: 421, key: "k" });

    expect(await checkSignInAllowed("victim@example.com")).toEqual({
      ok: false,
      retryAfter: 421,
    });
  });

  it("lets the attempt through when the database fails, and never logs the address", async () => {
    h.peekRateLimit.mockRejectedValue(new Error("db down"));

    expect(await checkSignInAllowed("victim@example.com")).toEqual({
      ok: true,
    });
    const logged = JSON.stringify(
      (console.error as ReturnType<typeof vi.fn>).mock.calls
    );
    expect(logged).not.toContain("victim");
  });
});

describe("recordSignInFailure", () => {
  it("adds one to the account's counter", async () => {
    h.consumeRateLimits.mockResolvedValue([]);

    await recordSignInFailure("Victim@example.com");

    expect(h.consumeRateLimits).toHaveBeenCalledWith([
      {
        key: signInFailureKey("victim@example.com"),
        limit: 10,
        windowMs: 15 * 60_000,
      },
    ]);
  });

  it("never throws into the sign-in, and never logs the address", async () => {
    h.consumeRateLimits.mockRejectedValue(new Error("db down"));

    await expect(
      recordSignInFailure("victim@example.com")
    ).resolves.toBeUndefined();
    const logged = JSON.stringify(
      (console.error as ReturnType<typeof vi.fn>).mock.calls
    );
    expect(logged).not.toContain("victim");
  });
});
