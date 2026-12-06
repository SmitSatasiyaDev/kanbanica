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
 * The `admin` plugin is mounted for impersonation only. Its HTTP routes
 * (`/api/auth/admin/*`) would let any admin session, including a stolen one,
 * change roles, ban, delete, set passwords and impersonate without going
 * through Orbit's server actions, which hold the last-admin guard
 * (lib/orbit/admin-change-guard.ts), delete the sessions an admin opened as
 * someone else, run purgeUser and write the audit row. So every admin route is
 * switched off except two:
 * - `/admin/stop-impersonating`: the "Exit impersonation" banner calls it.
 * - `/admin/has-permission`: read-only, answers only about the caller.
 * `/admin/list-user-sessions` is off because it returns live session tokens.
 * The app starts impersonation from `app/api/admin/users/[id]/impersonate`
 * (a server-side `auth.api.impersonateUser` call), not over this router.
 * A test (lib/auth-disabled-paths.test.ts) fails when the plugin registers an
 * admin route that is neither listed here nor kept on purpose.
 *
 * `disabledPaths` is enforced by Better Auth's HTTP router (`onRequest`), so
 * these return 404. Server-side calls through `auth.api.*` (e.g.
 * `createVerificationOTP`, `impersonateUser`) do not go through the router and
 * are not affected; the tests prove both.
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
  "/admin/set-role",
  "/admin/get-user",
  "/admin/create-user",
  "/admin/update-user",
  "/admin/list-users",
  "/admin/list-user-sessions",
  "/admin/unban-user",
  "/admin/ban-user",
  "/admin/impersonate-user",
  "/admin/revoke-user-session",
  "/admin/revoke-user-sessions",
  "/admin/remove-user",
  "/admin/set-user-password",
];
