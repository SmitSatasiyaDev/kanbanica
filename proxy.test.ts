import { NextRequest } from "next/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/env", () => ({ env: { APP_URL: "https://tasks.example.com" } }));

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

  it("builds the login URL on APP_URL, not on the request's own host", () => {
    // Behind a reverse proxy the server sees an internal host (and a client can
    // send any Host or x-forwarded-host); the redirect must still point at the
    // configured public URL.
    const res = proxy(
      new NextRequest("http://internal-host:3000/orbit", {
        headers: {
          host: "internal-host:3000",
          "x-forwarded-host": "evil.example",
        },
      })
    );
    expect(res.headers.get("location")).toBe(
      "https://tasks.example.com/login?next=%2Forbit"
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
