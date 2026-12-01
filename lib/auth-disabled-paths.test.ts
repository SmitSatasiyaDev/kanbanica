import { beforeAll, describe, expect, it, vi } from "vitest";
import { DISABLED_AUTH_PATHS } from "@/lib/auth-disabled-paths";

// Importing the real `auth` instance pulls in the DB client, email queue and
// integration settings. None of them are touched by a request that is rejected
// at the router, so inert stand-ins are enough.
vi.mock("@/lib/db", () => ({ db: {} }));
vi.mock("@/lib/email", () => ({ enqueueEmail: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn() }));
vi.mock("@/lib/integration-settings", () => ({
  getGoogleOAuthSettings: vi.fn().mockResolvedValue(null),
  isPasswordSignupEnabled: vi.fn().mockResolvedValue(false),
  isSmtpConfigured: vi.fn().mockResolvedValue(false),
}));

const EXPECTED_DISABLED = [
  "/email-otp/send-verification-otp",
  "/email-otp/check-verification-otp",
  "/email-otp/verify-email",
  "/email-otp/request-password-reset",
  "/forget-password/email-otp",
  "/email-otp/reset-password",
  "/email-otp/request-email-change",
  "/email-otp/change-email",
];

function post(path: string, body: unknown) {
  return new Request(`http://localhost:3000/api/auth${path}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      origin: "http://localhost:3000",
    },
    body: JSON.stringify(body),
  });
}

describe("DISABLED_AUTH_PATHS", () => {
  it("lists every unused emailOTP endpoint", () => {
    expect([...DISABLED_AUTH_PATHS].sort()).toEqual(
      [...EXPECTED_DISABLED].sort()
    );
  });

  it("does not list the code sign-in route", () => {
    expect(DISABLED_AUTH_PATHS).not.toContain("/sign-in/email-otp");
  });
});

describe("auth instance", () => {
  let auth: (typeof import("@/lib/auth"))["auth"];

  // The first import builds the whole Better Auth context; give it room.
  beforeAll(async () => {
    ({ auth } = await import("@/lib/auth"));
  }, 60_000);

  it("is configured with the disabled paths", async () => {
    expect(auth.options.disabledPaths).toEqual(
      expect.arrayContaining(EXPECTED_DISABLED)
    );
    expect(auth.options.disabledPaths).not.toContain("/sign-in/email-otp");
  });

  it.each(EXPECTED_DISABLED)("answers 404 for POST %s", async (path) => {
    const res = await auth.handler(
      post(path, {
        email: "victim@example.com",
        otp: "000000",
        type: "forget-password",
        password: "hunter2hunter2",
      })
    );
    expect(res.status).toBe(404);
  });

  it("still routes /sign-in/email-otp", async () => {
    const res = await auth.handler(
      post("/sign-in/email-otp", { email: "nobody@example.com", otp: "000000" })
    );
    expect(res.status).not.toBe(404);
  });
});
