import { env } from "@/lib/env";
import {
  isGoogleOAuthConfigured,
  isPasswordSignupEnabled,
  isSmtpConfigured,
} from "@/lib/integration-settings";

/**
 * Which authentication methods this deployment actually has configured
 * (DB config first, `.env` fallback per field — see lib/integration-settings.ts).
 * The login UI is server-gated (`lib/auth.ts`), so the client must be told
 * what to render — otherwise a self-host without Google shows a Google
 * button that can only ever fail.
 */
export type AuthMethods = {
  /** Google OAuth is registered (both client id + secret present). */
  google: boolean;
  /** Magic links can actually be delivered (or console-logged in dev). */
  magicLink: boolean;
  /** Open sign-up: /signup exists and anyone may register. */
  passwordSignup: boolean;
  /** SMTP configured; gates /forgot-password and /reset-password. */
  passwordReset: boolean;
  /**
   * Matches `emailAndPassword.requireEmailVerification`, which the `before`
   * hook in `lib/auth.ts` sets per request from the same SMTP check. When
   * true a new sign-up is NOT auto-signed-in; it must confirm its email first.
   */
  requiresEmailVerification: boolean;
};

export async function getAuthMethods(): Promise<AuthMethods> {
  const [google, smtp, passwordSignup] = await Promise.all([
    isGoogleOAuthConfigured(),
    isSmtpConfigured(),
    isPasswordSignupEnabled(),
  ]);
  return {
    google,
    // In development magic links are printed to the console, so they remain
    // usable without SMTP.
    magicLink: smtp || env.NODE_ENV !== "production",
    passwordSignup,
    passwordReset: smtp,
    requiresEmailVerification: smtp,
  };
}
