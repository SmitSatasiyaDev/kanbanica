import { memoryAdapter } from "better-auth/adapters/memory";
import { beforeEach, describe, expect, it, vi } from "vitest";

// The real Better Auth instance, its real hooks, an in-memory user store and a
// counter store that stands in for the rate_limit_counter table (the SQL of
// lib/rate-limit-db.ts is covered by its own tests). Per account: 10 failed
// password sign-ins in 15 minutes, then 429.

const h = vi.hoisted(() => ({
  smtp: { configured: false },
  counters: new Map<string, number>(),
  limiterDown: false,
  keysSeen: [] as string[],
  memDb: {
    user: [],
    session: [],
    account: [],
    verification: [],
  } as Record<string, unknown[]>,
}));

vi.mock("better-auth/adapters/drizzle", () => ({
  drizzleAdapter: () => memoryAdapter(h.memDb),
}));
vi.mock("@/lib/db", () => ({ db: {} }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn() }));
vi.mock("@/lib/email", () => ({ enqueueEmail: vi.fn() }));
vi.mock("@/lib/email/templates/verify-email", () => ({
  verifyEmailTemplate: async () => ({ html: "", text: "" }),
}));
vi.mock("@/lib/integration-settings", () => ({
  getGoogleOAuthSettings: async () => null,
  isPasswordSignupEnabled: async () => true,
  isSmtpConfigured: async () => h.smtp.configured,
}));
vi.mock("@/lib/rate-limit-db", async () => {
  const actual =
    await vi.importActual<typeof import("@/lib/rate-limit-db")>(
      "@/lib/rate-limit-db"
    );
  return {
    ...actual,
    peekRateLimit: async (key: string, limit: number, windowMs: number) => {
      if (h.limiterDown) {
        throw new Error("db down");
      }
      h.keysSeen.push(key);
      const ok = (h.counters.get(key) ?? 0) < limit;
      return {
        key,
        ok,
        retryAfter: ok ? 0 : actual.retryAfterSeconds(Date.now(), windowMs),
      };
    },
    consumeRateLimits: async (checks: { key: string }[]) => {
      if (h.limiterDown) {
        throw new Error("db down");
      }
      for (const { key } of checks) {
        h.keysSeen.push(key);
        h.counters.set(key, (h.counters.get(key) ?? 0) + 1);
      }
      return [];
    },
  };
});

import { auth } from "@/lib/auth";
import { clientIpHeaders } from "@/lib/client-ip/test-helpers";

const PASSWORD = "correct-horse-battery";
const WRONG = "not-the-password-1";

let n = 0;
const nextEmail = () => `limit${++n}@example.com`;
let ip = 0;
/** A fresh client address per request keeps Better Auth's per-IP limiter out of the way. */
const nextIp = () =>
  clientIpHeaders(`10.1.${Math.floor(++ip / 250)}.${ip % 250}`);

