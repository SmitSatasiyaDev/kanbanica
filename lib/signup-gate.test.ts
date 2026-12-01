import { beforeEach, describe, expect, it, vi } from "vitest";

// The Better Auth `user.validateUserInfo` gate: only brand-new, non-admin
// user rows are checked against the sign-up policy.

const h = vi.hoisted(() => ({ evaluateSignup: vi.fn() }));

vi.mock("@/lib/signup-policy", () => ({ evaluateSignup: h.evaluateSignup }));

import { SIGNUP_INVITE_ONLY_MESSAGE } from "@/lib/auth-errors";
import { validateUserInfoGate } from "@/lib/signup-gate";

type GateArgs = Parameters<typeof validateUserInfoGate>;
type GateData = GateArgs[0];

function ctxWith(cookies: Record<string, string> = {}): GateArgs[1] {
  return {
    getCookie: (k: string) => cookies[k] ?? null,
  } as unknown as GateArgs[1];
}

const user = (over: Record<string, unknown> = {}) =>
  ({ email: "a@x.io", emailVerified: true, ...over }) as GateData["user"];

beforeEach(() => {
  h.evaluateSignup.mockReset().mockResolvedValue({ allowed: false });
});

describe("validateUserInfoGate", () => {
  it("gate ignores sign-in and link-account actions", async () => {
    expect(
      await validateUserInfoGate(
        {
          user: user(),
          source: {
            action: "sign-in",
            method: "oauth",
            oauth: { providerId: "google" },
          },
        },
        ctxWith()
      )
    ).toBeUndefined();
    expect(
      await validateUserInfoGate(
        {
          user: user(),
          source: {
            action: "link-account",
            method: "oauth",
            oauth: { providerId: "google" },
          },
        },
        ctxWith()
      )
    ).toBeUndefined();
    expect(h.evaluateSignup).not.toHaveBeenCalled();
  });

  it("admin create is always allowed", async () => {
    expect(
      await validateUserInfoGate(
        { user: user(), source: { action: "create-user", method: "admin" } },
        ctxWith()
      )
    ).toBeUndefined();
    expect(h.evaluateSignup).not.toHaveBeenCalled();
  });

  it("refused create returns the invite-only error", async () => {
    const res = await validateUserInfoGate(
      {
        user: user(),
        source: {
          action: "create-user",
          method: "oauth",
          oauth: { providerId: "google" },
        },
      },
      ctxWith()
    );

    expect(res).toEqual({
      error: "SIGNUP_INVITE_ONLY",
      errorDescription: SIGNUP_INVITE_ONLY_MESSAGE,
    });
  });

  it("allowed create passes", async () => {
    h.evaluateSignup.mockResolvedValue({
      allowed: true,
      reason: "invited_email",
    });

    expect(
      await validateUserInfoGate(
        {
          user: user(),
          source: { action: "create-user", method: "magic-link" },
        },
        ctxWith()
      )
    ).toBeUndefined();
  });

  it("gate passes both pending cookies to the policy", async () => {
    await validateUserInfoGate(
      {
        user: user({ email: "A@X.io", emailVerified: true }),
        source: { action: "create-user", method: "email-otp" },
      },
      ctxWith({ pending_join_token: "j1", pending_invite_token: "i1" })
    );

    expect(h.evaluateSignup).toHaveBeenCalledWith({
      email: "a@x.io",
      emailVerified: true,
      pendingJoinToken: "j1",
      pendingInviteToken: "i1",
    });
  });

  it("passes null tokens and false verification when absent", async () => {
    await validateUserInfoGate(
      {
        user: user({ emailVerified: undefined }),
        source: { action: "create-user", method: "email-password" },
      },
      ctxWith()
    );

    expect(h.evaluateSignup).toHaveBeenCalledWith({
      email: "a@x.io",
      emailVerified: false,
      pendingJoinToken: null,
      pendingInviteToken: null,
    });
  });

  it("missing email is refused without a policy call", async () => {
    for (const email of [undefined, "", "   "]) {
      const res = await validateUserInfoGate(
        {
          user: user({ email }),
          source: { action: "create-user", method: "magic-link" },
        },
        ctxWith()
      );
      expect(res).toEqual({
        error: "SIGNUP_INVITE_ONLY",
        errorDescription: SIGNUP_INVITE_ONLY_MESSAGE,
      });
    }
    expect(h.evaluateSignup).not.toHaveBeenCalled();
  });

  it("a policy error propagates (Better Auth fails closed)", async () => {
    h.evaluateSignup.mockRejectedValue(new Error("db down"));

    await expect(
      validateUserInfoGate(
        {
          user: user(),
          source: { action: "create-user", method: "magic-link" },
        },
        ctxWith()
      )
    ).rejects.toThrow("db down");
  });
});
