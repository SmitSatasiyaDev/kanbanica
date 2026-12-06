import { beforeEach, describe, expect, it, vi } from "vitest";
import ForgotPasswordPage from "./forgot-password/page";
import ResetPasswordPage from "./reset-password/page";

const h = vi.hoisted(() => ({
  methods: {
    google: false,
    magicLink: true,
    passwordSignup: false,
    passwordReset: true,
    requiresEmailVerification: true,
  },
}));

vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
  redirect: (url: string) => {
    throw new Error(`REDIRECT:${url}`);
  },
}));
vi.mock("@/lib/auth-config", () => ({ getAuthMethods: async () => h.methods }));
vi.mock("@/lib/authz", () => ({ getCurrentSession: async () => null }));
vi.mock("./_components/auth-shell", () => ({ AuthShell: () => null }));
vi.mock("./_components/forgot-password-form", () => ({
  ForgotPasswordForm: () => null,
}));
vi.mock("./_components/reset-password-form", () => ({
  ResetPasswordForm: () => null,
}));

function setMethods(passwordReset: boolean, passwordSignup: boolean) {
  h.methods = {
    ...h.methods,
    passwordReset,
    passwordSignup,
    requiresEmailVerification: passwordReset,
  };
}

const resetProps = { searchParams: Promise.resolve({ token: "t" }) };

describe("password reset pages follow SMTP only", () => {
  beforeEach(() => setMethods(true, false));

  it("forgot-password renders with SMTP on and the switch off", async () => {
    setMethods(true, false);
    expect(await ForgotPasswordPage()).toBeTruthy();
  });

  it("forgot-password 404s without SMTP", async () => {
    setMethods(false, true);
    await expect(ForgotPasswordPage()).rejects.toThrow("NOT_FOUND");
  });

  it("reset-password renders with SMTP on and the switch off", async () => {
    setMethods(true, false);
    expect(await ResetPasswordPage(resetProps)).toBeTruthy();
  });

  it("reset-password 404s without SMTP", async () => {
    setMethods(false, true);
    await expect(ResetPasswordPage(resetProps)).rejects.toThrow("NOT_FOUND");
  });
});