const post = (path: string, body: Record<string, unknown>) =>
  auth.handler(
    new Request(`http://localhost:3000/api/auth${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", ...nextIp() },
      body: JSON.stringify(body),
    })
  );
const signUp = async (email: string) => {
  const res = await post("/sign-up/email", {
    email,
    password: PASSWORD,
    name: "Test User",
  });
  expect(res.status).toBe(200);
};
const signIn = (email: string, password = PASSWORD) =>
  post("/sign-in/email", { email, password });

async function fail(email: string, times: number) {
  for (let i = 0; i < times; i += 1) {
    expect((await signIn(email, WRONG)).status).toBe(401);
  }
}

beforeEach(() => {
  h.counters.clear();
  h.keysSeen.length = 0;
  h.limiterDown = false;
  h.smtp.configured = false;
});

describe("per-account failed sign-in limit", () => {
  it("answers 401 for the first 10 wrong passwords, then 429 even with the right one", async () => {
    const email = nextEmail();
    await signUp(email);

    await fail(email, 10);
    const locked = await signIn(email, PASSWORD);

    expect(locked.status).toBe(429);
    const body = (await locked.json()) as { code?: string; message?: string };
    expect(body.code).toBe("TOO_MANY_SIGN_IN_ATTEMPTS");
    expect(body.message).toMatch(
      /^Too many failed sign-in attempts for this account\. Try again in \d+ minutes?\.$/u
    );
    expect(Number(locked.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(locked.headers.get("set-cookie") ?? "").not.toContain(
      "session_token"
    );
  });

  it("still lets the right password in after 9 failures", async () => {
    const email = nextEmail();
    await signUp(email);

    await fail(email, 9);

    expect((await signIn(email, PASSWORD)).status).toBe(200);
  });

  it("counts only failures: successful sign-ins never lock an account", async () => {
    const email = nextEmail();
    await signUp(email);

    for (let i = 0; i < 15; i += 1) {
      expect((await signIn(email, PASSWORD)).status).toBe(200);
    }
    expect(h.counters.size).toBe(0);
  });

  it("a refused attempt costs nothing, so the window does not extend", async () => {
    const email = nextEmail();
    await signUp(email);
    await fail(email, 10);
    const [key] = [...h.counters.keys()];

    await signIn(email, PASSWORD);
    await signIn(email, WRONG);

    expect(h.counters.get(key)).toBe(10);
  });

  it("does not lock another account, and a success elsewhere changes nothing", async () => {
    const victim = nextEmail();
    const other = nextEmail();
    await signUp(victim);
    await signUp(other);

    await fail(victim, 10);

    expect((await signIn(other, PASSWORD)).status).toBe(200);
    expect((await signIn(victim, PASSWORD)).status).toBe(429);
  });

  it("treats the address the same however it is typed", async () => {
    const email = nextEmail();
    await signUp(email);

    await fail(email.toUpperCase(), 5);
    await fail(email, 5);

    expect((await signIn(email, PASSWORD)).status).toBe(429);
  });

  it("counts an unknown email too, so a refusal reveals nothing about accounts", async () => {
    const ghost = nextEmail();

    await fail(ghost, 10);

    const res = await signIn(ghost, WRONG);
    expect(res.status).toBe(429);
    expect(((await res.json()) as { code?: string }).code).toBe(
      "TOO_MANY_SIGN_IN_ATTEMPTS"
    );
  });

  it("does not count a correct password that is refused for another reason", async () => {
    const email = nextEmail();
    await signUp(email);
    h.smtp.configured = true; // verification now required: this account is unverified

    for (let i = 0; i < 12; i += 1) {
      expect((await signIn(email, PASSWORD)).status).toBe(403);
    }

    expect(h.counters.size).toBe(0);
  });

  it("never puts the address in a counter key", async () => {
    const email = nextEmail();
    await signUp(email);
    await fail(email, 2);
    await signIn(email, PASSWORD);

    expect(h.keysSeen.length).toBeGreaterThan(0);
    for (const key of h.keysSeen) {
      expect(key).not.toContain("example");
      expect(key).not.toContain("@");
      expect(key).toMatch(/^sign-in-fail:[0-9a-f]{64}$/u);
    }
  });

  it("does not touch the code or magic-link sign-in routes", async () => {
    const email = nextEmail();
    await signUp(email);
    await fail(email, 10);

    const res = await post("/sign-in/email-otp", { email, otp: "000000" });

    // Refused by its own checks, not by this limit.
    expect(((await res.json()) as { code?: string }).code).not.toBe(
      "TOO_MANY_SIGN_IN_ATTEMPTS"
    );
  });

  it("falls back to the per-IP limit alone when the counter store is down", async () => {
    const email = nextEmail();
    await signUp(email);
    h.limiterDown = true;
    vi.spyOn(console, "error").mockImplementation(() => undefined);

    expect((await signIn(email, WRONG)).status).toBe(401);
    expect((await signIn(email, PASSWORD)).status).toBe(200);
  });
});
