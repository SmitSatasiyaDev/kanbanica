import { describe, expect, it } from "vitest";
import { isRecentSignIn, REAUTH_MAX_AGE_MS } from "@/lib/reauth";

const NOW = Date.UTC(2026, 0, 1, 12, 0, 0);
const MIN = 60 * 1000;

describe("isRecentSignIn", () => {
  it("fresh within 10 minutes", () => {
    expect(isRecentSignIn(new Date(NOW - 9 * MIN), NOW)).toBe(true);
  });

  it("is still fresh at exactly the limit", () => {
    expect(isRecentSignIn(new Date(NOW - REAUTH_MAX_AGE_MS), NOW)).toBe(true);
  });

  it("stale after 10 minutes", () => {
    expect(isRecentSignIn(new Date(NOW - REAUTH_MAX_AGE_MS - 1), NOW)).toBe(
      false
    );
  });

  it("accepts ISO strings", () => {
    expect(isRecentSignIn(new Date(NOW - 2 * MIN).toISOString(), NOW)).toBe(
      true
    );
    expect(isRecentSignIn(new Date(NOW - 11 * MIN).toISOString(), NOW)).toBe(
      false
    );
  });

  it("invalid date is not fresh", () => {
    expect(isRecentSignIn("not a date", NOW)).toBe(false);
    expect(isRecentSignIn(new Date(Number.NaN), NOW)).toBe(false);
  });
});
