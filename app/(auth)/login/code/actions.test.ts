import { beforeEach, describe, expect, it, vi } from "vitest";

class Redirect extends Error {
  constructor(readonly url: string) {
    super(`redirect:${url}`);
  }
}

const h = vi.hoisted(() => ({
  getFallbackCode: vi.fn(),
  set: vi.fn(),
  del: vi.fn(),
  findUser: vi.fn(),
  policy: vi.fn(),
  jar: {} as Record<string, string>,
}));

vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Redirect(url);
  },
}));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    set: h.set,
    get: (n: string) => (h.jar[n] ? { value: h.jar[n] } : undefined),
  }),
}));
vi.mock("@/lib/login-fallback", () => ({ getFallbackCode: h.getFallbackCode }));
vi.mock("@/lib/signup-policy", () => ({ evaluateSignup: h.policy }));
vi.mock("@/lib/auth", () => ({
  auth: {
    $context: Promise.resolve({
      internalAdapter: {
        findUserByEmail: h.findUser,
        deleteVerificationByIdentifier: h.del,
      },
    }),
  },
}));
vi.mock("@/lib/env", () => ({
  env: { NODE_ENV: "test", APP_SECRET: "test-secret-0000000000000000000000" },
}));

import { LOGIN_PROOF_COOKIE } from "@/lib/login-proof";
import { continueInThisBrowser } from "./actions";

const VERIFY_URL =
  "/api/auth/magic-link/verify?token=tok12345&callbackURL=%2Fpost-auth&errorCallbackURL=%2Flogin";

async function redirectUrl(token: string): Promise<string> {
  const formData = new FormData();
  formData.set("token", token);
  try {
    await continueInThisBrowser(formData);
  } catch (e) {
    if (e instanceof Redirect) return e.url;
    throw e;
  }
  throw new Error("expected a redirect");
}

describe("continueInThisBrowser", () => {
  beforeEach(() => {
    h.getFallbackCode.mockReset();
    h.set.mockReset();
    h.del.mockReset();
    h.policy.mockReset();
    h.findUser.mockReset();
    h.findUser.mockResolvedValue({ user: { id: "u1" } });
    h.jar = {};
    h.getFallbackCode.mockResolvedValue({
      ok: true,
      code: "123456",
      email: "a@x.io",
    });
  });

  it("sends errors to /login", async () => {
    expect(await redirectUrl("tok12345")).toBe(VERIFY_URL);
  });

  it("invalid fallback still goes to /login/code?token=invalid", async () => {
    h.getFallbackCode.mockResolvedValue({ ok: false });

    expect(await redirectUrl("tok12345")).toBe("/login/code?token=invalid");
  });

  it("refused new user keeps the link and code usable", async () => {
    h.findUser.mockResolvedValue(null);
    h.policy.mockResolvedValue({ allowed: false });

    expect(await redirectUrl("tok12345")).toBe(
      "/login/code?token=tok12345&error=SIGNUP_INVITE_ONLY"
    );
    expect(h.del).not.toHaveBeenCalled();
    expect(h.set).not.toHaveBeenCalled();
  });

  it("invited new user continues in this browser", async () => {
    h.findUser.mockResolvedValue(null);
    h.jar = { pending_join_token: "tokJ" };
    h.policy.mockResolvedValue({ allowed: true, reason: "invite_link" });

    expect(await redirectUrl("tok12345")).toBe(VERIFY_URL);
    expect(h.policy).toHaveBeenCalledWith({
      email: "a@x.io",
      emailVerified: true,
      pendingJoinToken: "tokJ",
      pendingInviteToken: null,
    });
    expect(h.del).toHaveBeenCalledWith("sign-in-otp-a@x.io");
  });

  it("existing user skips the policy", async () => {
    expect(await redirectUrl("tok12345")).toBe(VERIFY_URL);
    expect(h.policy).not.toHaveBeenCalled();
    // The code is retired so it can't also be used in the other browser, and
    // this browser gets the proof that it now owns the login.
    expect(h.del).toHaveBeenCalledWith("sign-in-otp-a@x.io");
    expect(h.set).toHaveBeenCalledWith(
      LOGIN_PROOF_COOKIE,
      expect.any(String),
      expect.objectContaining({ httpOnly: true, path: "/" })
    );
  });

  it("passes this browser's pending invite token to the policy", async () => {
    h.findUser.mockResolvedValue(null);
    h.jar = { pending_invite_token: "tokI" };
    h.policy.mockResolvedValue({ allowed: true, reason: "invite_token" });

    expect(await redirectUrl("tok12345")).toBe(VERIFY_URL);
    expect(h.policy).toHaveBeenCalledWith({
      email: "a@x.io",
      emailVerified: true,
      pendingJoinToken: null,
      pendingInviteToken: "tokI",
    });
  });

  it("fails closed when the policy throws: the code stays valid", async () => {
    h.findUser.mockResolvedValue(null);
    h.policy.mockRejectedValue(new Error("db down"));

    await expect(redirectUrl("tok12345")).rejects.toThrow("db down");
    expect(h.del).not.toHaveBeenCalled();
    expect(h.set).not.toHaveBeenCalled();
  });
});
