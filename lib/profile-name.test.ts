import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ db: {} }));

import { safeNextPath } from "@/lib/profile-name";

describe("safeNextPath", () => {
  it("refuses a backslash path", () => {
    expect(safeNextPath("/\\evil.com")).toBe("/post-auth");
  });

  it("refuses a path that normalizes to a scheme-relative one", () => {
    expect(safeNextPath("/..//evil.com")).toBe("/post-auth");
    expect(safeNextPath("/%2e%2e//evil.com")).toBe("/post-auth");
  });

  it("refuses a scheme-relative path and a missing value", () => {
    expect(safeNextPath("//evil.com")).toBe("/post-auth");
    expect(safeNextPath(null)).toBe("/post-auth");
    expect(safeNextPath(undefined)).toBe("/post-auth");
  });

  it("keeps /post-auth with its next", () => {
    expect(safeNextPath("/post-auth?next=%2Forbit")).toBe(
      "/post-auth?next=%2Forbit"
    );
  });

  it("keeps /join/abc", () => {
    expect(safeNextPath("/join/abc")).toBe("/join/abc");
  });
});
