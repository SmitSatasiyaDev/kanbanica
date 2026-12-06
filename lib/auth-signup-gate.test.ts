import { memoryAdapter } from "better-auth/adapters/memory";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  signup: { enabled: false },
  smtp: { configured: false },
  policy: vi.fn(async (_input: unknown) => ({ allowed: false }) as unknown),
  sent: [] as { to: string; subject: string; html: string; text?: string }[],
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
// The per-account sign-in limit reads the database; this file has none.
vi.mock("@/lib/rate-limit-db", () => ({
  peekRateLimit: async () => ({ ok: true, retryAfter: 0, key: "k" }),
  consumeRateLimits: async () => [],
}));
vi.mock("@/lib/audit", () => ({ audit: vi.fn() }));
vi.mock("@/lib/email", () => ({
  enqueueEmail: vi.fn(
    async (m: { to: string; subject: string; html: string; text?: string }) => {
      h.sent.push(m);
    }
  ),
}));
vi.mock("@/lib/email/templates/verify-email", () => ({
  verifyEmailTemplate: async ({ verifyUrl }: { verifyUrl: string }) => ({
    html: "",
    text: verifyUrl,
  }),
}));
vi.mock("@/lib/integration-settings", () => ({
  getGoogleOAuthSettings: async () => null,
  isPasswordSignupEnabled: async () => h.signup.enabled,
  isSmtpConfigured: async () => h.smtp.configured,
}));
vi.mock("@/lib/signup-policy", () => ({
  evaluateSignup: (input: unknown) => h.policy(input),
}));

import { auth } from "@/lib/auth";
import { clientIpHeaders } from "@/lib/client-ip/test-helpers";
import { getFallbackCode } from "@/lib/login-fallback";
import {
  deriveSignInCode,
  LOGIN_PROOF_COOKIE,
  loginProof,
} from "@/lib/login-proof";
import { validateUserInfoGate } from "@/lib/signup-gate";

const ALLOW = { allowed: true, reason: "invited_email" };
const REFUSE = { allowed: false };
const PASSWORD = "correct-horse-battery";

let n = 0;
const nextEmail = () => `gate${++n}@example.com`;
let ip = 0;
/**
 * A fresh client address per request keeps the per-IP limiter out of the way.
 * Sent on the internal header server.mjs would set (lib/client-ip/header.ts).
 */
const nextIp = () =>
  clientIpHeaders(`10.0.${Math.floor(++ip / 250)}.${ip % 250}`);

const rows = (k: string) => h.memDb[k] as Record<string, unknown>[];
const usersWith = (email: string) => rows("user").filter((u) => u.email === email);

function lastLink(to: string): string {
  const mail = [...h.sent].reverse().find((m) => m.to === to);
  return mail?.text?.match(/https?:\/\/\S+/)?.[0] ?? "";
}
const tokenOf = (email: string) =>
  new URL(lastLink(email)).searchParams.get("token") ?? "";

/** Browser A's login-proof cookie, per email (set by the login request). */
const proofs = new Map<string, string>();
async function requestLink(email: string) {
  const res = await auth.api.signInMagicLink({
    body: { email, callbackURL: "/post-auth", errorCallbackURL: "/login" },
    headers: new Headers(nextIp()),
    asResponse: true,
  });
  expect(res.status).toBe(200);
  const m = res.headers
    .get("set-cookie")
    ?.match(new RegExp(`${LOGIN_PROOF_COOKIE}=([^;]+)`));
  if (m) {
    proofs.set(email, m[1]);
  }
}
const openLink = (email: string, extraCookie = "") =>
  auth.handler(
    new Request(lastLink(email), {
      headers: {
        cookie: `${LOGIN_PROOF_COOKIE}=${proofs.get(email)}${extraCookie}`,
        ...nextIp(),
      },
      redirect: "manual",
    })
  );
const signInCode = (email: string) =>
  auth.api.signInEmailOTP({
    body: { email, otp: deriveSignInCode(tokenOf(email)) },
    headers: new Headers(nextIp()),
    asResponse: true,
  });
