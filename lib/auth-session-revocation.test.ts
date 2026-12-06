import { memoryAdapter } from "better-auth/adapters/memory";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { sent, memDb } = vi.hoisted(() => ({
  sent: [] as { to: string; html: string; text?: string }[],
  memDb: {
    user: [],
    session: [],
    account: [],
    verification: [],
  } as Record<string, unknown[]>,
}));

vi.mock("better-auth/adapters/drizzle", () => ({
  drizzleAdapter: () => memoryAdapter(memDb),
}));
vi.mock("@/lib/db", () => ({ db: {} }));
// The per-account sign-in limit reads the database; this file has none.
vi.mock("@/lib/rate-limit-db", () => ({
  peekRateLimit: async () => ({ ok: true, retryAfter: 0, key: "k" }),
  consumeRateLimits: async () => [],
}));
vi.mock("@/lib/audit", () => ({ audit: vi.fn() }));
vi.mock("@/lib/email", () => ({
  enqueueEmail: vi.fn(
    async (m: { to: string; html: string; text?: string }) => {
      sent.push(m);
    }
  ),
}));
vi.mock("@/lib/integration-settings", () => ({
  getGoogleOAuthSettings: async () => null,
  isPasswordSignupEnabled: async () => false,
  isSmtpConfigured: async () => false,
}));
// These tests create brand-new users freely; the invite-only gate has its own
// suite (lib/auth-signup-gate.test.ts).
vi.mock("@/lib/signup-policy", () => ({
  evaluateSignup: async () => ({ allowed: true, reason: "open" }),
}));

import { auth } from "@/lib/auth";
import { deriveSignInCode } from "@/lib/login-proof";

let n = 0;
const nextEmail = () => `revoke${++n}@example.com`;

function lastCode(to: string): string {
  const mail = [...sent].reverse().find((m) => m.to === to);
  const link = mail?.text?.match(/https?:\/\/\S+/)?.[0] ?? "";
  return deriveSignInCode(new URL(link).searchParams.get("token") ?? "");
}

/** Signs in with an emailed code and returns the session cookie it set. */
async function signInOnce(email: string): Promise<string> {
  await auth.api.signInMagicLink({
    body: { email, callbackURL: "/post-auth" },
    headers: new Headers(),
    asResponse: true,
  });
  const res = await auth.api.signInEmailOTP({
    body: { email, otp: lastCode(email) },
    headers: new Headers(),
    asResponse: true,
  });
  expect(res.status).toBe(200);
  return cookieHeader(res);
}

/** The `name=value` part of every Set-Cookie entry, joined for a request. */
const cookieHeader = (res: Response) =>
  res.headers
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");

const sessionOf = (cookie: string) =>
  auth.api.getSession({ headers: new Headers({ cookie }) });

const userId = (email: string) =>
  (memDb.user as { id: string; email: string }[]).find(
    (u) => u.email === email
  )?.id;

beforeEach(() => {
  sent.length = 0;
  vi.useRealTimers();
});

describe("session revocation is immediate", () => {
  it("cookie cache is off", () => {
    expect(auth.options.session?.cookieCache?.enabled).toBe(false);
  });

  it("a live session resolves and a deleted one does not", async () => {
    const email = nextEmail();
    const cookie = await signInOnce(email);

    const live = await sessionOf(cookie);
    expect(live?.user.email).toBe(email);

    const id = userId(email);
    memDb.session = (memDb.session as { userId: string }[]).filter(
      (s) => s.userId !== id
    );
    expect(await sessionOf(cookie)).toBeNull();
  });

  it("revoking one session leaves the other", async () => {
    const email = nextEmail();
    const first = await signInOnce(email);
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() + 60_000);
    const second = await signInOnce(email);

    const id = userId(email);
    const mine = (memDb.session as { userId: string }[]).filter(
      (s) => s.userId === id
    );
    expect(mine).toHaveLength(2);
    // Revoke the fresh session: a cookie cache would still serve its signed
    // session_data cookie, so this only passes when every read hits the DB.
    memDb.session = (memDb.session as unknown[]).filter((s) => s !== mine[1]);

    expect(await sessionOf(second)).toBeNull();
    expect((await sessionOf(first))?.user.email).toBe(email);
  });
});
