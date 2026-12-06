import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";
import { config, proxy } from "./proxy";

describe("proxy", () => {
  it("a request without a session cookie goes to login with next", () => {
    const res = proxy(
      new NextRequest("http://localhost/orbit/users?status=banned")
    );
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toMatch(
      /\/login\?next=%2Forbit%2Fusers%3Fstatus%3Dbanned$/u
    );
  });

  it("a request with a session cookie passes", () => {
    for (const name of [
      "better-auth.session_token",
      "__Secure-better-auth.session_token",
    ]) {
      const res = proxy(
        new NextRequest("http://localhost/orbit", {
          headers: { cookie: `${name}=a.b` },
        })
      );
      expect(res.headers.get("location")).toBeNull();
    }
  });

  it("matches /orbit only", () => {
    expect(config.matcher).toEqual(["/orbit", "/orbit/:path*"]);
  });
});
