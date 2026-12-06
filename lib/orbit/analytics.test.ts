import { describe, expect, it, vi } from "vitest";
import { analyticsWindowStart } from "./analytics";

vi.mock("@/lib/db", () => ({ db: {}, dbClient: {} }));

describe("analyticsWindowStart", () => {
  it("the window is 30 days", () => {
    expect(
      analyticsWindowStart(new Date("2026-12-06T00:00:00Z")).toISOString()
    ).toBe("2026-11-06T00:00:00.000Z");
  });
});
