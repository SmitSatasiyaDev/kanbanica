import { beforeEach, describe, expect, it, vi } from "vitest";

class Redirect extends Error {
  constructor(readonly url: string) {
    super(`redirect:${url}`);
  }
}

const getFallbackCode = vi.hoisted(() => vi.fn());

vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Redirect(url);
  },
}));
vi.mock("next/headers", () => ({
  cookies: async () => ({ set: vi.fn() }),
}));
vi.mock("@/lib/login-fallback", () => ({ getFallbackCode }));
vi.mock("@/lib/auth", () => ({
  auth: {
    $context: Promise.resolve({
      internalAdapter: { deleteVerificationByIdentifier: vi.fn() },
    }),
  },
}));
vi.mock("@/lib/env", () => ({
  env: { NODE_ENV: "test", APP_SECRET: "test-secret-0000000000000000000000" },
}));

import { continueInThisBrowser } from "./actions";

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
    getFallbackCode.mockReset();
  });

  it("sends errors to /login", async () => {
    getFallbackCode.mockResolvedValue({
      ok: true,
      code: "123456",
      email: "a@x.io",
    });

    expect(await redirectUrl("tok12345")).toBe(
      "/api/auth/magic-link/verify?token=tok12345&callbackURL=%2Fpost-auth&errorCallbackURL=%2Flogin"
    );
  });

  it("invalid fallback still goes to /login/code?token=invalid", async () => {
    getFallbackCode.mockResolvedValue({ ok: false });

    expect(await redirectUrl("tok12345")).toBe("/login/code?token=invalid");
  });
});
