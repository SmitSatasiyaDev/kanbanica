# Single login and one admin panel (0.15.0): design

Owner request (2026-12-06): "the main login for user, make it have password based as well. There should be only one login screen for admin and user both. And from the user panel the admin should be able to [reach] the admin." Owner picked option A (one login, one panel) and said proceed.

## Why
Admins and users should sign in the same way in the same place, and people who set a password must be able to use it. Two admin panels with two logins confuse the owner.

## Today (recon 2026-12-06)
- `/login` (`app/(auth)/_components/auth-form.tsx`, flags from `getAuthMethods()` in `lib/auth-config.ts`) shows the password field only while the password sign-up switch is on (`isPasswordSignupEnabled()`); the server always accepts `/sign-in/email`. Users can set or change a password on Profile (`components/profile/password-card.tsx`), but can't see where to use it. `/forgot-password` and `/reset-password` 404 unless sign-up switch AND SMTP.
- Legacy `app/admin/` has its own login (`app/admin/login`, Better Auth session + role check) and pages only it has: workspaces (+detail), analytics, audit log, support tickets (+detail), help-center CMS, user detail with sessions and impersonation. API in `app/api/admin/**` (`getAdminSession()`, `lib/admin-auth.ts`).
- Orbit (`app/(orbit)/`, `requireAdmin()` in `lib/authz.ts`) uses `/login`; has users, email, queues, integrations, settings. The user app already links to `/orbit` ("Admin Console") for platform admins (`workspace-shell.tsx`, `app-shell.tsx`).

## Goals
1. `/login` always offers email + password sign-in (plus magic link where available, Google where configured), for users and admins alike. Sign-up stays behind its switch and the invite-only gate (unchanged). "Forgot password?" shows whenever SMTP is configured, independent of the sign-up switch; `/forgot-password` and `/reset-password` follow the same rule.
2. One login screen: `/admin/login` redirects to `/login` (keeping any return path); no other login page exists for admins.
3. One admin panel: every `/admin`-only page moves into Orbit (workspaces + detail, analytics, audit log, support tickets + detail, help-center CMS, user detail with sessions and impersonation, merged into Orbit's users page). Orbit's sidebar lists them. Every `/admin/*` URL redirects to its Orbit page. The impersonation banner exits to Orbit. The legacy admin UI (pages, login form, admin sidebar) is removed once redirected; API routes stay where Orbit uses them, all guarded by the same live admin check.
4. From the user app a platform admin reaches Orbit (link exists; keep it, label "Admin Console" everywhere, make sure it is visible in both shells and on mobile).
5. After sign-in, a `?next=/orbit/...` return path is honoured for admins; non-admins never land in Orbit.

## Non-goals
- No change to who can sign up, the invite-only gate, Google OAuth, sessions, or the admin role model.
- No new admin features beyond moving what `/admin` has.

## Anti-goals
- Never show password sign-in in a way that lets someone create an account while the sign-up switch is off.
- No page loses a feature in the move; no admin route without the live role + ban check.
- Don't break existing bookmarks (`/admin/...` redirects).

## Approaches
- A (picked): one login, one panel (Orbit absorbs `/admin`). Mid-sized, mostly moving pages.
- B: one login only, both panels stay. Rejected by the owner's pick: two overlapping panels remain.

## Lead's calls (owner can correct)
- Release as 0.15.0, deployed to the owner's server with a DB backup first.
- Legacy-only pages adopt Orbit's layout, tokens and primitives (CLAUDE.md UI rules), not copied verbatim.
- Docs: `docs/authentication.md` (login methods, admin login, Orbit), CLAUDE.md Auth section (impersonation paths), CHANGELOG, DEPLOYMENT upgrade note (no migration expected; `/admin` URLs now redirect). Bug pair in `docs/bugs/` for "password set on Profile but no field to use it on /login".