const post = (path: string, body: Record<string, unknown>) =>
  auth.handler(
    new Request(`http://localhost:3000/api/auth${path}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...nextIp(),
      },
      body: JSON.stringify(body),
    })
  );
const signUp = (email: string) =>
  post("/sign-up/email", { email, password: PASSWORD, name: "Test User" });
const signIn = (email: string, password = PASSWORD) =>
  post("/sign-in/email", { email, password });

/** Per-email resend cooldown: move the clock on before asking again. */
function advanceClock() {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(Date.now() + 60_000);
}

beforeEach(() => {
  h.sent.length = 0;
  h.signup.enabled = false;
  h.smtp.configured = false;
  h.policy.mockReset();
  h.policy.mockResolvedValue(REFUSE);
  vi.useRealTimers();
});

describe("new accounts on an invite-only instance", () => {
  it("new uninvited email: magic link redirects to /login with SIGNUP_INVITE_ONLY", async () => {
    const email = nextEmail();
    await requestLink(email);
    const res = await openLink(email);
    expect(res.status).toBe(302);
    const location = new URL(
      res.headers.get("location") ?? "",
      "http://localhost:3000"
    );
    expect(`${location.pathname}${location.search}`).toMatch(
      /^\/login\?error=SIGNUP_INVITE_ONLY/
    );
    expect(res.headers.get("set-cookie") ?? "").not.toContain("session_token");
    expect(usersWith(email)).toHaveLength(0);
    expect(h.policy).toHaveBeenCalledTimes(1);
    expect(h.policy).toHaveBeenCalledWith({
      email,
      emailVerified: true,
      pendingJoinToken: null,
      pendingInviteToken: null,
    });
  });

  it("new uninvited email: code is refused with 403", async () => {
    const email = nextEmail();
    await requestLink(email);
    const res = await signInCode(email);
    expect(res.status).toBe(403);
    expect(((await res.json()) as { code?: string }).code).toBe(
      "SIGNUP_INVITE_ONLY"
    );
    expect(usersWith(email)).toHaveLength(0);
  });

  it("new invited email: code creates the account", async () => {
    h.policy.mockResolvedValue(ALLOW);
    const email = nextEmail();
    await requestLink(email);
    const res = await signInCode(email);
    expect(res.status).toBe(200);
    const users = usersWith(email);
    expect(users).toHaveLength(1);
    expect(users[0].emailVerified).toBe(true);
  });

  it("magic link forwards the pending_join_token cookie to the policy", async () => {
    const email = nextEmail();
    await requestLink(email);
    await openLink(email, "; pending_join_token=tokJ");
    expect(h.policy).toHaveBeenCalledTimes(1);
    expect(h.policy).toHaveBeenCalledWith(
      expect.objectContaining({ email, pendingJoinToken: "tokJ" })
    );
  });

  it("admin create bypasses the policy", async () => {
    const email = nextEmail();
    await auth.api.createUser({
      body: { email, name: "A", password: PASSWORD },
    });
    expect(usersWith(email)).toHaveLength(1);
    expect(h.policy).not.toHaveBeenCalled();
  });

  it("Google sign-up is gated by the same hook", () => {
    // The OAuth callback cannot be driven offline; lib/signup-gate.test.ts
    // covers the `oauth` source against this same function.
    expect(auth.options.user?.validateUserInfo).toBe(validateUserInfoGate);
  });
});

describe("existing users sign in while invite-only", () => {
  it("existing user: magic link signs in while invite-only, gate not consulted", async () => {
    h.policy.mockResolvedValue(ALLOW);
    const email = nextEmail();
    await requestLink(email);
    expect((await signInCode(email)).status).toBe(200);

    h.policy.mockResolvedValue(REFUSE);
    h.policy.mockClear();
    advanceClock();
    await requestLink(email);
    const res = await openLink(email);
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toContain("/post-auth");
    expect(res.headers.get("set-cookie")).toContain("session_token");
    expect(h.policy).not.toHaveBeenCalled();
  });

  it("existing user: code signs in while invite-only", async () => {
    h.policy.mockResolvedValue(ALLOW);
    const email = nextEmail();
    await requestLink(email);
    expect((await signInCode(email)).status).toBe(200);

    h.policy.mockResolvedValue(REFUSE);
    h.policy.mockClear();
    advanceClock();
    await requestLink(email);
    const res = await signInCode(email);
    expect(res.status).toBe(200);
    expect(res.headers.get("set-cookie")).toContain("session_token");
    expect(h.policy).not.toHaveBeenCalled();
  });

  it("existing user: 'Sign in here instead' signs in while invite-only", async () => {
    h.policy.mockResolvedValue(ALLOW);
    const email = nextEmail();
    await requestLink(email);
    expect((await signInCode(email)).status).toBe(200);

    h.policy.mockResolvedValue(REFUSE);
    h.policy.mockClear();
    advanceClock();
    await requestLink(email);
    // Mirrors continueInThisBrowser (app/(auth)/login/code/actions.ts): look
    // the token up, claim the request for this browser, then verify the link.
    const token = tokenOf(email);
    const fallback = await getFallbackCode(token);
    expect(fallback).toMatchObject({ ok: true, email });
    proofs.set(email, loginProof(token));
    const res = await openLink(email);
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toContain("/post-auth");
    expect(res.headers.get("set-cookie")).toContain("session_token");
    expect(h.policy).not.toHaveBeenCalled();
  });

  it("existing user: password sign-in works while invite-only", async () => {
    h.signup.enabled = true;
    h.policy.mockResolvedValue(ALLOW);
    const email = nextEmail();
    expect((await signUp(email)).status).toBe(200);

    h.signup.enabled = false;
    h.policy.mockResolvedValue(REFUSE);
    h.policy.mockClear();
    expect((await signIn(email)).status).toBe(200);
    expect(h.policy).not.toHaveBeenCalled();
  });
});

describe("password sign-up", () => {
  it("password sign-up while the switch is on reaches the gate as email-password", async () => {
    h.signup.enabled = true;
    h.policy.mockResolvedValue(ALLOW);
    const email = nextEmail();
    expect((await signUp(email)).status).toBe(200);
    expect(h.policy).toHaveBeenCalledTimes(1);
    expect(h.policy).toHaveBeenCalledWith(
      expect.objectContaining({ email, emailVerified: false })
    );
  });

  it("sign-up auto-signs-in while SMTP is absent", async () => {
    h.signup.enabled = true;
    h.policy.mockResolvedValue(ALLOW);
    const res = await signUp(nextEmail());
    expect(res.status).toBe(200);
    expect(res.headers.get("set-cookie")).toContain("session_token");
    expect(((await res.json()) as { token: unknown }).token).not.toBeNull();
  });
});

describe("email verification follows SMTP per request (no restart)", () => {
  it("sign-up requires verification as soon as SMTP is configured", async () => {
    const email = nextEmail();
    h.signup.enabled = true;
    h.smtp.configured = true;
    h.policy.mockResolvedValue(ALLOW);
    const res = await signUp(email);
    expect(res.status).toBe(200);
    expect(((await res.json()) as { token: unknown }).token).toBeNull();
    expect(res.headers.get("set-cookie") ?? "").not.toContain("session_token");
    const mails = h.sent.filter((m) => m.to === email);
    expect(mails).toHaveLength(1);
    expect(mails[0].subject).toContain("Verify your email");

    const blocked = await signIn(email);
    expect(blocked.status).toBe(403);
    expect(((await blocked.json()) as { code?: string }).code).toBe(
      "EMAIL_NOT_VERIFIED"
    );
  });

  it("unverified user can sign in again once SMTP is removed", async () => {
    // Own user: create an unverified account while SMTP is configured.
    const email = nextEmail();
    h.signup.enabled = true;
    h.smtp.configured = true;
    h.policy.mockResolvedValue(ALLOW);
    expect((await signUp(email)).status).toBe(200);
    expect(usersWith(email)[0]?.emailVerified).toBe(false);
    expect((await signIn(email)).status).toBe(403);

    h.smtp.configured = false;
    expect((await signIn(email)).status).toBe(200);
  });

  it("unverified sign-in resends the verification email while SMTP is configured", async () => {
    const email = nextEmail();
    h.signup.enabled = true;
    h.smtp.configured = true;
    h.policy.mockResolvedValue(ALLOW);
    expect((await signUp(email)).status).toBe(200);
    h.sent.length = 0;

    const blocked = await signIn(email);
    expect(blocked.status).toBe(403);
    expect(((await blocked.json()) as { code?: string }).code).toBe(
      "EMAIL_NOT_VERIFIED"
    );
    await vi.waitFor(() =>
      expect(h.sent.filter((m) => m.to === email)).toHaveLength(1)
    );
    expect(h.sent.find((m) => m.to === email)?.subject).toContain(
      "Verify your email"
    );
  });

  it("wrong password sends nothing", async () => {
    const email = nextEmail();
    h.signup.enabled = true;
    h.smtp.configured = true;
    h.policy.mockResolvedValue(ALLOW);
    expect((await signUp(email)).status).toBe(200);
    h.sent.length = 0;

    expect((await signIn(email, "not-the-password-at-all")).status).toBe(401);
    await new Promise((r) => setTimeout(r, 0));
    expect(h.sent.filter((m) => m.to === email)).toHaveLength(0);
  });

  it("SMTP off: unverified user signs in and gets no mail", async () => {
    const email = nextEmail();
    h.signup.enabled = true;
    h.smtp.configured = true;
    h.policy.mockResolvedValue(ALLOW);
    expect((await signUp(email)).status).toBe(200);
    h.sent.length = 0;
    h.smtp.configured = false;

    expect((await signIn(email)).status).toBe(200);
    await new Promise((r) => setTimeout(r, 0));
    expect(h.sent.filter((m) => m.to === email)).toHaveLength(0);
  });
});
