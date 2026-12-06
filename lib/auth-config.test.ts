import { beforeEach, describe, expect, it, vi } from "vitest";
import { getAuthMethods } from "./auth-config";

const h = vi.hoisted(() => ({
  smtp: false,
  signup: false,
  google: false,
  env: { NODE_ENV: "development" as string },
}));

vi.mock("@/lib/env", () => ({ env: h.env }));
vi.mock("@/lib/integration-settings", () => ({
  isGoogleOAuthConfigured: async () => h.google,
  isPasswordSignupEnabled: async () => h.signup,
  isSmtpConfigured: async () => h.smtp,
}));

const BOOLS = [false, true];

describe("getAuthMethods", () => {
  beforeEach(() => {
    h.smtp = false;
    h.signup = false;
    h.google = false;
    h.env.NODE_ENV = "development";
  });

  describe("the 16 combinations", () => {
    for (const S of BOOLS) {
      for (const U of BOOLS) {
        for (const G of BOOLS) {
          for (const P of BOOLS) {
            it(`SMTP=${S} sign-up=${U} Google=${G} production=${P}`, async () => {
              h.smtp = S;
              h.signup = U;
              h.google = G;
              h.env.NODE_ENV = P ? "production" : "development";
              expect(await getAuthMethods()).toEqual({
                google: G,
                magicLink: S || !P,
                passwordSignup: U,
                passwordReset: S,
                requiresEmailVerification: S,
              });
            });
          }
        }
      }
    }
  });
});
