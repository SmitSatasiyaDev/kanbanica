import { describe, expect, it, vi } from "vitest";
import { signupWindows } from "./overview";

vi.mock("@/lib/db", () => ({ db: {}, dbClient: {} }));

describe("signupWindows", () => {
  it("signup windows use UTC", () => {
    const { todayStart, monthStart } = signupWindows(
      new Date("2026-12-06T23:30:00Z")
    );
    expect(todayStart.toISOString()).toBe("2026-12-06T00:00:00.000Z");
    expect(monthStart.toISOString()).toBe("2026-12-01T00:00:00.000Z");
  });

  it("returns the instant itself on the first midnight of a month", () => {
    const now = new Date("2026-01-01T00:00:00Z");
    const { todayStart, monthStart } = signupWindows(now);
    expect(todayStart.toISOString()).toBe(now.toISOString());
    expect(monthStart.toISOString()).toBe(now.toISOString());
  });
});
