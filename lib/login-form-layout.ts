import type { AuthMethods } from "@/lib/auth-config";

/** Subtitle when a magic link can be sent (SMTP on, or not production). */
export const LOGIN_SUBTITLE_WITH_LINK =
  "Sign in with your password, or get a magic link by email.";
/** Subtitle when only the password path can work (production without SMTP). */
export const LOGIN_SUBTITLE_PASSWORD_ONLY =
  "Sign in with your email and password.";
/** Shown under the error alert after a wrong email or password. */
export const WRONG_PASSWORD_HINT = `Haven't set a password? Use "Email me a magic link instead".`;

/**
 * Shown when neither a reset link nor a magic link can be delivered (no SMTP in
 * production), so a forgotten password has no self-service way out.
 */
export const ADMIN_RESET_NOTE =
  "Forgot your password? Ask your admin to reset it.";

export type LoginFormLayout = {
  google: boolean;
  magicLinkButton: boolean;
  forgotPassword: boolean;
  subtitle: string;
  wrongPasswordHint: string | null;
  adminResetNote: string | null;
};

/**
 * What `/login` shows. The password field and "Sign in" button are always
 * there, so they are not part of the layout. The sign-up switch decides only
 * whether `/signup` exists; it never changes this form.
 */
export function loginFormLayout(methods: AuthMethods): LoginFormLayout {
  return {
    google: methods.google,
    magicLinkButton: methods.magicLink,
    forgotPassword: methods.passwordReset,
    subtitle: methods.magicLink
      ? LOGIN_SUBTITLE_WITH_LINK
      : LOGIN_SUBTITLE_PASSWORD_ONLY,
    wrongPasswordHint: methods.magicLink ? WRONG_PASSWORD_HINT : null,
    adminResetNote:
      methods.magicLink || methods.passwordReset ? null : ADMIN_RESET_NOTE,
  };
}
