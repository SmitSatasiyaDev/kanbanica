/**
 * Better Auth endpoints that must never be reachable over HTTP.
 *
 * The `emailOTP` plugin is mounted only so `/sign-in/email-otp` can verify the
 * code that `sendMagicLink` mints server-side (the code is never emailed;
 * /login/code shows it when the link is opened in another browser). The
 * plugin also exposes a full OTP password-reset, email-verification and
 * email-change surface. Those routes would let an
 * unauthenticated caller request a code for any email (the sender is a no-op,
 * so the victim sees nothing), brute-force it, and reset the password, which
 * creates a credential account if the user has none.
 *
 * `disabledPaths` is enforced by Better Auth's HTTP router, so these return
 * 404. Server-side calls through `auth.api.*` (e.g. `createVerificationOTP`,
 * which is server-only anyway) are not affected.
 *
 * `/sign-in/email-otp` is deliberately NOT listed: it is the one route in use.
 */
export const DISABLED_AUTH_PATHS = [
  "/email-otp/send-verification-otp",
  "/email-otp/check-verification-otp",
  "/email-otp/verify-email",
  "/email-otp/request-password-reset",
  "/forget-password/email-otp",
  "/email-otp/reset-password",
  "/email-otp/request-email-change",
  "/email-otp/change-email",
];
