import { describe, expect, it } from "vitest";
import type { AuthMethods } from "./auth-config";
import {
  ADMIN_RESET_NOTE,
  LOGIN_SUBTITLE_PASSWORD_ONLY,
  LOGIN_SUBTITLE_WITH_LINK,
  loginFormLayout,
  WRONG_PASSWORD_HINT,
} from "./login-form-layout";

const BOOLS = [false, true];

function methods(
  google: boolean,
  magicLink: boolean,
  passwordReset: boolean,
  passwordSignup: boolean
): AuthMethods {
  return {
    google,
    magicLink,
    passwordReset,
    passwordSignup,
    requiresEmailVerification: passwordReset,
  };
}

describe("loginFormLayout", () => {
  describe("the 16 combinations", () => {
    for (const google of BOOLS) {
      for (const magicLink of BOOLS) {
        for (const passwordReset of BOOLS) {
          for (const passwordSignup of BOOLS) {
            it(`google=${google} magicLink=${magicLink} reset=${passwordReset} signup=${passwordSignup}`, () => {
              const layout = loginFormLayout(
                methods(google, magicLink, passwordReset, passwordSignup)
              );
              expect(layout.forgotPassword).toBe(passwordReset);
              expect(layout.magicLinkButton).toBe(magicLink);
              expect(layout.google).toBe(google);
              expect(layout.subtitle).toBe(
                magicLink
                  ? LOGIN_SUBTITLE_WITH_LINK
                  : LOGIN_SUBTITLE_PASSWORD_ONLY
              );
              expect(layout.wrongPasswordHint).toBe(
                magicLink ? WRONG_PASSWORD_HINT : null
              );
              expect(layout.adminResetNote).toBe(
                magicLink || passwordReset ? null : ADMIN_RESET_NOTE
              );
            });
          }
        }
      }
    }
  });

  it("the sign-up switch changes nothing", () => {
    for (const google of BOOLS) {
      for (const magicLink of BOOLS) {
        for (const passwordReset of BOOLS) {
          expect(
            loginFormLayout(methods(google, magicLink, passwordReset, true))
          ).toEqual(
            loginFormLayout(methods(google, magicLink, passwordReset, false))
          );
        }
      }
    }
  });

  it("the layout has no sign-up control", () => {
    const layout = loginFormLayout(methods(true, true, true, true));
    expect(Object.keys(layout).sort()).toEqual([
      "adminResetNote",
      "forgotPassword",
      "google",
      "magicLinkButton",
      "subtitle",
      "wrongPasswordHint",
    ]);
  });

  it("uses the agreed copy", () => {
    expect(LOGIN_SUBTITLE_WITH_LINK).toBe(
      "Sign in with your password, or get a magic link by email."
    );
    expect(LOGIN_SUBTITLE_PASSWORD_ONLY).toBe(
      "Sign in with your email and password."
    );
    expect(WRONG_PASSWORD_HINT).toBe(
      `Haven't set a password? Use "Email me a magic link instead".`
    );
  });
});
