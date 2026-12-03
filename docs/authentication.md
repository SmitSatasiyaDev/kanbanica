# Authentication

How people sign in, who may create an account, how sessions end, and how platform admins are bootstrapped and managed. This page describes the code as it is today. Operator steps (reverse proxy, upgrade, backups) live in [`DEPLOYMENT.md`](../DEPLOYMENT.md) and are linked rather than repeated.

Kanbanica uses [Better Auth](https://better-auth.com) with the `admin`, `emailOTP` and `magicLink` plugins. The server instance is `lib/auth.ts`; the HTTP handler is `app/api/auth/[...all]/route.ts`.

Related docs: [`integrations.md`](./integrations.md) (SMTP, Google, secrets), [`permission-model.md`](./permission-model.md) (roles, seats, limits), [`mcp.md`](./mcp.md) (API tokens, a separate auth path).

## Contents

1. [Sign-in methods](#1-sign-in-methods)
2. [Sign-up policy (invite-only gate)](#2-sign-up-policy-invite-only-gate)
3. [First admin and bootstrap](#3-first-admin-and-bootstrap)
4. [Email verification](#4-email-verification)
5. [Sessions](#5-sessions)
6. [Invites and join links](#6-invites-and-join-links)
7. [Account deletion](#7-account-deletion)
8. [Platform admins](#8-platform-admins)
9. [Hardening notes](#9-hardening-notes)
10. [Error codes users see](#10-error-codes-users-see)
11. [Environment variables](#11-environment-variables)

---

## 1. Sign-in methods

There are three methods. All of them end in the same `user` and `session` rows (`db/schema/auth.ts`): one account per email address, whatever method created or used it. Which buttons the login page shows is decided per request by `getAuthMethods()` (`lib/auth-config.ts`).

| Method | Needs | Shown on `/login` when |
|---|---|---|
| Magic link, with a 6-digit code fallback | A way to deliver mail (SMTP). Without SMTP the link is only logged to the server console (see below) | Always, while the sign-up switch is off: the form is then just an email field and "Send magic link". While the switch is on, the secondary "Email me a magic link instead" button shows only when SMTP is configured or `NODE_ENV` is not `production` (`methods.magicLink`) |
| Email + password | Nothing | The password sign-up switch is on (see section 2) |
| Google OAuth | Client ID and secret | Both are configured (DB or `.env`) |

Password sign-**in** is always accepted by the server (`/sign-in/email`), even when the sign-up switch is off, so accounts made with `pnpm create:admin` and `/setup` keep working. The login form only shows the password field while the switch is on; the legacy admin login (`/admin/login`) always uses it.

After any method succeeds the browser lands on `/post-auth` (section 6).

### Magic link and sign-in code

Flow:

1. The visitor enters an email on `/login`. The client calls `authClient.signIn.magicLink` with `callbackURL: "/post-auth"` and `errorCallbackURL: "/login"`.
2. `sendMagicLink` in `lib/auth.ts` runs. It applies a per-email throttle, replaces any earlier sign-in code for that email, mints a 6-digit code, sets the `kb_login_proof` cookie on the requesting browser, and queues the email (`enqueueEmail`, sent by the worker).
3. The visitor opens the link. If the browser holds the matching `kb_login_proof` cookie, Better Auth verifies the token and creates the session. A new email creates a user with `emailVerified: true` and a blank name (the name step in `/post-auth` fills it in).
4. If the cookie is missing (the link was opened on another device or browser), the `before` hook on `/magic-link/verify` does not sign anyone in. It redirects to `/login/code?token=...`.

The cross-browser fallback page (`app/(auth)/login/code/page.tsx`):

- Shows the 6-digit code for that link. The code is never emailed or logged; this page is the only place it appears.
- Offers **Sign in here instead** (`continueInThisBrowser`, `app/(auth)/login/code/actions.ts`). That claims the login for the current browser, retires the code so it cannot also be used elsewhere, and hands over to the normal link verification, where the sign-up gate runs again. For a brand-new email that this browser cannot admit (no invitation cookie), it goes back to the code page with an error and keeps the code valid.
- The visitor can instead type the code into the sign-in page in the browser that asked for the link. That calls `signIn.emailOtp` (`/sign-in/email-otp`).
- A link that is invalid, expired or replaced by a newer request shows "Link no longer valid". The page redirects signed-in visitors to `/post-auth`.

How the pieces are built:

| Item | Value | Where |
|---|---|---|
| Link and code lifetime | 10 minutes (600 s) | `SIGN_IN_CODE_TTL_SECONDS`, `lib/auth-code.ts` |
| Code | 6 digits, derived as HMAC-SHA256 of the link token keyed with `APP_SECRET`, so the fallback page can recompute it without storing it in plain text | `deriveSignInCode`, `lib/login-proof.ts` |
| Token storage | SHA-256 only (`storeToken: "hashed"`); the `verification` row is `magic-link:<hash>` | `lib/auth.ts`, `lib/login-fallback.ts` |
| Code storage | Hashed (`storeOTP: "hashed"`); identifier `sign-in-otp-<email>` | `lib/auth.ts` |
| Browser proof | Cookie `kb_login_proof`, HttpOnly, SameSite=Lax, `Secure` in production, 600 s; value is an HMAC of the token | `lib/login-proof.ts` |
| Wrong-code limit | 5 attempts per code (`SIGN_IN_CODE_MAX_ATTEMPTS`) | `lib/auth-code.ts` |
| Email throttle | At most 1 login email per 30 s and 5 per 15 min, per email address, known or unknown | `canSendLoginEmail` |
| Code check throttle | 10 code checks per 15 min per email address | `canVerifyLoginCode` |

A new request replaces the stored code, so the code from an older link stops working. Magic links issued before the move to hashed storage no longer work (they had a 5-minute life anyway).

In development, `sendMagicLink` prints `[magic-link] <email> -> <url>` to the console, so you can sign in without SMTP. That particular log line is skipped when `NODE_ENV=production`.

**Warning: logs are sensitive while SMTP is unconfigured.** The email still goes through `sendEmailViaSmtp`, which, with no SMTP settings, logs `{ subject, text, to }` as `[email:dev]` in production too (`lib/smtp/client.ts`). The `text` contains working magic-link, password-reset, verification and invite URLs. Anyone who can read the worker's logs can use them to sign in or take over an account. Configure SMTP, or restrict access to the logs.

### Email + password

- Password length is 8 to 128 characters (`minPasswordLength`, `maxPasswordLength`), enforced by the server.
- **Sign-up** (`/signup`) exists only while the switch is on; otherwise the route returns 404 and the server rejects `/sign-up/email` with `EMAIL_PASSWORD_SIGN_UP_DISABLED`. The sign-up form never confirms whether an email is already registered: with verification required, a duplicate shows the same "Check your inbox" screen.
- **Password reset** (`/forgot-password`, `/reset-password`) is shown only when password sign-in is shown and SMTP is configured, because the reset link has to be delivered. Completing a reset deletes all of that user's sessions (`revokeSessionsOnPasswordReset`).
- Users who signed up by magic link or Google have no password. They can set one from their profile (`setPasswordAction`, `app/actions/auth.ts`), which refuses to overwrite an existing one. **Change password** passes `revokeOtherSessions: true`, so every other device is signed out and the current session stays.

### Google OAuth

- Enabled when a client ID and secret resolve (database first, then `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`). See [`integrations.md`](./integrations.md#google-oauth).
- The provider is built once at server start, so saving new credentials needs a **restart**.
- The redirect URI to register with Google is `<APP_URL>/api/auth/callback/google` (Better Auth's default callback path; the app sets no custom base path).
- Sign-in is a redirect round trip, which is why the pending-invite cookies use `SameSite=Lax` (section 6).
- If Google returns an email that already belongs to a local account that is not verified, Better Auth refuses to link them and the user returns to `/login` with `account_not_linked`. They sign in another way and verify their email first (section 4).
- Failures from the OAuth callback redirect to `/login?error=<code>` (`onAPIError.errorURL`); the page shows the matching text from `lib/auth-errors.ts`.

---

## 2. Sign-up policy (invite-only gate)

By default nobody can create an account unless they are invited. The policy covers every method, not only password.

Better Auth calls `user.validateUserInfo` inside `createUser` for every method (password, magic link, sign-in code, Google). In `lib/auth.ts` this is `validateUserInfoGate` (`lib/signup-gate.ts`), which delegates to `evaluateSignup` (`lib/signup-policy.ts`).

What the gate checks:

- Only `create-user` actions are judged. Existing users signing in or linking an account are never re-checked.
- Users created through the admin plugin (`source.method === "admin"`) pass, because the admin plugin already checked permissions.
- An empty email is refused.
- Everything else goes through `evaluateSignup`, then is allowed or refused with `SIGNUP_INVITE_ONLY`.
- Errors are not caught on purpose. Better Auth turns a throw into `validation_failed`, so a failing lookup never lets someone in.

`evaluateSignup` runs these checks in order. The first one that allows wins.

| # | Reason | Allowed when |
|---|---|---|
| 1 | `open` | The password sign-up switch is on. The whole instance is then open to every method. |
| 2 | `bootstrap` | No user exists yet (`hasAnyUser()` is false). An empty instance is already claimable through `/setup`. |
| 3 | `invited_email` | The new user's email is **verified** and a workspace has an `INVITED` row for it that has not expired, in an `ACTIVE` workspace. |
| 4 | `invite_token` | The `pending_invite_token` cookie holds a valid per-person invite token for an `INVITED`, unexpired row in an `ACTIVE` workspace, and the row's email is empty or equals the new user's email. |
| 5 | `invite_link` | The `pending_join_token` cookie holds the token of a shared invite link whose state is `active` (not disabled, expired or used up) in an `ACTIVE` workspace. |
| - | refused | None of the above. |

Notes:

- Case 3 needs a verified email because only a verified address proves the person owns the invited mailbox. Magic-link, sign-in-code and verified Google sign-ins are verified; an unverified password user is not.
- Cases 4 and 5 read cookies from the request that creates the user. The browser that opens the magic link, or completes the Google callback, must therefore be the browser that opened the invitation. The fallback page explains this when it happens (section 1).
- For case 5 the gate already requires the link to be `active`, so its expiry and maximum uses are checked here (`lib/signup-policy.ts`). Only seats are checked later, when someone joins a workspace. Creating an account through a link does not consume a link use; the use is consumed when the person joins. See [`permission-model.md`](./permission-model.md).

### The switch

| Layer | Setting | Notes |
|---|---|---|
| Orbit | Orbit > Settings > Authentication (`/orbit/settings/authentication`), column `integration_settings.password_signup_enabled` | Nullable. Saved as `true` or `false` by `saveIntegrationSettingsAction`. |
| `.env` | `ALLOW_PASSWORD_SIGNUP=true` | The fallback while the column is `null`. |

`isPasswordSignupEnabled()` (`lib/integration-settings.ts`) resolves it on every call: database value if set, otherwise `ALLOW_PASSWORD_SIGNUP`, otherwise off. No restart is needed. The switch opens registration for all methods, so while it is on anyone who reaches the instance can create an account by password, magic link or Google. Existing users can always sign in.

---

## 3. First admin and bootstrap

A platform admin is a `user` with `role = "admin"` (`ADMIN_ROLE`, `config/platform.ts`). The first one is created in one of three ways. They are serialized by a Postgres advisory lock, so two of them cannot both succeed.

| Path | How | Result |
|---|---|---|
| `/setup` wizard (default) | `createFirstAdmin` (`app/actions/setup.ts`) on a database with no users | Creates the admin with a verified email and a password, then the wizard signs them in |
| `AUTO_PROMOTE_FIRST_ADMIN=true` | `databaseHooks.user.create.after` in `lib/auth.ts` calls `promoteFirstUserIfAlone` (`lib/first-admin.ts`) | The first user created through Better Auth's create hook becomes admin. On an empty instance there is no UI path to that (see below) |
| CLI | `pnpm create:admin`, `pnpm make:admin` (section 8) | For recovery, or to seed an admin before anyone signs up |

Details:

- `lib/first-admin.ts` exports `lockFirstAdminBootstrap(tx)`. It runs `pg_advisory_xact_lock(hashtext('kanbanica:first-admin'))`, held until the transaction ends. `createFirstAdmin` takes it before counting users. `promoteFirstUserIfAlone` takes it before its update, which only matches when `count(*)` of `user` is exactly 1.
- `AUTO_PROMOTE_FIRST_ADMIN` has no UI path on an empty instance. While no user exists, `/`, `/login`, `/signup`, `/post-auth` and `/admin/login` all redirect to `/setup` (`redirectToSetupIfNeeded`, `lib/setup.ts`), and `createFirstAdmin` inserts the `user` row directly, so Better Auth's create hook never runs. The flag only applies to a user created directly through the auth API.
- `AUTO_PROMOTE_FIRST_ADMIN` therefore promotes only the first user. A later sign-up, or a user added to an instance whose admin was lost, is not promoted. A pre-seeded admin from `create:admin` makes the count 2 or more, so the flag does nothing. It writes an audit entry `user.first_admin_promoted`.
- `createFirstAdmin` re-checks the user count inside the locked transaction. A second submit or a concurrent auto-promotion gets "This instance is already set up."
- `/setup` redirects away once a user exists. `redirectToSetupIfNeeded()` (`lib/setup.ts`) sends `/login`, `/signup`, `/post-auth` and `/admin/login` to `/setup` while the instance is empty. A signed-in admin stays on the wizard so the "Configure services" step keeps working.
- Both web paths work on an invite-only instance, because an empty instance may create its first user (reason `bootstrap` above). Owner of a workspace is separate: the first user becomes workspace Owner through onboarding, so they end up Owner and admin.

See [`DEPLOYMENT.md`](../DEPLOYMENT.md) § 5 for the operator view.

---

## 4. Email verification

`emailAndPassword.requireEmailVerification` is true exactly while SMTP is configured. Without a way to deliver mail, an SMTP-less self-host could never sign in.

The value is not fixed at boot. The `before` hook in `lib/auth.ts` re-resolves `isSmtpConfigured()` on each `/sign-up/email` and `/sign-in/email` request and writes it onto Better Auth's options, so adding or removing SMTP in Settings > Integrations applies with no restart. The boot value (`smtpConfiguredAtBoot`) is only the starting point; if the lookup fails, the current value is kept.

| SMTP | Password sign-up | Password sign-in |
|---|---|---|
| Not configured | Account is created and signed in at once. No email is sent. | Allowed. |
| Configured | A verification email is sent and no session is created until the link is clicked. | Refused with `EMAIL_NOT_VERIFIED` until verified. |

- `emailVerification.sendOnSignIn` is on. An unverified password user who signs in with the right password while SMTP is configured gets a fresh verification email, so the "check your inbox" message is true. With no SMTP nothing is sent.
- `autoSignInAfterVerification` is on: clicking the link signs the user in and sends them to `/post-auth`.
- The same verification email is used for sign-ups and email changes (`user.changeEmail.enabled`), so the copy is neutral.
- Magic-link and sign-in-code sign-ins mark the email verified.
- Verification matters in two other places. Only a verified local account can have Google linked to it later (`account_not_linked` otherwise), and `activatePendingInvites` accepts email invitations only for verified emails (section 6).
- Mail goes through the outbox and the worker (`enqueueEmail` then `lib/worker/handlers/email-send.ts`). The worker process must be running. If SMTP is not configured, `sendEmailViaSmtp` (`lib/smtp/client.ts`) does not send; it writes the message to the server log (`[email:dev]`) and reports status `logged`, in production too. The logged `text` contains working magic-link, reset, verification and invite URLs, so treat worker logs as sensitive while SMTP is unconfigured.
- Accounts made by `/setup` and `pnpm create:admin` are created with a verified email so they can sign in while SMTP is configured.

---

## 5. Sessions

Sessions live in the `session` table. The session cookie cache is **off** (`session.cookieCache.enabled: false` in `lib/auth.ts`), so every session read goes to the database and a revoked session stops working on the next request. Do not turn the cache back on: Server Components cannot refresh the cache cookie, and revocation would lag.

Every revocation path deletes `session` rows:

| Event | Where | What it does |
|---|---|---|
| Sign out | `logoutAction` (`app/actions/auth.ts`), `authClient.signOut()` | Ends the current session |
| Sign out another device | `revokeSessionAction` (`app/actions/profile.ts`) | Deletes one other session of the same user; the current one is skipped |
| Sign out all other devices | `signOutOtherSessionsAction` (`app/actions/profile.ts`) | Deletes every session except the current one |
| Password change | `authClient.changePassword({ revokeOtherSessions: true })` in `components/profile/password-card.tsx` | Keeps this session, deletes the rest |
| Password reset | `revokeSessionsOnPasswordReset: true` in `lib/auth.ts` | Deletes all sessions of the user |
| Ban (Orbit) | `toggleUserBanAction` (`app/actions/orbit-users.ts`) | Sets `banned` and deletes the user's sessions in one transaction |
| Ban (legacy admin) | `app/api/admin/users/[id]/ban/route.ts` | Sets `banned` and deletes the user's sessions |
| Account deletion | `purgeUser` (`lib/user-deletion.ts`) | Deletes sessions, then `account`, then `user` |
| CLI password reset | `upsertAdmin` (`scripts/admin-cli.ts`) | Deletes the user's sessions when it updates an existing account |
| Impersonation expiry | `handleImpersonationCleanup` (job `impersonation.cleanup`, every 5 minutes) | Deletes impersonation sessions older than 1 hour |

Better Auth only blocks creating sessions for a banned user, which is why a ban must also delete the existing rows.

**Live notification stream.** `app/api/me/notifications/stream/route.ts` (SSE) checks the session when it opens and every 60 s afterwards (`SESSION_RECHECK_MS`, `disableRefresh: true`). It closes when the session is gone, so an open stream outlives a revoked session by up to 60 s. A failed lookup is treated as transient and keeps the stream open.

**Lookups.** `getCurrentSession()` and `requireSession()` (`lib/authz.ts`) wrap `auth.api.getSession`. `requireAdmin()` (`lib/authz.ts`) and `getAdminSession()` (`lib/admin-auth.ts`) additionally re-read `role` and `banned` from the `user` row, so a demoted or banned admin loses access on the next request. Likewise the display-name check (`userHasDisplayName`) and `activatePendingInvites` read the user row, not the session object.

---

## 6. Invites and join links

There are two ways in for a new person: a per-person invitation (`/invite/[token]`, emailed) and a shared invite link (`/join/[token]`). Both can be opened while signed out, and both survive the sign-in round trip in an HttpOnly cookie (`lib/pending-join.ts`).

| Cookie | Holds | Set by | Lifetime |
|---|---|---|---|
| `pending_invite_token` | Token from `/invite/[token]` | `app/api/invite/[token]/route.ts` | 1 hour |
| `pending_join_token` | Token from `/join/[token]` | `app/api/join/[token]/route.ts` | 1 hour |

Both are HttpOnly, `SameSite=Lax` (so they survive the Google redirect), `Secure` in production, path `/`. Only tokens matching `^[A-Za-z0-9_-]{1,128}$` are stored, and the destination is always rebuilt from the token, so the cookies cannot cause an open redirect.

### `/post-auth`

Every method ends here (`app/post-auth/page.tsx`). In order:

1. No users yet: redirect to `/setup`. No session: redirect to `/login`.
2. A `pending_invite_token` cookie: redirect to `/api/invite/consume`. That clears the cookie and sends the user to `/invite/<token>?accepted=1`. This runs before the name step, because the invite page asks for the name itself.
3. No display name: redirect to `/complete-profile?next=/post-auth`.
4. `activatePendingInvites()` (`app/actions/workspace.ts`): accepts every unexpired email invitation for the user's email, **only if the user row's email is verified**. An unverified account, for example a password account made while SMTP was off, must accept through the invite link instead.
5. A `pending_join_token` cookie: redirect to `/api/join/consume`. That clears the cookie and redirects to `/join/<token>`.
6. Otherwise: the last workspace the user viewed (if still an active member), else their first active workspace, else `/onboarding`. The landing page inside a workspace follows `getWorkspaceLandingState`.

### Joining is never automatic

- Opening `/join/[token]` signed out only stashes the cookie and goes to `/login`. After sign-in `/api/join/consume` redirects back to `/join/[token]`, a confirmation card with **Join** and **Cancel**. Nothing joins until the user clicks. The card shows an explicit error for a disabled, expired or used-up link and for a full workspace (`link_expired`, `link_exhausted`, `member_limit`, `guest_limit`).
- On `/invite/[token]` the page shows the invitation and an **Accept invitation** button. For a signed-out visitor, accepting sends them through sign-in and back with `?accepted=1`, which records that they already confirmed, so they are not asked twice. Opening the link alone never accepts.
- `acceptInvite` checks the invite is still `INVITED`, not expired, and addressed to the signed-in user's email when it names one. The transition is atomic, so a double click or a concurrent `activatePendingInvites` cannot accept it twice.
- Accepting an invitation is not seat-gated, because a pending invitation already reserves a seat. Joining through a shared link is gated (member or guest limit, link expiry, link maximum uses). See [`permission-model.md`](./permission-model.md) for seats and invite-link controls.

How the invite cookies relate to the sign-up gate: cases 4 and 5 in section 2 read these same cookies, so a brand-new person on an invite-only instance can create an account only with an invitation open in the browser where they finish signing in.

---

## 7. Account deletion

Self-service deletion is `deleteAccountAction` (`app/actions/profile.ts`). Checks run in this order:

1. **Impersonation.** Refused while the session is an impersonation session: "You can't delete an account while impersonating it."
2. **Confirmation.** The user types their email address.
3. **Sole owner.** Refused if the user is the only active OWNER of any workspace (`soleOwnedWorkspaces`, `lib/user-deletion.ts`). They must transfer ownership first.
4. **Recent sign-in.** The current session must have been created within the last 10 minutes (`isRecentSignIn`, `REAUTH_MAX_AGE_MS`, `lib/reauth.ts`; measured from `session.createdAt`, so it is the same for password, magic link and Google). Otherwise the action returns `reauthRequired: true` and asks the user to sign in again. This is checked last so the user only sees it once the other checks would pass.

Then the action writes an audit entry (`profile.account_deleted`), calls `purgeUser` and redirects to `/login`. `purgeUser` deletes the avatar file first (failures are ignored), then runs one transaction over the user's personal data, ending with `session`, `account` and `user`. Comments and activity logs are kept and shown as "Deleted User". The table-by-table order is in `lib/user-deletion.ts`.

An admin removing a user from Orbit uses the same `purgeUser` and the same sole-owner block (`deleteUserAction`, `app/actions/orbit-users.ts`), but has no 10-minute rule and cannot delete their own account there.

---

## 8. Platform admins

### Two panels

| Panel | Path | Access check |
|---|---|---|
| **Orbit** (canonical) | `/orbit` (`app/(orbit)`) | A normal signed-in session. The layout calls `requireAdmin()`, which redirects non-admins to `/dashboard`. Includes users, integrations, queues, email and settings. |
| Legacy admin | `/admin` (`app/admin`) | Its own login page, `/admin/login`, which signs in with email and password, then checks `role === "admin"` and signs the user out if it is not. Pages use `getAdminSession()`. |

Both re-read `role` and `banned` from the database on every request. Platform admins are normal users with extra capabilities: they land in the regular app after sign-in and reach Orbit from the sidebar.

### Impersonation

Available from the legacy admin user page. The button posts to `app/api/admin/users/[id]/impersonate/route.ts`.

- The route calls `auth.api.impersonateUser` server-side and forwards Better Auth's `Set-Cookie` headers. The response body is only `{ url: "/" }`; the session token is never returned.
- Because that server-side call skips Better Auth's own origin check, the route does its own: if the request has an `Origin` header that differs from the `APP_URL` origin, it returns **403** `{ error: "Forbidden" }`. Requests with no `Origin` header are unchanged. Open the admin panel at the `APP_URL` address or impersonation will be refused.
- Sessions last 3600 s (`impersonationSessionDuration` in `lib/auth.ts`), and admins cannot be impersonated (`allowImpersonatingAdmins: false`). The `impersonation.cleanup` job removes leftover impersonation sessions older than an hour. Starting one writes the audit entry `impersonation_started`.
- While `session.impersonatedBy` is set, the workspace layout (`app/(app)/[workspaceId]/layout.tsx`) renders `ImpersonationBanner` with an **Exit impersonation** button, which calls `authClient.admin.stopImpersonating()` and returns to `/admin/users`.
- **Known limitation:** the banner is rendered only inside `[workspaceId]` pages. On `/orbit`, `/admin`, `/onboarding` and the auth pages an impersonated session shows no banner. Account deletion is refused during impersonation (section 7).

### CLI

| Command | Use |
|---|---|
| `pnpm create:admin <email> --password-stdin [name]` | Create an admin with a password, or promote an existing account, set its password, and sign it out everywhere |
| `pnpm make:admin <email>` | Promote an account that already exists (`scripts/make-admin.ts`) |

Behaviour of `create:admin` (`scripts/create-admin.ts`, `scripts/admin-cli.ts`):

- **`--password-stdin`** reads the password from a pipe, drops one trailing newline, and keeps the password out of shell history and the process list. If stdin is a terminal it exits with a usage hint instead of waiting. Passing the password as an argument still works, with a deprecation warning.
- Emails are **lowercased**. An existing account is found ignoring case and its stored email is fixed to lowercase. If two accounts differ only by case, the command stops and changes nothing.
- An existing account is promoted to admin, marked verified, given the new credential password (a Google-only user gets a new `credential` account; the `google` row is left alone), and **all its sessions are deleted**.
- A failed run prints the query text and the database message only, never the bound parameters, so a password hash is not printed.

Run it inside any of the app containers, as shown in [`DEPLOYMENT.md`](../DEPLOYMENT.md) § 5.

---

## 9. Hardening notes

**Unused email-OTP routes answer 404.** The `emailOTP` plugin is mounted only so `/sign-in/email-otp` can verify the code that `sendMagicLink` mints. The plugin's other routes (send, check, verify email, password reset, change email) would let an unauthenticated caller request a code for any email and brute-force it. They are listed in `DISABLED_AUTH_PATHS` (`lib/auth-disabled-paths.ts`) and passed as `disabledPaths`, so the HTTP router returns 404. Server-side `auth.api.*` calls are not affected; `/sign-in/email-otp` is deliberately not listed.

**Hashed magic-link and code storage.** Only SHA-256 of the link token and of the code is stored in `verification`. A database read does not reveal a usable link or code.

**Rate limiting.** Better Auth's limiter is on (`lib/auth.ts`), in-memory, so it suits a single instance. The default is 100 requests per 60 s per client; these paths are stricter:

| Path | Limit per 60 s |
|---|---|
| `/sign-in/magic-link` | 5 |
| `/sign-in/email` | 10 |
| `/sign-up/email` | 5 |
| `/request-password-reset` | 3 |
| `/reset-password` | 5 |
| `/sign-in/email-otp` | 10 |

On top of this, `lib/auth-code.ts` adds per-email limits that do not depend on the source IP (section 1), using the in-memory `lib/rate-limit.ts`. A throttled request returns `TOO_MANY_REQUESTS`.

**Client IP.** The limiter and session records need the real client address. The app finds it automatically; there are no settings. `server.mjs` (what `pnpm start` runs) takes the TCP peer address and, while that address is a trusted hop (loopback, private ranges, link-local, `fc00::/7` or Cloudflare's published ranges), steps one entry left in `X-Forwarded-For`. The first untrusted address is the visitor. `CF-Connecting-IP` is read only when the walk stands on a Cloudflare address. `X-Real-IP`, `Forwarded` and `True-Client-IP` are never read.

The server hands the result to Better Auth in an internal header whose name is random for each process. It deletes any client copy of that header first, and Better Auth reads only that header (`advanced.ipAddress.ipAddressHeaders` in `lib/auth.ts`). A malformed or over-long chain falls back to the last trusted proxy address, so users behind it share one bucket. If the app starts without `server.mjs`, all auth rate limits share one bucket and a warning is logged when the auth module first loads.

The old `CLIENT_IP_HEADER` and `TRUSTED_PROXY_IPS` variables are gone; if still set, the app logs a one-time "no longer used" warning and ignores them. Supported proxies, the nginx requirement, Cloudflare and Docker notes, and the remaining risks are in [`DEPLOYMENT.md`](../DEPLOYMENT.md) § 6, "Client IP and rate limiting".

**Auth table indexes (migration 0042).** `session.user_id`, `account.user_id` and `verification.identifier` are indexed (`session_user_id_idx`, `account_user_id_idx`, `verification_identifier_idx` in `db/schema/auth.ts`). Session revocation, account deletion and the per-email verification lookups use them. Writes to those tables wait while the migration builds the indexes; see [`DEPLOYMENT.md`](../DEPLOYMENT.md) § 8.

**Mixed-case emails.** The gate and the invite checks lower-case emails. Per the `CHANGELOG.md` upgrade notes, an account stored with a mixed-case email is treated as a new user on magic-link and Google sign-in, and an invite-only instance then refuses it. Check with `select email from "user" where email <> lower(email);` and lowercase those rows before upgrading; re-running `pnpm create:admin <email> --password-stdin` fixes an admin's row.

**Audit log.** Auth events written to `audit_logs` include `user.created`, `auth.magic_link_sent`, `auth.password_reset_requested`, `auth.password_reset_completed`, `auth.password_set`, `auth.logout`, `setup.first_admin_created`, `user.first_admin_promoted`, `profile.session_revoked`, `profile.other_sessions_revoked`, `profile.account_deleted`, `orbit.user_banned`, `orbit.user_unbanned` and `impersonation_started`.

---

## 10. Error codes users see

`lib/auth-errors.ts` is client-safe and maps Better Auth codes to the copy shown by the login form, the sign-up form and the `?error=` banner on `/login`. `authErrorMessage(code, fallback)` falls back to "Something went wrong. Please try again." for an unknown code.

| Code | Shown as |
|---|---|
| `SIGNUP_INVITE_ONLY` | You need an invitation to create an account here. Ask a workspace admin to invite this email address, or open your invite link in this browser and sign in again. |
| `validation_failed` | We couldn't create your account right now. Please try again in a moment. (The gate itself failed, so it refused.) |
| `EMAIL_PASSWORD_SIGN_UP_DISABLED`, `signup_disabled` | Registration is disabled on this instance. |
| `EMAIL_NOT_VERIFIED` | Please verify your email address before signing in. Check your inbox for the verification link. |
| `INVALID_EMAIL_OR_PASSWORD` | Incorrect email or password. |
| `PASSWORD_TOO_SHORT` / `PASSWORD_TOO_LONG` | Password must be at least 8 / at most 128 characters. |
| `INVALID_TOKEN` | This link is invalid or has expired. Request a new one. |
| `TOKEN_EXPIRED` | This link has expired. Request a new one. |
| `INVALID_OTP` | Incorrect verification code. Please try again. |
| `OTP_EXPIRED` | Verification code expired. Please request a new code. |
| `TOO_MANY_ATTEMPTS` | Too many attempts. Please request a new code. |
| `TOO_MANY_REQUESTS` (and a bare HTTP 429) | Too many attempts. Please wait a moment and try again. |
| `account_not_linked`, `ACCOUNT_NOT_LINKED` | An account already exists with this email but isn't linked to Google. Sign in with your password or a magic link first, then verify your email to enable Google sign-in. |

`isUserExistsCode()` recognizes `USER_ALREADY_EXISTS` and `USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL`; the sign-up form collapses them into the neutral confirmation screen instead of echoing them.

---

## 11. Environment variables

Settings marked "also in Orbit" can be saved in the database and win over `.env`; see [`integrations.md`](./integrations.md).

| Variable | Purpose |
|---|---|
| `APP_SECRET` | Required. Better Auth's signing secret, the key behind the sign-in code and browser proof HMACs, and the source of the encryption key for saved integration secrets. Rotating it signs everyone out, and saved integration secrets stop decrypting: the Orbit Integrations page and `/login` then fail with an error until you restore the old value or clear the encrypted columns (see [`integrations.md`](./integrations.md#5-secrets-and-app_secret)). Use 32+ characters (`openssl rand -hex 32`); a shorter value logs a warning in production. |
| `APP_URL` | Required in production. Public URL; Better Auth `baseURL`, cookie security, magic-link and callback URLs, and the origin the impersonation route compares against. |
| `ALLOW_PASSWORD_SIGNUP` | Opens registration for every method while the Orbit switch is unset (section 2). Also in Orbit. |
| `AUTO_PROMOTE_FIRST_ADMIN` | `true` or `1`: promote the first user created through the auth create hook to admin. No UI path on an empty instance (section 3). |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `EMAIL_FROM` | Mail delivery; their presence turns email verification on. Also in Orbit. |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Google OAuth. Also in Orbit; restart required. |

A deployment with no sign-in provider configured still starts: `lib/env.ts` runs no "at least one provider" check, because providers can live in the database. With the sign-up switch off, the first admin's password works only at `/admin/login` (the login form hides the password field), and Settings > Integrations can configure the rest from the browser.
