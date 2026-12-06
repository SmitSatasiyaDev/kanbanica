import { describe, expect, it } from "vitest";
import { impersonationLandingUrl } from "@/lib/orbit/impersonation-url";

describe("impersonationLandingUrl", () => {
  it("follows a same-origin path from the server", () => {
    expect(impersonationLandingUrl({ url: "/" })).toBe("/");
    expect(impersonationLandingUrl({ url: "/post-auth" })).toBe("/post-auth");
  });

  it("falls back to / for anything else", () => {
    for (const body of [
      null,
      undefined,
      {},
      { url: 5 },
      { url: "" },
      { url: "https://evil.example" },
      { url: "//evil.example" },
      { url: "/\\evil.example" },
      { url: "javascript:alert(1)" },
      { url: "/a\tb" },
    ]) {
      expect(impersonationLandingUrl(body)).toBe("/");
    }
  });
});
