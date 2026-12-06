import { memoryAdapter } from "better-auth/adapters/memory";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// The real Better Auth instance, its real hooks, an in-memory user store and a
// counter store that stands in for the rate_limit_counter table. Its upsert and
// refund each run in one step with no await in the middle, like the one SQL
// statement they stand in for (lib/rate-limit-db.pg.test.ts runs the real SQL).
//
// Two buckets per attempt: 10 per account and client address, 100 per account,
// per 15 minutes. A slot is taken before the password is checked.

const h = vi.hoisted(() => ({
  smtp: { configured: false },
  counters: new Map<string, number>(),
  limiterDown: false,
  refundDown: false,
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
  const actual = await vi.importActual<typeof import("@/lib/rate-limit-db")>(
    "@/lib/rate-limit-db"
  );
  return {
    ...actual,
    consumeRateLimits: async (
      checks: { key: string; limit: number; windowMs: number }[],
      now: number = Date.now()
    ) => {
      if (h.limiterDown) {
        throw new Error("db down");
      }
      return checks.map(({ key, limit, windowMs }) => {
        h.keysSeen.push(key);
        const count = (h.counters.get(key) ?? 0) + 1;
        h.counters.set(key, count);
        const ok = count <= limit;
        return {
          key,
          ok,
          retryAfter: ok ? 0 : actual.retryAfterSeconds(now, windowMs),
        };
      });
    },
    refundRateLimit: async (checks: { key: string }[]) => {
      if (h.limiterDown || h.refundDown) {
        throw new Error("db down");
      }
      for (const { key } of checks) {
        h.counters.set(key, Math.max((h.counters.get(key) ?? 0) - 1, 0));
      }
    },
  };
});

import { auth } from "@/lib/auth";
import { clientIpHeaders } from "@/lib/client-ip/test-helpers";
import { signInAccountKey, signInIpKey } from "@/lib/sign-in-limit";

const PASSWORD = "correct-horse-battery";
const WRONG = "not-the-password-1";

let n = 0;
const nextEmail = () => `limit${++n}@example.com`;
let ipCounter = 0;
/** A fresh client address, so the tests control which requests share one. */
const freshIp = () =>
  `10.1.${Math.floor(++ipCounter / 250)}.${ipCounter % 250}`;

const post = (path: string, body: Record<string, unknown>, ip = freshIp()) =>
  auth.handler(
    new Request(`http://localhost:3000/api/auth${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", ...clientIpHeaders(ip) },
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
const signIn = (email: string, password = PASSWORD, ip?: string) =>
  post("/sign-in/email", { email, password }, ip);

const LOCKED = "TOO_MANY_SIGN_IN_ATTEMPTS";
async function outcome(res: Response): Promise<number | "locked"> {
  if (res.status === 429) {
    const body = (await res.clone().json()) as { code?: string };
    return body.code === LOCKED ? "locked" : 429;
  }
  return res.status;
}

async function fail(email: string, times: number, ip?: string) {
  for (let i = 0; i < times; i += 1) {
    expect((await signIn(email, WRONG, ip)).status).toBe(401);
  }
}

beforeAll(async () => {
  // Better Auth's own per-IP limiter (10 a minute, in memory) would answer
  // before ours in the burst tests. It has its own tests; switch it off here.
  const context = await auth.$context;
  context.rateLimit.enabled = false;
}, 60_000);

beforeEach(() => {
  h.counters.clear();
  h.keysSeen.length = 0;
  h.limiterDown = false;
  h.refundDown = false;
  h.smtp.configured = false;
});

describe("per account and client address: 10 failed sign-ins in 15 minutes", () => {
  it("answers 401 for the first 10 wrong passwords, then 429 even with the right one", async () => {
    const email = nextEmail();
    await signUp(email);
    const ip = freshIp();

    await fail(email, 10, ip);
    const locked = await signIn(email, PASSWORD, ip);

    expect(locked.status).toBe(429);
    const body = (await locked.json()) as { code?: string; message?: string };
    expect(body.code).toBe(LOCKED);
    expect(body.message).toMatch(
      /^Too many failed sign-in attempts for this account\. Try again in \d+ minutes?\.$/u
    );
    expect(Number(locked.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(locked.headers.get("set-cookie") ?? "").not.toContain(
      "session_token"
    );
  });

  it("locks one address out, while another address still signs in to the same account", async () => {
    const email = nextEmail();
    await signUp(email);
    const attacker = freshIp();

    await fail(email, 10, attacker);

    expect(await outcome(await signIn(email, PASSWORD, attacker))).toBe(
      "locked"
    );
    // The account's owner, from somewhere else, is not locked out.
    expect((await signIn(email, PASSWORD, freshIp())).status).toBe(200);
    expect((await signIn(email, WRONG, freshIp())).status).toBe(401);
  });

  it("still lets the right password in after 9 failures", async () => {
    const email = nextEmail();
    await signUp(email);
    const ip = freshIp();

    await fail(email, 9, ip);

    expect((await signIn(email, PASSWORD, ip)).status).toBe(200);
  });

  it("treats the address the same however it is typed", async () => {
    const email = nextEmail();
    await signUp(email);
    const ip = freshIp();

    await fail(email.toUpperCase(), 5, ip);
    await fail(email, 5, ip);

    expect(await outcome(await signIn(email, PASSWORD, ip))).toBe("locked");
  });
});

describe("per account across all addresses: 100 failed sign-ins in 15 minutes", () => {
  it("locks the account for everyone once guesses from many addresses add up", async () => {
    const email = nextEmail();
    await signUp(email);

    // 100 wrong guesses, each from its own address, in batches.
    for (let batch = 0; batch < 4; batch += 1) {
      const results = await Promise.all(
        Array.from({ length: 25 }, () => signIn(email, WRONG, freshIp()))
      );
      expect(results.map((r) => r.status)).toEqual(Array(25).fill(401));
    }

    // The 101st attempt is refused for every address, and the right password
    // does not get in.
    expect(await outcome(await signIn(email, PASSWORD, freshIp()))).toBe(
      "locked"
    );
    expect(await outcome(await signIn(email, WRONG, freshIp()))).toBe("locked");
  }, 60_000);

  it("does not lock another account", async () => {
    const victim = nextEmail();
    const other = nextEmail();
    await signUp(victim);
    await signUp(other);
    const ip = freshIp();

    await fail(victim, 10, ip);

    expect((await signIn(other, PASSWORD, ip)).status).toBe(200);
    expect(await outcome(await signIn(victim, PASSWORD, ip))).toBe("locked");
  });
});

describe("a burst of parallel guesses", () => {
  it("lets at most 10 guesses from one address reach the password check", async () => {
    const email = nextEmail();
    await signUp(email);
    const ip = freshIp();

    const results = await Promise.all(
      Array.from({ length: 30 }, () => signIn(email, WRONG, ip))
    );
    const outcomes = await Promise.all(results.map(outcome));

    expect(outcomes.filter((o) => o === 401)).toHaveLength(10);
    expect(outcomes.filter((o) => o === "locked")).toHaveLength(20);
  });

  it("lets at most 100 guesses across many addresses reach the password check", async () => {
    const email = nextEmail();
    await signUp(email);

    const results = await Promise.all(
      Array.from({ length: 130 }, () => signIn(email, WRONG, freshIp()))
    );
    const outcomes = await Promise.all(results.map(outcome));

    expect(outcomes.filter((o) => o === 401)).toHaveLength(100);
    expect(outcomes.filter((o) => o === "locked")).toHaveLength(30);
  }, 60_000);
});

describe("what does not count", () => {
  it("successful sign-ins never lock an account and leave every counter at zero", async () => {
    const email = nextEmail();
    await signUp(email);
    const ip = freshIp();

    for (let i = 0; i < 15; i += 1) {
      expect((await signIn(email, PASSWORD, ip)).status).toBe(200);
    }

    expect(h.counters.size).toBeGreaterThan(0);
    expect([...h.counters.values()].every((count) => count === 0)).toBe(true);
  });

  it("a refused attempt costs nothing, so the window does not extend", async () => {
    const email = nextEmail();
    await signUp(email);
    const ip = freshIp();
    await fail(email, 10, ip);

    await signIn(email, PASSWORD, ip);
    await signIn(email, WRONG, ip);

    expect(h.counters.get(signInIpKey(email, ip))).toBe(10);
    expect(h.counters.get(signInAccountKey(email))).toBe(10);
  });

  it("a correct password refused for another reason does not count", async () => {
    const email = nextEmail();
    await signUp(email);
    h.smtp.configured = true; // verification now required: this account is unverified
    const ip = freshIp();

    for (let i = 0; i < 12; i += 1) {
      expect((await signIn(email, PASSWORD, ip)).status).toBe(403);
    }

    expect([...h.counters.values()].every((count) => count === 0)).toBe(true);
  });

  it("does not touch the code or magic-link sign-in routes", async () => {
    const email = nextEmail();
    await signUp(email);
    const ip = freshIp();
    await fail(email, 10, ip);

    const res = await post("/sign-in/email-otp", { email, otp: "000000" }, ip);

    // Refused by its own checks, not by this limit.
    expect(((await res.json()) as { code?: string }).code).not.toBe(LOCKED);
  });
});

describe("what it reveals and stores", () => {
  it("counts an unknown email too, so a refusal reveals nothing about accounts", async () => {
    const ghost = nextEmail();
    const ip = freshIp();

    await fail(ghost, 10, ip);

    expect(await outcome(await signIn(ghost, WRONG, ip))).toBe("locked");
  });

  it("never puts an email or an IP address in a counter key", async () => {
    const email = nextEmail();
    await signUp(email);
    const ip = "203.0.113.77";
    await fail(email, 2, ip);
    await signIn(email, PASSWORD, ip);

    expect(h.keysSeen.length).toBeGreaterThan(0);
    for (const key of h.keysSeen) {
      expect(key).not.toContain("example");
      expect(key).not.toContain("@");
      expect(key).not.toContain("203");
      expect(key).toMatch(/^sign-in-fail(-ip)?:[0-9a-f]{64}$/u);
    }
  });
});

describe("when the counter store is down", () => {
  it("falls back to the per-IP limit alone, and a failed give-back does not break a sign-in", async () => {
    const email = nextEmail();
    await signUp(email);
    vi.spyOn(console, "error").mockImplementation(() => undefined);

    h.limiterDown = true;
    expect((await signIn(email, WRONG)).status).toBe(401);
    expect((await signIn(email, PASSWORD)).status).toBe(200);

    h.limiterDown = false;
    h.refundDown = true;
    expect((await signIn(email, PASSWORD)).status).toBe(200);
  });
});
