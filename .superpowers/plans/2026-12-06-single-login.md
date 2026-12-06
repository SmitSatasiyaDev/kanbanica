# Kanbanica 0.15.0: One Login, One Admin Panel Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use anthology-superpowers:subagent-driven-development (recommended) or anthology-superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship 0.15.0. `/login` always offers email + password for users and admins, `/admin` and its login fold into Orbit, every `/admin/*` URL redirects to its Orbit page, and a `?next=` return path brings admins back to the Orbit page they asked for.

**Architecture:**
- One pure, client-safe module, `lib/return-path.ts`, decides which `next` values are allowed. `/post-auth` is the only place that follows `next`, and it follows `/orbit` and `/admin` targets only for a live admin.
- A new root `proxy.ts` (Next 16's name for middleware), matched to `/orbit` only, sends requests without a session cookie to `/login?next=<path>`. Server components can't read their own path, so this is the only way Orbit can keep the return path. `requireAdmin()` stays the real check.
- `next.config.mjs` `redirects()` maps every legacy `/admin/*` URL to Orbit (307; the query string passes through). The whole `app/admin/` tree is deleted.
- Moved pages use Orbit's layout, `OrbitPageHeader` and the `components/ui/` primitives. Interactive pages (workspaces, audit log, tickets, help center) stay client components on the existing `/api/admin/**` routes. Read-only pages (Overview, Analytics) and the merged Users pages read on the server through `lib/orbit/*`. Routes nothing calls any more are deleted.
- No migration.

**Tech Stack:** Next.js 16 App Router (`proxy.ts`, `next.config.mjs` redirects), Better Auth 1.7 (`better-auth/cookies` `getSessionCookie`, admin plugin impersonation), Drizzle ORM + PostgreSQL, SWR, Vitest (node env), daisyUI tokens + `components/ui/` primitives, `@phosphor-icons/react`.

**Spec:**
- `.superpowers/plans/2026-12-06-single-login-design.md` (binding: goals, non-goals, anti-goals, the lead's calls).
- `CLAUDE.md` (Auth, UI Components, UI Consistency, Real-time Sync, Bug Fix Documentation), `docs/authentication.md`, `.claude/memory/reference-project-map.md`.

---

## Design decisions (Rulings)

Each ruling gives the decision, why, and *the cost if wrong*.

1. **Base, branch, version, migration.**
   - Branch `feat/single-login` from `main` (v0.14.0 plus records). One PR.
   - Version 0.15.0. No schema change and no migration: `user.role`, `user.banned`, `session`, `audit_logs`, `support_ticket` and the help tables already hold everything. The Release task confirms that `db/migrations/` is untouched (`git diff --stat main -- db/` is empty).
   - *Cost:* none.

2. **The login form: password is always the primary method.**

   | Option | For | Against |
   |---|---|---|
   | (a) Password field always shown, "Sign in" primary, "Email me a magic link instead" secondary (chosen) | Matches the owner's words. It is today's "switch on" layout, which is already built and tested. Works on an instance with no SMTP. | Passwordless users see a field they can't use. Mitigated by the secondary button and a wrong-password hint. |
   | (b) Magic link primary, password behind a "Use a password" toggle | Familiar for passwordless users | The owner's complaint is exactly that the password field can't be found |
   | (c) One button whose label changes with the password field | One control | A changing label is confusing, and Enter does different things |

   - Why (a): today's prod-without-SMTP form shows only "Send magic link", which can never deliver, so `/setup` and `create:admin` users have no way to use their password. That is the bug pair (Task 7).
   - *Cost if wrong:* copy and layout only, inside `lib/login-form-layout.ts` and `auth-form.tsx`.

3. **The `/login` matrix.** Inputs: S = SMTP configured, U = sign-up switch, G = Google configured, P = `NODE_ENV === "production"`. `getAuthMethods()` stays as it is: `magicLink = S || !P`, `passwordReset = S`, `passwordSignup = U`, `google = G`.

   | Element | Shown when | Copy |
   |---|---|---|
   | Google button + divider | G | "Continue with Google" / "or continue with email" (unchanged) |
   | Email field | always | "Email address", placeholder "you@example.com" |
   | Password field | always | "Password", placeholder "Enter your password" |
   | "Forgot password?" link (next to the Password label) | S | "Forgot password?" → `/forgot-password` |
   | Primary submit | always | "Sign in" / "Signing in…" |
   | Secondary ghost button | S or not P | "Email me a magic link instead" / "Sending…" |
   | Subtitle | S or not P | "Sign in with your password, or get a magic link by email." |
   | Subtitle | neither S nor not P (prod, no SMTP) | "Sign in with your email and password." |
   | Wrong-password hint (under the error alert, only on `INVALID_EMAIL_OR_PASSWORD`) | S or not P | `Haven't set a password? Use "Email me a magic link instead".` |
   | Sign-up link | never (unchanged; U only decides whether `/signup` exists) | none |

   - So U changes nothing on `/login`. There are 16 combinations, and the outcome depends on exactly three derived flags: `google`, `magicLink`, `passwordReset`.
   - Submitting with an empty password shows "Enter your password" (existing). The submit button is enabled once the email is valid.
   - *Cost:* none.

4. **Sign-up stays gated (anti-goal 1).**
   - The login form only ever calls `authClient.signIn.email` and `authClient.signIn.magicLink` and never `signUp`. Better Auth's `/sign-in/email` never creates a user: an unknown email answers `INVALID_EMAIL_OR_PASSWORD`.
   - Account creation still goes through `validateUserInfoGate` (magic link, code, Google) and the `before` hook on `/sign-up/email` (`lib/auth.ts`). Neither changes.
   - `/signup` still 404s while U is off.
   - A static test pins the form source: no `"/signup"`, no `signUp.` (Task 3).
   - *Cost:* none.

5. **Forgot and reset password follow SMTP only.**
   - `app/(auth)/forgot-password/page.tsx` and `app/(auth)/reset-password/page.tsx` call `notFound()` when `!methods.passwordReset`. The `passwordSignup` condition is removed. Development without SMTP has no reset: dev uses the console-logged magic link, and the design ties reset to SMTP.
   - Better Auth's reset for a user who has no credential account creates one with the new password. That proves email ownership exactly like a magic link does, it never creates a user, and an unknown email gets the same generic success with nothing sent. This is documented in Task 7, with no code change.
   - *Cost:* none.

6. **Return path (`next`), one module.**
   - `lib/return-path.ts` (pure, no imports):
     - `parseSafePath(raw: unknown): string | null` checks shape only:
       1. A string of 1 to 2048 characters.
       2. Starts with `/`, and the second character is neither `/` nor `\`.
       3. No `\` anywhere, and no character below U+0020 and no U+007F.
       4. `new URL(raw, "http://return.invalid")` keeps origin `http://return.invalid`.
       - Returns `pathname + search + hash` of that URL.
     - `safeReturnPath(raw)` = `parseSafePath`, then refuses these blocked prefixes, matched on a segment boundary (equal, or followed by `/`, `?` or `#`): `/api`, `/_next`, `/login`, `/signup`, `/post-auth`, `/forgot-password`, `/reset-password`, `/complete-profile`, `/setup`, `/admin/login`.
     - `isAdminOnlyPath(path)` is true when the pathname is `/orbit` or `/admin`, or starts with `/orbit/` or `/admin/`.
     - `postAuthUrl(next)` returns `/post-auth`, or `/post-auth?next=${encodeURIComponent(next)}`. `loginUrl(next)` works the same way for `/login`.
     - `singleParam(v: string | string[] | undefined): string | undefined` turns arrays into `undefined`.
   - Carrying it:
     - `/login` reads `next` and sanitizes it with `safeReturnPath`. Google, magic link, resend and password sign-in all use `callbackURL: postAuthUrl(next)`. The password path also does `router.push(postAuthUrl(next))`.
     - `/post-auth` sanitizes `next` again. Never trust the hop.
   - `/post-auth` order (existing steps unchanged, new parts in bold):
     1. Setup check. No session → **`redirect(loginUrl(next))`**.
     2. A pending invite wins; `next` is dropped.
     3. No display name → **`completeProfileUrl(postAuthUrl(next))`**.
     4. `activatePendingInvites()`, then a pending join wins.
     5. **When `next` is set and (`!isAdminOnlyPath(next)` or `await liveAdminRow(userId)`), `redirect(next)`.**
     6. Otherwise the existing landing logic.
   - Where `next` is lost, by design: the cross-browser code page (`/login/code`, `continueInThisBrowser`) and auth error callbacks (`errorCallbackURL: "/login"`). Both fall back to the normal landing.
   - `safeNextPath` (`lib/profile-name.ts`) becomes `parseSafePath(next) ?? "/post-auth"`. Today it accepts `/\evil.com`, which browsers resolve to `//evil.com`. That open redirect on `/complete-profile` is fixed here, and it gets its own bug pair (Task 7). `parseSafePath` is used rather than `safeReturnPath`, because `/complete-profile`'s legitimate target is `/post-auth?next=…`.
   - *Cost:* none.

7. **How Orbit keeps the return path: `proxy.ts`.**

   | Option | For | Against |
   |---|---|---|
   | (a) Root `proxy.ts`, matcher `/orbit` + `/orbit/:path*`; no session cookie → 307 `/login?next=<path+search>` (chosen) | Deterministic, one place. Cookie check only (`getSessionCookie`), no DB. | A new file convention in the repo |
   | (b) Each page passes its own path to `requireAdmin(path)` | No proxy | The layout and the page render in parallel, so whichever redirect wins (with or without `next`) is not defined. Every page must repeat its path. |
   | (c) No `next` for Orbit | Nothing to build | Fails goal 5 |

   - The proxy is optimistic. A present but expired cookie passes it, and then `requireAdmin()` sends the user to `/login` without `next` (rare; acceptable). It never grants access.
   - *Cost if wrong:* the proxy is deleted. Goal 5 then works only for `/admin/login` bookmarks.

8. **Legacy URLs: `next.config.mjs` `redirects()`, all `permanent: false` (307).** Declarative, applied before the proxy and before routing. 307 because browsers cache 308 forever, and the map may change. Next passes the incoming query string through. Entries, in this exact order:

   | Source | Condition | Destination |
   |---|---|---|
   | `/admin/login` | `missing: [{ type: "query", key: "next" }]` | `/login?next=%2Forbit` |
   | `/admin/login` | none | `/login` (its `next` passes through) |
   | `/admin` | | `/orbit` |
   | `/admin/users` | | `/orbit/users` |
   | `/admin/users/:id` | | `/orbit/users/:id` |
   | `/admin/workspaces` | | `/orbit/workspaces` |
   | `/admin/workspaces/:id` | | `/orbit/workspaces/:id` |
   | `/admin/analytics` | | `/orbit/analytics` |
   | `/admin/audit-log` | | `/orbit/audit-log` |
   | `/admin/tickets` | | `/orbit/tickets` |
   | `/admin/tickets/:id` | | `/orbit/tickets/:id` |
   | `/admin/help-center` | | `/orbit/help-center` |
   | `/admin/:path*` | | `/orbit` |

   - An old admin bookmark to `/admin/login` lands in Orbit after sign-in. A non-admin who follows it lands as usual (Ruling 6, step 5).
   - The legacy pages kept their filters in React state, not the URL, so there is no query mapping to do.
   - `/api/admin/**` is not affected (its source prefix is `/api`).
   - *Cost:* none.

9. **One live admin check.**
   - `lib/admin-auth.ts` gains `liveAdminRow(userId: string): Promise<LiveAdmin | null>`, where `type LiveAdmin = { email: string; role: string; banned: boolean }`. It reads `role`, `banned` and `email` from `user` and returns `null` unless `role === ADMIN_ROLE && !banned`.
   - `getAdminSession()` (API routes) and `requireAdmin()` (pages, actions) both call it.
   - `requireAdmin()` sends a signed-in non-admin to `/post-auth` instead of `/dashboard`. `/dashboard` is a leftover scaffold page; see Open questions.
   - *Cost:* none.

10. **How pages move.**

    | Option | For | Against |
    |---|---|---|
    | (a) Port each page as a thin server `page.tsx` (`requireAdmin()`, static `metadata`) plus a client component on the existing `/api/admin/**` routes; read-only pages read on the server (chosen) | Logic and tests of the mutating routes are untouched. Small, disjoint, parallel tasks. "Mostly moving pages" (design). | Two data styles in Orbit |
    | (b) Rewrite everything as server components + server actions | One style | Rewrites ticket, help and force-delete logic that is guarded and tested today. Larger and riskier. Not asked for. |

    - Overview and Analytics drop the self-`fetch(APP_URL + "/api/admin/…")` the legacy pages used. That call breaks when the server can't reach its public URL.
    - Users already lived in Orbit as a server page with server actions, so its merge stays on the server (Ruling 12).
    - *Cost:* none.

11. **`/api/admin/**` after the move.** Every remaining handler calls `getAdminSession()` first (403 `{ error: "Forbidden" }`, unchanged). A static test pins this (Task 1).

    | Route | Fate | Orbit caller |
    |---|---|---|
    | `dashboard` GET | Deleted (Task 6) | Overview reads `getOrbitOverview()` |
    | `analytics/feature-usage` GET | Deleted (Task 6) | Analytics reads `getFeatureUsage()` |
    | `audit-log` GET | Stays | `/orbit/audit-log` |
    | `users` GET | Deleted (Task 4) | `/orbit/users` reads `listOrbitUsers()` |
    | `users/[id]` GET, DELETE | Deleted (Task 4) | Detail reads `getOrbitUserDetail()`; delete is `deleteUserAction` |
    | `users/[id]/ban`, `users/[id]/unban` POST | Deleted (Task 4) | `toggleUserBanAction` |
    | `users/[id]/impersonate` POST | Stays (with its origin check and test) | User detail "Impersonate" |
    | `workspaces` GET, `workspaces/[id]` GET/DELETE | Stay | `/orbit/workspaces`, `/orbit/workspaces/[id]` |
    | `tickets` GET, `tickets/[id]` GET, `messages` POST, `status` PATCH | Stay | `/orbit/tickets`, `/orbit/tickets/[id]` |
    | `tickets/[id]/assign` PATCH | Stays (no UI had it before; unchanged) | none |
    | `support/help` GET/POST, `support/help/[id]` PATCH/DELETE | Stay | `/orbit/help-center` |

    - The deleted user routes duplicated the Orbit actions, with different audit names (`user_banned` against `orbit.user_banned`). One path is left.
    - *Cost:* a script that called a deleted route gets 404. There is no token auth on these routes, so only browser sessions could call them.

12. **Users: one list, one detail, in Orbit.**
    - `/orbit/users` (server):
      - `searchParams` `q`, `status` (`all|active|banned`), `page`, parsed by `parseOrbitUserListParams`: `q` trimmed and at most 100 characters; anything invalid falls back to `"" / all / 1`.
      - A GET `<form>` with `Input name="q"`, a hidden `status` and a "Search" button.
      - Status tabs are `Link`s that keep `q`. 50 rows a page, with pagination links.
      - The email links to `/orbit/users/[id]`. The row actions stay as they are (role, ban, delete).
      - The description shows the total.
    - `/orbit/users/[id]` (server):
      - `getOrbitUserDetail(id)` → `notFound()` when `null`.
      - Header: name (or email), email, a "Back to users" link.
      - Stat cards: "Status", "Role", "Email verified", "Joined". A "Ban reason" box when set.
      - Actions: `UserRoleForm`, `UserBanForm`, "Impersonate" (hidden for the viewer themself and for admin targets, since `allowImpersonatingAdmins: false` would refuse anyway), and `UserDeleteButton` with `afterDeleteHref="/orbit/users"`.
      - "Workspaces (N)": each name links to `/orbit/workspaces/[id]`.
      - "Sessions (N)": unexpired only (`expires_at > now()`), newest first; columns "Created", "Expires", "IP address", "Impersonated by".
    - The actions in `app/actions/orbit-users.ts` revalidate `revalidatePath("/orbit/users", "layout")`, so the detail page refreshes too.
    - *Cost:* none.

13. **Orbit sidebar** (`components/orbit/orbit-nav.ts`, pure data; `components/orbit/orbit-sidebar.tsx` renders it). The look stays: dark rail, emerald active state, mobile drawer.

    | Group label | Items (label → href) |
    |---|---|
    | (none) | "Back to app" → `/post-auth` (above the groups, as today) |
    | (none) | "Overview" → `/orbit` |
    | "People" | "Users" → `/orbit/users`, "Workspaces" → `/orbit/workspaces` |
    | "Support" | "Tickets" → `/orbit/tickets`, "Help center" → `/orbit/help-center` |
    | "Insights" | "Analytics" → `/orbit/analytics`, "Audit log" → `/orbit/audit-log` |
    | "System" | "Email" → `/orbit/email`, "Queues" → `/orbit/queues`, "Integrations" → `/orbit/integrations`, "Settings" → `/orbit/settings` |

    - Icons (keys in data, components in the sidebar):
      - `overview` SquaresFourIcon, `users` UsersIcon, `workspaces` BuildingsIcon, `tickets` LifebuoyIcon, `help` BookOpenIcon
      - `analytics` ChartBarIcon, `audit` ScrollIcon, `email` EnvelopeIcon, `queues` StackIcon, `integrations` PlugsIcon, `settings` GearSixIcon
    - Active: `/orbit` only when the path is exactly `/orbit`; any other item when the path equals its href or starts with `href + "/"`.
    - The header and the mobile top bar say "Admin Console". Sign out goes to `/login`.
    - *Cost:* none.

14. **Impersonation.**
    - It starts from the user detail page (`POST /api/admin/users/[id]/impersonate`). On success `window.location.assign(body.url)` (`"/"`, which sends to `/post-auth`). On failure, a toast shows `body.error ?? "Couldn't impersonate this user."`.
    - `ImpersonationBanner` moves to `components/orbit/impersonation-banner.tsx` and takes `userId`. "Exit impersonation" calls `stopImpersonating()` and goes to `/orbit/users/${userId}`, the page the admin came from. The workspace layout passes `userId={session.user.id}`.
    - The known limitation stays: the banner shows only inside `[workspaceId]` pages.
    - *Cost:* none.

15. **"Admin Console" entry points.**
    - `components/workspace/workspace-shell.tsx` already has an "Admin Console" link to `/orbit` inside the sidebar, which is the mobile drawer below `lg`. No change.
    - `components/scaffold/app-shell.tsx` says "Admin Panel" twice (desktop header and mobile nav). Both become "Admin Console".
    - A static test pins both shells.
    - *Cost:* none.

16. **Dead legacy UI removed (Task 2):**
    - `app/admin/` entirely: `(protected)/layout.tsx`, the 9 pages and `login/` (page + form).
    - `components/admin/admin-sidebar.tsx`.
    - The ADMIN branch and the "/admin/login" sign-out path.
    - `components/admin/` disappears: `orbit-page-header.tsx` and `impersonation-banner.tsx` move to `components/orbit/`.
    - In `auth-form.tsx`: the unused `LoginForm` / `AuthForm` card variant, `DEFAULT_METHODS` and the commented-out sign-up block (Task 3).
    - `scripts/create-admin.ts` prints "Sign in at /login with the password you provided."
    - Porting tasks read the old source with `git show 'v0.14.0:app/admin/(protected)/<path>/page.tsx'`.
    - *Cost:* none.

17. **Orbit sign-up switch copy** (the switch now governs sign-up only).
    - `password-signup-settings-form.tsx`:
      - Title and `aria-label` "Open sign-up".
      - Toasts "Open sign-up turned on." / "Open sign-up turned off."
      - Description: "While on, anyone can create an account with a password, a magic link or Google. While off, a new account needs a workspace invitation or an invite link. Everyone who has an account can always sign in, including with a password they set on their Profile."
    - The Orbit Settings index card for Authentication: "Who can create an account on this instance."
    - *Cost:* none.

---

## Global Constraints

- Follow `CLAUDE.md` on the base branch. Never relax the invite-only gate, `validateUserInfoGate`, the `/sign-up/email` hook or session settings (non-goals).
- Every page under `app/(orbit)/orbit/**` calls `requireAdmin()` itself (a glob test enforces it). Every exported handler under `app/api/admin/**` calls `getAdminSession()` before anything else (a static test enforces it). Both use `liveAdminRow` (Ruling 9).
- `next` is only ever read through `safeReturnPath` / `parseSafePath` (`lib/return-path.ts`). Never `redirect()` or `router.push()` a raw query value.
- No mutation in this plan touches workspace data, so no new `refreshWorkspace` call is needed. Orbit actions keep using `revalidatePath`.
- UI:
  - Only `components/ui/` primitives: Button, Card, Table, Badge, Input, SearchInput, Textarea, Checkbox, Switch, Select, Tabs, Dialog, Alert, Spinner, Label.
  - No native `<select>`, checkbox or date input. Hidden inputs inside server-action forms are fine.
  - No `window.confirm`. Destructive confirms use the standard Dialog layout (TrashIcon in a red circle, title, muted text, full-width Cancel + destructive button).
  - daisyUI tokens only. Replace the legacy `amber-*` / `blue-*` / `red-*` with `warning` / `info` / `error` (`bg-warning/10 border-warning/30`, etc.).
  - `rounded-xl` surfaces, `rounded-md` controls.
  - Orbit's `<main>` already pads (`p-4 sm:p-8`), so ported components add no outer padding.
  - Each page starts with `OrbitPageHeader` (eyebrow, title, description).
  - Sentence case. US English. Copy says "project" where it means a space.
- Client Orbit components fetch with `orbitFetcher` (Task 2). They render `OrbitLoadError` on error, never an endless "Loading…".
- Exact copy (beyond the Rulings):
  - Page headers (eyebrow / title / description):
    - Users: "Admin" / "Users" / "Search accounts, change roles, ban and delete. Open a user for sessions, workspaces and impersonation. {total} users."
    - User detail: "User" / name or email / email.
    - Workspaces: "Admin" / "Workspaces" / "Every workspace on this instance."
    - Workspace detail: "Workspace" / name / `/{slug}`.
    - Analytics: "Admin" / "Analytics" / "Platform usage over the last 30 days."
    - Audit log: "Admin" / "Audit log" / "Admin and security events, newest first."
    - Tickets: "Support" / "Support tickets" / "Requests from users."
    - Ticket detail: ticket number / subject / "{category} · Submitted by {email}".
    - Help center: "Support" / "Help center" / "Articles shown in the in-app help center."
  - Load errors (`orbitLoadErrorMessage`):
    - 401/403: "Your admin access ended. Reload the page to sign in again."
    - 404: "Not found."
    - Anything else: "Couldn't load this page. Try again."
    - Button: "Reload".
  - Empty states: "No users found", "No workspaces found", "No entries found", "No tickets found", "No articles yet", "No messages yet", "No members", "No workspaces", "No active sessions".
  - Workspace force delete:
    - Button "Force delete".
    - Dialog title "Delete this workspace?", text "This permanently deletes {name} and all its data. Type the workspace name to confirm.", confirm "Delete workspace".
    - Error toast `body.error ?? "Couldn't delete this workspace."`.
- Tests are Vitest node-env `*.test.ts` files next to the code. Run them in Docker from the worktree root (never pnpm, node or biome on the host):
  `docker run --rm -v "$PWD":/w -v kanbanica_node_modules:/w/node_modules -w /w node:26-bookworm-slim bash -c 'npm i -g pnpm@12.15.0 >/dev/null 2>&1 && pnpm install --frozen-lockfile >/dev/null && <CMD>'`
  - "Run in Docker: `<CMD>`" below means that command.
  - For `pnpm build`, add `-e DATABASE_URL=postgresql://build:build@localhost:5432/build -e APP_SECRET=build-time-placeholder-value-000000000000 -e NEXT_TELEMETRY_DISABLED=1`.
- `pnpm lint` is advisory. For touched files, `pnpm exec biome check <files>` reports no new findings. `pnpm lint:tokens` passes.
- Work in a worktree under `.claude/worktrees/`. The repo-root checkout stays on `main`.
- Commits end with the session's attribution line. The PR targets `main`.

## Review Focus

1. **A crafted `next`: `//evil.com`, `/\evil.com`, `https://evil.com`, `javascript:alert(1)`, a tab inside the path, an array (`?next=a&next=b`), 3000 characters.**
   - Expected: each one is ignored and the user lands as usual. `/%2F%2Fevil.com` stays a same-origin path.
   - Tests: Task 1, `lib/return-path.test.ts` "rejects scheme-relative, backslash, absolute, control-character, array and over-long values", and `lib/profile-name.test.ts` "safeNextPath refuses a backslash path".
2. **A non-admin (or a banned or just-demoted admin) signs in from `/login?next=/orbit/users` or an old `/admin/login` bookmark.**
   - Expected: the normal workspace landing, never Orbit. An admin lands on `/orbit/users`.
   - Tests: Task 1, `app/post-auth/post-auth-next.test.ts` "an admin follows next into Orbit", "a non-admin never lands in Orbit", "a banned admin is treated as a non-admin", "a pending invite wins over next", "the name step keeps next".
3. **The sign-up switch is off and someone types an unregistered email plus any password; SMTP is on and they use "Forgot password?".**
   - Expected: "Incorrect email or password." with no account created. The forgot page works and sends nothing for an unknown email. `/signup` still 404s.
   - Tests: Task 3, `app/(auth)/password-reset-pages.test.ts` "forgot-password renders with SMTP on and the switch off" and "404s without SMTP", plus `login-form-static.test.ts` "the form never calls sign-up". The existing `lib/auth-signup-gate.test.ts` must pass unchanged.
4. **A legacy bookmark with a query or a deep path: `/admin/users/abc?tab=x`, `/admin/foo/bar`, `/admin/login` with and without `next`.**
   - Expected: `/orbit/users/abc?tab=x`; `/orbit`; `/login?next=%2Forbit`; `/login?next=<given>`.
   - Tests: Task 1, `next.config.test.ts` "maps every legacy admin URL in order" and "never redirects /api/admin".
5. **The admin's session ends (signed out elsewhere, banned, demoted) while a client Orbit page is open.**
   - Expected: the next fetch is 403, and the page shows "Your admin access ended. Reload the page to sign in again." with a Reload button. A signed-out visit to any `/orbit` URL goes to `/login?next=<that URL>`.
   - Tests: Task 2, `components/orbit/orbit-fetcher.test.ts` "a 403 throws OrbitFetchError with status 403" and "maps 403 to the access-ended copy". Task 1, `proxy.test.ts` "a request without a session cookie goes to login with next".

---

## Order and parallelism

| Task | Title | Depends on | Runs in parallel with | Kind |
|------|-------|------------|-----------------------|------|
| 1 | Return path, proxy, legacy redirects, live admin check, `/post-auth` | base | 2 | security |
| 2 | Orbit shell: sidebar, shared client pieces, moves, legacy deletion, Admin Console links | base | 1 | UI, mostly mechanical |
| 3 | Login form, reset gating, sign-up switch copy | 1, 2 | 4, 5, 6, 7 | UI |
| 4 | Users: searchable list, detail with sessions and impersonation | 2 | 3, 5, 6 | UI |
| 5 | Workspaces list and detail | 2 | 3, 4, 6 | UI, mechanical |
| 6 | Overview, Analytics, Audit log | 2 | 3, 4, 5 | UI |
| 7 | Support: tickets, ticket detail, help center | 2 | 3, 4, 5, 6 | UI, mechanical |
| 8 | Docs, CLAUDE.md, bug pairs, DEPLOYMENT | 1 to 7 | none | docs |
| 9 | Integration check and release 0.15.0 | all | none (last) | ops |

Groups:
- **Group A (start at once):** Tasks 1 and 2.
- **Group B (after Task 2 merges; Task 3 also waits for Task 1):** Tasks 3, 4, 5, 6 and 7.
- **Group C:** Task 8.
- **Group D:** Task 9.

File ownership (disjoint):
- Task 1:
  - `lib/return-path.ts` (+test), `lib/profile-name.ts` (+ new test), `lib/admin-auth.ts` (+test), `lib/authz.ts` (+test).
  - `proxy.ts` (+test), `next.config.mjs` (+ `next.config.test.ts`).
  - `app/post-auth/page.tsx`, `app/post-auth/post-auth-invite.test.ts` (call shape only), `app/post-auth/post-auth-next.test.ts`.
  - `app/api/admin/route-guards.test.ts`.
- Task 2:
  - `components/orbit/orbit-nav.ts` (+test), `orbit-sidebar.tsx`, `orbit-fetcher.ts` (+test), `orbit-load-error.tsx`, `orbit-pagination.tsx`.
  - Moves into `components/orbit/`: `orbit-page-header.tsx`, `impersonation-banner.tsx`.
  - Deletes `components/admin/**` and `app/admin/**`.
  - Import-line edits in `app/(orbit)/layout.tsx` and the 11 existing Orbit pages; `app/(app)/[workspaceId]/layout.tsx` (banner import + `userId`).
  - `components/scaffold/app-shell.tsx`, `scripts/create-admin.ts`.
  - Tests: `app/(orbit)/orbit-page-guards.test.ts`, `app/legacy-admin-removed.test.ts`, `app/admin-console-links.test.ts`, plus the banner assertion appended to `app/api/admin/users/[id]/impersonate/route.test.ts`.
- Task 3:
  - `lib/login-form-layout.ts` (+test), `lib/auth-config.ts` (comments only), `lib/auth-config.test.ts`.
  - `app/(auth)/_components/auth-form.tsx`, `app/(auth)/login/page.tsx` (+ `login-page.test.ts`), `app/(auth)/forgot-password/page.tsx`, `app/(auth)/reset-password/page.tsx`.
  - `app/(auth)/password-reset-pages.test.ts`, `app/(auth)/login-form-static.test.ts`.
  - `components/orbit/settings/password-signup-settings-form.tsx`, `app/(orbit)/orbit/settings/page.tsx` (one description string).
- Task 4:
  - `lib/orbit/users.ts` (+test), `lib/orbit/user-list-params.ts` (+test).
  - `app/(orbit)/orbit/users/page.tsx`, `app/(orbit)/orbit/users/[id]/page.tsx` (+ `page.test.ts`).
  - `components/orbit/user-actions.tsx`, `components/orbit/user-impersonate-button.tsx`.
  - `app/actions/orbit-users.ts` (+ its test).
  - Deletes the four user routes (Ruling 11).
- Task 5: `app/(orbit)/orbit/workspaces/**`, `components/orbit/workspaces/**`.
- Task 6:
  - `lib/orbit/overview.ts` (+test), `lib/orbit/analytics.ts` (+test).
  - `app/(orbit)/orbit/page.tsx`, `app/(orbit)/orbit/analytics/page.tsx`, `app/(orbit)/orbit/audit-log/page.tsx`, `components/orbit/audit-log/**`.
  - Deletes `app/api/admin/dashboard/route.ts` and `app/api/admin/analytics/feature-usage/route.ts`.
- Task 7: `app/(orbit)/orbit/tickets/**`, `app/(orbit)/orbit/help-center/**`, `components/orbit/support/**`.
- Task 8: `docs/authentication.md`, `docs/mcp.md`, `DEPLOYMENT.md`, `CLAUDE.md`, `docs/bugs/2026-12-06-*` (4 files).
- Task 9: `package.json`, `CHANGELOG.md`, `README.md` (generated block), `app/(orbit)/orbit-nav-pages.test.ts`.

Every UI task (2 to 7) gets a ui-reviewer check against `CLAUDE.md` UI Components and UI Consistency before merge.

---

### Task 1: Return path, proxy, legacy redirects, live admin check, `/post-auth`

**Model:** sonnet (security-sensitive)

**Files:**
- Create: `lib/return-path.ts`, `lib/return-path.test.ts`, `lib/profile-name.test.ts`, `proxy.ts`, `proxy.test.ts`, `next.config.test.ts`, `app/post-auth/post-auth-next.test.ts`, `app/api/admin/route-guards.test.ts`.
- Modify: `lib/profile-name.ts` (`safeNextPath`), `lib/admin-auth.ts` (+ `liveAdminRow`), `lib/admin-auth.test.ts`, `lib/authz.ts` (`requireAdmin`), `lib/authz.test.ts` (3 redirect expectations), `next.config.mjs` (`redirects()`), `app/post-auth/page.tsx`, `app/post-auth/post-auth-invite.test.ts` (calls now pass `{ searchParams: Promise.resolve({}) }`).

**Interfaces:**
- Produces:
  - `lib/return-path.ts`:
    - `RETURN_PATH_MAX_LENGTH = 2048`
    - `parseSafePath(raw: unknown): string | null`
    - `safeReturnPath(raw: unknown): string | null`
    - `isAdminOnlyPath(path: string): boolean`
    - `postAuthUrl(next: string | null): string`
    - `loginUrl(next: string | null): string`
    - `singleParam(v: string | string[] | undefined): string | undefined`
  - `lib/admin-auth.ts`: `type LiveAdmin = { email: string; role: string; banned: boolean }`; `liveAdminRow(userId: string): Promise<LiveAdmin | null>`; `getAdminSession()` (unchanged signature).
  - `lib/authz.ts`: `requireAdmin()` (unchanged signature; a non-admin → `redirect("/post-auth")`).
  - `proxy.ts`: `proxy(request: NextRequest): NextResponse`; `config = { matcher: ["/orbit", "/orbit/:path*"] }`.
  - `app/post-auth/page.tsx`: `PostAuthPage({ searchParams }: { searchParams: Promise<{ next?: string | string[] }> })`.

- [ ] **Step 1: Write the failing tests.**
  - `lib/return-path.test.ts`:
    ```ts
    it("keeps a same-origin path with query and hash", () => {
      expect(parseSafePath("/orbit/users?status=banned#x")).toBe("/orbit/users?status=banned#x");
      expect(parseSafePath("/a/../orbit")).toBe("/orbit");
      expect(parseSafePath("/%2F%2Fevil.com")).toBe("/%2F%2Fevil.com");
    });
    it("rejects scheme-relative, backslash, absolute, control-character, array and over-long values", () => {
      for (const v of ["//evil.com", "/\\evil.com", "/a\\b", "https://evil.com", "javascript:alert(1)",
        "/\tevil", "/a\u007f", "", "orbit", undefined, null, 42, ["/a"], `/${"a".repeat(2048)}`]) {
        expect(parseSafePath(v)).toBeNull();
      }
    });
    it("safeReturnPath refuses auth and API targets on a segment boundary", () => {
      for (const v of ["/login", "/login?next=/x", "/api/join/consume", "/post-auth", "/admin/login",
        "/complete-profile", "/setup", "/signup", "/forgot-password", "/reset-password/x", "/_next/x"]) {
        expect(safeReturnPath(v)).toBeNull();
      }
      expect(safeReturnPath("/loginx")).toBe("/loginx");
      expect(safeReturnPath("/admin/users")).toBe("/admin/users");
    });
    it("isAdminOnlyPath", () => {
      expect(isAdminOnlyPath("/orbit")).toBe(true);
      expect(isAdminOnlyPath("/orbit/users?x=1")).toBe(true);
      expect(isAdminOnlyPath("/admin")).toBe(true);
      expect(isAdminOnlyPath("/orbital")).toBe(false);
      expect(isAdminOnlyPath("/administrator")).toBe(false);
      expect(isAdminOnlyPath("/ws-1/space/list/l")).toBe(false);
    });
    it("builds encoded post-auth and login URLs", () => {
      expect(postAuthUrl(null)).toBe("/post-auth");
      expect(postAuthUrl("/orbit/users?status=banned")).toBe("/post-auth?next=%2Forbit%2Fusers%3Fstatus%3Dbanned");
      expect(loginUrl("/orbit")).toBe("/login?next=%2Forbit");
      expect(singleParam(["/a", "/b"])).toBeUndefined();
    });
    ```
  - `lib/profile-name.test.ts` (mock `@/lib/db`): "safeNextPath refuses a backslash path" (`"/\\evil.com"` → `"/post-auth"`); "keeps /post-auth with its next" (`"/post-auth?next=%2Forbit"` unchanged); "keeps /join/abc".
  - `next.config.test.ts`:
    - "maps every legacy admin URL in order": `await (await import("./next.config.mjs")).default.redirects()` deep-equals the 13 entries of Ruling 8, each with `permanent: false`.
    - "never redirects /api/admin": no `source` starts with `/api`.
  - `proxy.test.ts`:
    - "a request without a session cookie goes to login with next": `proxy(new NextRequest("http://localhost/orbit/users?status=banned"))` → status 307, `location` ends with `/login?next=%2Forbit%2Fusers%3Fstatus%3Dbanned`.
    - "a request with a session cookie passes": cookie `better-auth.session_token=a.b`, and also `__Secure-better-auth.session_token=a.b` → no `location` header.
    - "matches /orbit only": `config.matcher` equals `["/orbit", "/orbit/:path*"]`.
  - `lib/admin-auth.test.ts`: add "liveAdminRow returns null for a banned admin, a user role and a missing row, and the row for an active admin". The existing `getAdminSession` cases stay green.
  - `lib/authz.test.ts`: the three non-admin cases now expect `redirect("/post-auth")`.
  - `app/post-auth/post-auth-next.test.ts` (same mocks as `post-auth-invite.test.ts`, plus `@/lib/admin-auth` `liveAdminRow` and `@/lib/workspace-landing`):
    - "an admin follows next into Orbit" → `/orbit/users`.
    - "a non-admin never lands in Orbit" (`liveAdminRow` → null) → not `/orbit/users`; it reaches the landing logic.
    - "a banned admin is treated as a non-admin" (same expectation).
    - "a non-admin follows an app path" (`next=/ws-1`) → `/ws-1`.
    - "next=//evil.com is ignored".
    - "a pending invite wins over next" → `/api/invite/consume`.
    - "the name step keeps next" → `completeProfileUrl` receives `/post-auth?next=%2Forbit%2Fusers`.
    - "no session sends to login with next" → `/login?next=%2Forbit%2Fusers`.
  - `app/api/admin/route-guards.test.ts`:
    - "every exported admin handler calls getAdminSession": walk `app/api/admin` for `route.ts` (`readdirSync(dir, { recursive: true })`). For each file, the count of `/export async function (GET|POST|PUT|PATCH|DELETE)\b/g` is at least 1, and the count of `getAdminSession()` is at least that number.
- [ ] **Step 2: Run them to see them fail.** Run in Docker: `pnpm vitest run lib/return-path.test.ts lib/profile-name.test.ts next.config.test.ts proxy.test.ts lib/admin-auth.test.ts lib/authz.test.ts app/post-auth app/api/admin/route-guards.test.ts`. Expected: FAIL (missing modules and new expectations). `route-guards` already passes.
- [ ] **Step 3: Implement.**
  - `lib/return-path.ts` per Ruling 6.
  - `safeNextPath` → `parseSafePath(next) ?? "/post-auth"`.
  - `liveAdminRow` per Ruling 9; `getAdminSession` and `requireAdmin` call it.
  - `proxy.ts`: `getSessionCookie(request)` from `better-auth/cookies`. Without a cookie, `NextResponse.redirect(new URL(loginUrl(pathname + search), request.url))`; otherwise `NextResponse.next()`.
  - `next.config.mjs`: `async redirects()` with Ruling 8's array.
  - `app/post-auth/page.tsx` per Ruling 6 (`next` parsed once at the top with `safeReturnPath(singleParam(...))`).
- [ ] **Step 4: Run the tests to see them pass.** Same command. Expected: PASS. Then run in Docker: `pnpm typecheck && pnpm test`. Expected: PASS.
- [ ] **Step 5: Build check.** Run in Docker (build env vars): `pnpm build`. Expected: success, and the route summary lists the proxy (`ƒ Proxy`). If Next reports an unknown file convention, stop and report; do not rename it to `middleware.ts` without a ruling.
- [ ] **Step 6: Commit** `feat(auth): safe next return path, Orbit proxy, legacy admin redirects`.

**Acceptance:** Review Focus 1, 2 and 4 are pinned by tests. `requireAdmin` and `getAdminSession` share one check.

---

### Task 2: Orbit shell, shared client pieces, legacy deletion, Admin Console links

**Model:** sonnet (UI; the moves and deletions are mechanical)

**Files:**
- Create:
  - `components/orbit/orbit-nav.ts` + `orbit-nav.test.ts`, `components/orbit/orbit-sidebar.tsx`.
  - `components/orbit/orbit-fetcher.ts` + `orbit-fetcher.test.ts`, `components/orbit/orbit-load-error.tsx`, `components/orbit/orbit-pagination.tsx`.
  - `app/(orbit)/orbit-page-guards.test.ts`, `app/legacy-admin-removed.test.ts`, `app/admin-console-links.test.ts`.
- Move (`git mv`, then edit):
  - `components/admin/orbit-page-header.tsx` → `components/orbit/orbit-page-header.tsx`.
  - `components/admin/impersonation-banner.tsx` → `components/orbit/impersonation-banner.tsx` (+ `userId` prop, exit to `/orbit/users/${userId}`).
- Delete: `components/admin/admin-sidebar.tsx`; all of `app/admin/` (11 files listed in Ruling 16).
- Modify:
  - Import lines in `app/(orbit)/layout.tsx` (use `OrbitSidebar`) and the 11 Orbit pages that import `@/components/admin/orbit-page-header`.
  - `app/(app)/[workspaceId]/layout.tsx` (banner import, `userId={session.user.id}`).
  - `components/scaffold/app-shell.tsx` ("Admin Console" ×2), `scripts/create-admin.ts` (one message).
  - `app/api/admin/users/[id]/impersonate/route.test.ts` (append one banner test).

**Interfaces:**
- Produces:
  - `components/orbit/orbit-nav.ts`:
    - `type OrbitNavIcon = "overview" | "users" | "workspaces" | "tickets" | "help" | "analytics" | "audit" | "email" | "queues" | "integrations" | "settings"`
    - `type OrbitNavItem = { href: string; label: string; icon: OrbitNavIcon }`
    - `type OrbitNavGroup = { label: string | null; items: readonly OrbitNavItem[] }`
    - `ORBIT_NAV: readonly OrbitNavGroup[]` (Ruling 13; the first group has label `null` and holds Overview)
    - `isOrbitNavActive(pathname: string, href: string): boolean`
  - `OrbitSidebar({ email }: { email?: string })`.
  - `components/orbit/orbit-fetcher.ts`:
    - `class OrbitFetchError extends Error { status: number }`
    - `orbitFetcher<T>(url: string): Promise<T>` (throws `OrbitFetchError` when `!res.ok`)
    - `orbitLoadErrorMessage(error: unknown): string` (copy in Global Constraints)
  - `OrbitLoadError({ error }: { error: unknown })`: `Alert` `variant="destructive"` with the message and a "Reload" `Button` that calls `window.location.reload()`.
  - `OrbitPagination(props: { page: number; totalPages: number } & ({ onPageChange: (page: number) => void } | { hrefFor: (page: number) => string }))`:
    - Renders nothing when `totalPages <= 1`.
    - Otherwise "Previous" / "Page {page} of {totalPages}" / "Next" as outline `sm` Buttons, as `Link`s when `hrefFor` is given.
  - `OrbitPageHeader` at `@/components/orbit/orbit-page-header`.
  - `ImpersonationBanner({ name, userId }: { name: string; userId: string })`.

- [ ] **Step 1: Write the failing tests.**
  - `orbit-nav.test.ts`:
    - "overview is active only on /orbit": `isOrbitNavActive("/orbit/users", "/orbit") === false`, `isOrbitNavActive("/orbit", "/orbit") === true`.
    - "items match on a segment boundary": `("/orbit/users/abc", "/orbit/users")` → true; `("/orbit/usersx", "/orbit/users")` → false.
    - "the nav lists exactly the Ruling 13 items in order": the flattened labels equal `["Overview","Users","Workspaces","Tickets","Help center","Analytics","Audit log","Email","Queues","Integrations","Settings"]`, the group labels equal `[null,"People","Support","Insights","System"]`, and the hrefs are unique.
  - `orbit-fetcher.test.ts` (stub `globalThis.fetch`):
    - "a 403 throws OrbitFetchError with status 403".
    - "returns parsed JSON on 200".
    - "maps 403 to the access-ended copy": `orbitLoadErrorMessage(new OrbitFetchError(403))` equals the exact copy; a 404 and a plain `Error` map to their copy.
  - `app/(orbit)/orbit-page-guards.test.ts`: "every Orbit page calls requireAdmin". Every `page.tsx` under `app/(orbit)/orbit` (recursive) contains `requireAdmin(`.
  - `app/legacy-admin-removed.test.ts`:
    - "app/admin and components/admin are gone" (`existsSync` false).
    - "no source links to a legacy /admin page": scan `.ts`/`.tsx` under `app/`, `components/`, `lib/`, `hooks/` (skipping test files) for `/["'\`]\/admin(\/|["'\`?])/`. No match is allowed (`/api/admin` does not match).
  - `app/admin-console-links.test.ts`:
    - "both shells link Admin Console to /orbit": `components/workspace/workspace-shell.tsx` and `components/scaffold/app-shell.tsx` contain `Admin Console` and `href="/orbit"`, and neither contains `Admin Panel`.
    - "Orbit header says Admin Console": `orbit-sidebar.tsx` contains it.
  - `impersonate/route.test.ts`, appended: "the exit banner returns to the Orbit user page". `components/orbit/impersonation-banner.tsx` contains `` `/orbit/users/${userId}` `` and not `/admin`.
- [ ] **Step 2: Run them to see them fail.** Run in Docker: `pnpm vitest run components/orbit app/\(orbit\)/orbit-page-guards.test.ts app/legacy-admin-removed.test.ts app/admin-console-links.test.ts 'app/api/admin/users/[id]/impersonate'`. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - The nav data, then `OrbitSidebar`: copy the current `AdminSidebar`, drop `ADMIN_NAV_ITEMS`, `isOrbit` and the `/admin/login` sign-out branch, and render the groups (group label: `text-2xs font-semibold uppercase tracking-wider text-slate-500 px-3 pt-4 pb-1`).
  - The fetcher, error and pagination pieces.
  - Moves and import updates, deletions, app-shell copy, the script message.
- [ ] **Step 4: Run the tests to see them pass.** Run in Docker: same command, then `pnpm typecheck && pnpm lint:tokens && pnpm test`. Expected: PASS.
- [ ] **Step 5: Manual check** (BrowserOS neo, dev server in Docker):
  - The sidebar shows the five groups. Not-yet-built links 404 for now (Tasks 4 to 7).
  - The active state works on `/orbit/settings/github`.
  - Mobile drawer at 390 px.
  - Dark mode.
  - `/admin/queues` → `/orbit` (catch-all).
  - In the workspace app at 390 px, the drawer shows "Admin Console".
- [ ] **Step 6: Commit** `refactor(orbit): grouped sidebar, shared client pieces, remove legacy admin UI`.

**Acceptance:** `app/admin/` and `components/admin/` are gone, Orbit shows the final navigation, and the shared pieces exist for Tasks 4 to 7.

---

### Task 3: Login form, reset gating, sign-up switch copy

**Model:** sonnet (UI + auth)

**Files:**
- Create: `lib/login-form-layout.ts`, `lib/login-form-layout.test.ts`, `lib/auth-config.test.ts`, `app/(auth)/login/login-page.test.ts`, `app/(auth)/password-reset-pages.test.ts`, `app/(auth)/login-form-static.test.ts`.
- Modify:
  - `app/(auth)/_components/auth-form.tsx`, `app/(auth)/login/page.tsx`, `app/(auth)/forgot-password/page.tsx`, `app/(auth)/reset-password/page.tsx`.
  - `lib/auth-config.ts` (doc comments only: `passwordSignup` = "Open sign-up: /signup exists and anyone may register"; `passwordReset` = "SMTP configured; gates /forgot-password and /reset-password").
  - `components/orbit/settings/password-signup-settings-form.tsx`, `app/(orbit)/orbit/settings/page.tsx` (Ruling 17).

**Interfaces:**
- Consumes: Task 1 `safeReturnPath`, `singleParam`, `postAuthUrl`.
- Produces:
  - `lib/login-form-layout.ts` (pure):
    - `type LoginFormLayout = { google: boolean; magicLinkButton: boolean; forgotPassword: boolean; subtitle: string; wrongPasswordHint: string | null }`
    - `loginFormLayout(methods: AuthMethods): LoginFormLayout`
    - The copy constants `LOGIN_SUBTITLE_WITH_LINK`, `LOGIN_SUBTITLE_PASSWORD_ONLY`, `WRONG_PASSWORD_HINT` (Ruling 3).
  - `LoginFormFlat({ methods, next }: { methods: AuthMethods; next: string | null })`.

- [ ] **Step 1: Write the failing tests.**
  - `lib/auth-config.test.ts`: mock `@/lib/integration-settings` and `@/lib/env`. "the 16 combinations": for every S, U, G, P, `getAuthMethods()` equals `{ google: G, magicLink: S || !P, passwordSignup: U, passwordReset: S, requiresEmailVerification: S }`.
  - `lib/login-form-layout.test.ts`:
    - "the 16 combinations": for each combination of `google`, `magicLink`, `passwordReset`, `passwordSignup`:
      - `forgotPassword === passwordReset`
      - `magicLinkButton === magicLink`
      - `google === google`
      - `subtitle` is the `_WITH_LINK` copy iff `magicLink`
      - `wrongPasswordHint` is `WRONG_PASSWORD_HINT` iff `magicLink`, else `null`
    - "the sign-up switch changes nothing": the layout for `passwordSignup` true and false is deep-equal.
    - "the layout has no sign-up control": `Object.keys(layout).sort()` equals `["forgotPassword","google","magicLinkButton","subtitle","wrongPasswordHint"]`.
  - `app/(auth)/login/login-page.test.ts` (mock `getCurrentSession`, `getAuthMethods`, `redirectToSetupIfNeeded`, and `redirect` throwing):
    - "a signed-in visitor with next=/orbit/users goes to /post-auth?next=%2Forbit%2Fusers".
    - "next=//evil.com becomes /post-auth".
    - "next=/login is dropped".
  - `app/(auth)/password-reset-pages.test.ts` (mock `getAuthMethods`, `getCurrentSession`, and `notFound`/`redirect` throwing):
    - "forgot-password renders with SMTP on and the switch off" (`passwordReset: true, passwordSignup: false` → returns an element, no throw).
    - "forgot-password 404s without SMTP" (`passwordReset: false, passwordSignup: true` → `notFound`).
    - The same two for reset-password (with `searchParams` `{ token: "t" }`).
  - `app/(auth)/login-form-static.test.ts`:
    - "the form never calls sign-up": `auth-form.tsx` contains neither `"/signup"` nor `signUp.`.
    - "the form always renders the password field": it contains `name="password"` and not `passwordEnabled`.
    - "every callbackURL carries next": no `callbackURL: "/post-auth"` literal remains, and `postAuthUrl(next)` appears.
- [ ] **Step 2: Run them to see them fail.** Run in Docker: `pnpm vitest run lib/auth-config.test.ts lib/login-form-layout.test.ts 'app/(auth)'`. Expected: FAIL. `sign-in-copy.test.ts` stays green.
- [ ] **Step 3: Implement.**
  - `loginFormLayout`.
  - `auth-form.tsx`:
    - `useLoginForm(methods, next)`. `onSubmit` always takes the password path.
    - `signIn.email({ email, password, callbackURL: postAuthUrl(next) })`, then `router.push(postAuthUrl(next))`.
    - Google, magic link and resend use `callbackURL: postAuthUrl(next)`.
    - On `INVALID_EMAIL_OR_PASSWORD`, show `layout.wrongPasswordHint` as a `text-xs text-base-content/60` line under the alert.
    - Remove `LoginForm`/`AuthForm`, `DEFAULT_METHODS` and the commented sign-up block.
  - `login/page.tsx`:
    - `searchParams: Promise<{ error?: string; next?: string | string[] }>`.
    - `next = safeReturnPath(singleParam(sp.next))`.
    - Signed in → `redirect(postAuthUrl(next))`.
    - Subtitle from `loginFormLayout(methods).subtitle`. Pass `next`.
  - Reset pages: `if (!methods.passwordReset) notFound();`, and update the comment.
  - Ruling 17 copy.
- [ ] **Step 4: Run the tests to see them pass.** Run in Docker: same command, then `pnpm typecheck && pnpm lint:tokens && pnpm test`. Expected: PASS (including `lib/auth-signup-gate.test.ts` unchanged).
- [ ] **Step 5: Manual check** (BrowserOS neo, dev server in Docker, toggling SMTP and the switch in Orbit):
  - Switch off, SMTP off, dev: password field, "Sign in", magic-link button, no "Forgot password?".
  - A `/setup` admin signs in with a password. A wrong password shows the error and the hint.
  - SMTP on: "Forgot password?" shows and `/forgot-password` loads with the switch off.
  - `/signup` 404s with the switch off.
  - `/login?next=/orbit/users` as an admin lands on Orbit Users; as a plain user, on the workspace.
  - Orbit Settings → Authentication shows "Open sign-up".
  - Mobile 390 px. Dark mode is not applicable (`force-light`).
- [ ] **Step 6: Commit** `feat(auth): password sign-in on /login for everyone, reset follows SMTP`.

**Acceptance:** Goals 1 and 5 on the login side. Review Focus 3 pinned.

---

### Task 4: Users: searchable list, detail with sessions and impersonation

**Model:** sonnet

**Files:**
- Create:
  - `lib/orbit/user-list-params.ts` + test, `lib/orbit/users.ts` + `lib/orbit/users.test.ts` (db select-queue mock, pattern of `app/api/admin/workspaces/[id]/route.test.ts`).
  - `app/(orbit)/orbit/users/[id]/page.tsx` + `page.test.ts`, `components/orbit/user-impersonate-button.tsx`.
- Modify: `app/(orbit)/orbit/users/page.tsx`, `components/orbit/user-actions.tsx` (`UserDeleteButton` `afterDeleteHref?: string`), `app/actions/orbit-users.ts` (`revalidatePath("/orbit/users", "layout")` ×3) + `app/actions/orbit-users.test.ts` if it asserts the call.
- Delete: `app/api/admin/users/route.ts`, `app/api/admin/users/[id]/route.ts`, `app/api/admin/users/[id]/ban/route.ts`, `app/api/admin/users/[id]/unban/route.ts`.

**Interfaces:**
- Consumes: Task 2 `OrbitPageHeader`, `OrbitPagination` (`hrefFor`).
- Produces:
  - `type OrbitUserStatus = "all" | "active" | "banned"`
  - `parseOrbitUserListParams(sp: Record<string, string | string[] | undefined>): { q: string; status: OrbitUserStatus; page: number }`
  - `ORBIT_USERS_PAGE_SIZE = 50`
  - `listOrbitUsers(p: { q: string; status: OrbitUserStatus; page: number }): Promise<{ users: OrbitUserRow[]; total: number }>`
    - `OrbitUserRow = { id; name; email; role: string | null; banned: boolean; createdAt: Date }`
    - Search is `ilike` on name or email; `active` = `banned = false`; ordered by `createdAt` desc; `limit`/`offset`.
  - `getOrbitUserDetail(id: string): Promise<{ user: typeof user.$inferSelect; sessions: OrbitSessionRow[]; workspaces: OrbitUserWorkspaceRow[] } | null>`
    - Sessions: `expiresAt > now`, newest first.
    - Workspaces: `workspaceId, workspaceName, role, status, joinedAt`.
  - `UserImpersonateButton({ userId }: { userId: string })`.

- [ ] **Step 1: Write the failing tests.**
  - `user-list-params.test.ts`: "defaults" (`{}` → `{ q: "", status: "all", page: 1 }`); "trims q and caps it at 100"; "unknown status and bad page fall back" (`status=x&page=-3` → `all`, `1`); "arrays are ignored".
  - `users.test.ts`: "detail is null for an unknown id"; "detail returns user, sessions and workspaces from three selects".
  - `users/[id]/page.test.ts` (mock `requireAdmin`, `getOrbitUserDetail`, `notFound`):
    - "guards before reading": the call order is `requireAdmin` then `getOrbitUserDetail`.
    - "an unknown id is notFound".
  - The existing `route-guards.test.ts` and the guard glob keep passing after the deletions.
- [ ] **Step 2: Run them to see them fail.** Run in Docker: `pnpm vitest run lib/orbit 'app/(orbit)/orbit/users' app/actions/orbit-users.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** Ruling 12:
  - The query functions.
  - The list page: GET form, status tabs as `Link`s styled as a segmented control with `Button` `asChild`, a Table, `OrbitPagination` with `hrefFor`.
  - The detail page: port the layout of `git show 'v0.14.0:app/admin/(protected)/users/[id]/page.tsx'` into server markup with Card, Table and Badge.
  - The impersonate button (Ruling 14). `afterDeleteHref`: after a successful delete, `router.push(afterDeleteHref)` instead of `router.refresh()`.
  - Then delete the four routes.
- [ ] **Step 4: Run the tests to see them pass.** Run in Docker: same, then `pnpm typecheck && pnpm lint:tokens && pnpm test`. Expected: PASS.
- [ ] **Step 5: Manual check** (BrowserOS neo):
  - Search by part of an email. Banned tab. Page 2 with more than 50 seeded users.
  - Open a user: sessions and workspaces show.
  - Ban: their sessions vanish and the ban reason shows.
  - Impersonate a member: the banner shows. "Exit impersonation" returns to that user's Orbit page.
  - Delete a user from the detail page: you land on the list.
  - Impersonate is hidden on your own row and on an admin.
  - Mobile 390 px, dark mode.
- [ ] **Step 6: Commit** `feat(orbit): user search and detail with sessions and impersonation`.

**Acceptance:** The legacy users list and detail lose nothing (search, status filter, paging, sessions, workspaces, ban reason, impersonate, delete).

---

### Task 5: Workspaces list and detail (mechanical port)

**Model:** sonnet

**Files:**
- Create:
  - `app/(orbit)/orbit/workspaces/page.tsx` (`requireAdmin()`, `metadata = { title: "Workspaces" }`, renders `<OrbitWorkspacesList />`).
  - `app/(orbit)/orbit/workspaces/[id]/page.tsx` (`requireAdmin()`, `metadata = { title: "Workspace" }`, renders `<OrbitWorkspaceDetail id={id} />`).
  - `components/orbit/workspaces/orbit-workspaces-list.tsx`, `components/orbit/workspaces/orbit-workspace-detail.tsx`.
  - `components/orbit/workspaces/force-delete.ts` + `force-delete.test.ts`.
- Source to port: `git show 'v0.14.0:app/admin/(protected)/workspaces/page.tsx'` and `'…/workspaces/[id]/page.tsx'`. The API routes stay as they are.

**Interfaces:**
- Consumes: Task 2 `orbitFetcher`, `OrbitLoadError`, `OrbitPagination` (`onPageChange`), `OrbitPageHeader`; `useDebouncedSearch` (`hooks/use-debounced-search.ts`), `SearchInput`.
- Produces: `canForceDelete(typed: string, name: string): boolean` (exact match, no trimming, false for an empty name).

- [ ] **Step 1: Write the failing test** `force-delete.test.ts`: "needs the exact name" (`("Acme","Acme")` true; `(" Acme","Acme")`, `("acme","Acme")` and `("","")` false).
- [ ] **Step 2: Run it to see it fail.** Run in Docker: `pnpm vitest run components/orbit/workspaces`. Expected: FAIL.
- [ ] **Step 3: Port.**
  - List: SWR `/api/admin/workspaces?page=&search=` through `orbitFetcher`. Card + Table with columns "Name" (link to `/orbit/workspaces/[id]`, slug below), "Owner" (link to `/orbit/users/[createdBy]`), "Status" (Badge), "Created".
  - Detail: stat cards "Projects", "Tasks", "Comments" (the legacy said "Spaces"; the copy rule says "project"). A Members table with the name linked to `/orbit/users/[userId]` when present.
  - Force delete with the standard `Dialog`, an `Input`, `canForceDelete`, the error toast, and `router.push("/orbit/workspaces")` on success.
  - Copy from Global Constraints.
- [ ] **Step 4: Run the tests to see them pass.** Run in Docker: `pnpm vitest run components/orbit/workspaces && pnpm typecheck && pnpm lint:tokens && pnpm test`. Expected: PASS.
- [ ] **Step 5: Manual check:**
  - Search, page, open a workspace, follow an owner link.
  - Force delete is refused until the exact name is typed, then lands on the list.
  - Mobile, dark mode.
- [ ] **Step 6: Commit** `feat(orbit): workspaces list and detail`.

**Acceptance:** Parity with the legacy workspace pages, plus cross-links.

---

### Task 6: Overview, Analytics, Audit log

**Model:** sonnet

**Files:**
- Create:
  - `lib/orbit/overview.ts` + test, `lib/orbit/analytics.ts` + test.
  - `app/(orbit)/orbit/analytics/page.tsx`, `app/(orbit)/orbit/audit-log/page.tsx`, `components/orbit/audit-log/orbit-audit-log.tsx`.
- Modify: `app/(orbit)/orbit/page.tsx`.
- Delete: `app/api/admin/dashboard/route.ts`, `app/api/admin/analytics/feature-usage/route.ts`.
- Sources: those two routes (move their queries), `git show 'v0.14.0:app/admin/(protected)/page.tsx'`, `'…/analytics/page.tsx'`, `'…/audit-log/page.tsx'`.

**Interfaces:**
- Consumes: Task 2 pieces.
- Produces:
  - `signupWindows(now: Date): { todayStart: Date; monthStart: Date }` (UTC midnight and UTC first of the month).
  - `getOrbitOverview(now?: Date): Promise<{ totalUsers: number; totalWorkspaces: number; totalTasks: number; openTickets: number; newSignupsToday: number; newSignupsThisMonth: number; outboxEmails: number; recentActivity: OrbitAuditRow[] }>`
    - `totalTasks` ANDs `notDeleted()`. `recentActivity` is the 20 newest `audit_logs` rows.
  - `analyticsWindowStart(now: Date): Date` (now minus 30 days).
  - `getFeatureUsage(now?: Date): Promise<{ tasksPerDay; commentsPerDay; spacesPerDay; totals: { tasks; comments; spaces } }>` (the route's queries, verbatim).

- [ ] **Step 1: Write the failing tests:**
  - `overview.test.ts`: "signup windows use UTC": `signupWindows(new Date("2026-12-06T23:30:00Z"))` → `2026-12-06T00:00:00.000Z` and `2026-12-01T00:00:00.000Z`. Also `new Date("2026-01-01T00:00:00Z")` → itself twice.
  - `analytics.test.ts`: "the window is 30 days" → `analyticsWindowStart(new Date("2026-12-06T00:00:00Z"))` is `2026-11-06T00:00:00.000Z`.
- [ ] **Step 2: Run them to see them fail.** Run in Docker: `pnpm vitest run lib/orbit/overview.test.ts lib/orbit/analytics.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - Overview: keep the current header and add the stats below. `StatBlock`s: "Users", "Workspaces", "Tasks", "Open tickets" (links to `/orbit/tickets`), "Signups today", "Signups this month", "Outbox emails", "Queue states".
  - Keep "Recent users", with each row linking to `/orbit/users/[id]`.
  - Add a "Recent activity" Card + Table ("Time", "Action", "Actor", "Entity") with a "View audit log" link.
  - Analytics: a server page with three stat cards ("Tasks", "Comments", "Projects") and the "Tasks created, last 30 days" table.
  - Audit log: a client list on `/api/admin/audit-log` with `useDebouncedSearch` (placeholder "Search by action…"), Table and `OrbitPagination`.
  - Delete the two routes.
- [ ] **Step 4: Run the tests to see them pass.** Run in Docker: `pnpm typecheck && pnpm lint:tokens && pnpm test`. Expected: PASS.
- [ ] **Step 5: Manual check:**
  - The Overview numbers match a SQL count.
  - The analytics table shows today's tasks.
  - Audit log search for `orbit.` and page 2.
  - Mobile, dark mode.
- [ ] **Step 6: Commit** `feat(orbit): overview stats, analytics and audit log`.

**Acceptance:** The legacy dashboard, analytics and audit log have Orbit homes. No server page fetches its own `APP_URL`.

---

### Task 7: Support: tickets, ticket detail, help center (mechanical port)

**Model:** sonnet

**Files:**
- Create:
  - `app/(orbit)/orbit/tickets/page.tsx` (`metadata` "Support tickets"), `app/(orbit)/orbit/tickets/[id]/page.tsx` ("Ticket"), `app/(orbit)/orbit/help-center/page.tsx` ("Help center"). Each calls `requireAdmin()` and renders its client component.
  - `components/orbit/support/orbit-tickets-list.tsx`, `orbit-ticket-detail.tsx`, `orbit-help-center.tsx`, `ticket-status.ts` + `ticket-status.test.ts`.
- Sources: `git show 'v0.14.0:app/admin/(protected)/tickets/page.tsx'`, `'…/tickets/[id]/page.tsx'`, `'…/help-center/page.tsx'`. The API routes stay as they are.

**Interfaces:**
- Consumes: Task 2 pieces, `useDebouncedSearch`, `SearchInput`, `Tabs`/`TabsList`/`TabsTrigger`, `Checkbox`, `Select`, `Switch`, `Textarea`, `Dialog`.
- Produces:
  - `TICKET_STATUSES = ["OPEN", "IN_PROGRESS", "CLOSED"] as const`
  - `ticketStatusLabel(s: string): string` ("Open", "In progress", "Closed"; an unknown value is returned as given)
  - `ticketMessageTone(m: { isAdmin: boolean; isInternalNote: boolean }): "note" | "admin" | "user"`

- [ ] **Step 1: Write the failing test** `ticket-status.test.ts`: the labels; `ticketMessageTone` gives `note` over `admin` when both are true.
- [ ] **Step 2: Run it to see it fail.** Run in Docker: `pnpm vitest run components/orbit/support`. Expected: FAIL.
- [ ] **Step 3: Port.**
  - Status tabs use `Tabs` (All / Open / In progress / Closed). Ticket subject links to `/orbit/tickets/[id]`. The submitter links to `/orbit/users/[userId]`.
  - Message tones:
    - `note`: `bg-warning/10 border-warning/30` with Badge "Internal note".
    - `admin`: `bg-info/10 border-info/30`, indented.
    - `user`: `bg-base-200/30`.
  - The internal-note toggle is the `Checkbox` primitive with a `Label`: "Internal note (not visible to the user)".
  - Reply button: "Reply" / "Add note" / "Sending…".
  - Help center: keep the create/edit Dialog, the publish `Switch` and the delete confirm (standard Dialog layout: "Delete this article?" / "It disappears from the help center at once." / "Delete article").
  - Every fetch goes through `orbitFetcher` or checks `res.ok` and shows `body.error` in a toast.
- [ ] **Step 4: Run the tests to see them pass.** Run in Docker: `pnpm vitest run components/orbit/support && pnpm typecheck && pnpm lint:tokens && pnpm test`. Expected: PASS.
- [ ] **Step 5: Manual check:**
  - Create a ticket as a user (`/api/support/tickets`).
  - In Orbit: filter, open, reply, add an internal note, change the status.
  - Create, publish, edit and delete a help article.
  - Mobile, dark mode.
- [ ] **Step 6: Commit** `feat(orbit): support tickets and help center`.

**Acceptance:** Parity with the legacy support pages, with no native inputs.

---

### Task 8: Docs, CLAUDE.md, bug pairs, DEPLOYMENT

**Model:** sonnet (security docs must match the code)

**Files:** `docs/authentication.md`, `docs/mcp.md` (one line), `DEPLOYMENT.md`, `CLAUDE.md`, and four new files in `docs/bugs/`.

- [ ] **Step 1: Write**, checking every name, path and copy string against the merged code.
  - `docs/authentication.md`:
    - §1 table: Email + password "Always (primary)". Magic link: the secondary button when SMTP is configured or `NODE_ENV` is not `production`. Replace the paragraph that says the form hides the password field and that `/admin/login` uses it.
    - New "Return path (`next`)" subsection: Ruling 6 and Ruling 7, including where `next` is lost.
    - Password reset follows SMTP only. Reset can add a password to a passwordless account (Ruling 5).
    - §5 sessions table: replace the "Ban (legacy admin)" row with `toggleUserBanAction` (`app/actions/orbit-users.ts`).
    - §6 `/post-auth`: the new step 5.
    - §8: replace "Two panels" with "Orbit": `requireAdmin()` / `getAdminSession()` → `liveAdminRow`; `proxy.ts`; the Ruling 8 redirect table; the Ruling 11 route table.
    - §8 Impersonation: starts from Orbit → Users → a user; the banner exits to `/orbit/users/<id>`.
    - §9: the open-redirect rules.
  - `docs/mcp.md` line 81: "They show in Orbit → Audit log (`/orbit/audit-log`)."
  - `DEPLOYMENT.md`:
    - §3 Authentication table, email + password row: "the login form always shows the password field".
    - §5: sign in at `/login`.
    - New "### Upgrading to 0.15.0 (no migration)":
      - Back up the database first, as always.
      - `/admin` URLs now redirect (307) to Orbit; `/admin/login` → `/login`.
      - Reverse-proxy rules that special-cased `/admin` can go.
      - The password field is always on `/login`. Sign-up is unchanged.
      - "Forgot password?" now shows whenever SMTP is configured.
  - `CLAUDE.md`:
    - Project Structure: `(orbit)/ ← platform admin panel (the only one; /admin/* redirects here)`. Delete the `admin/ ← … legacy` line.
    - Auth section: replace the first bullet's opening with the block below, and replace the "Legacy admin impersonation" bullet with the second block.
      ```markdown
      - Magic link is always available. `/login` always shows email + password (primary) for everyone, plus "Email me a magic link instead" when SMTP is configured or `NODE_ENV` isn't production, and Google when configured; the layout comes from `loginFormLayout` (`lib/login-form-layout.ts`). Sign-up is still only the switch in Orbit → Settings → Authentication ("Open sign-up", `integration_settings.password_signup_enabled`, `.env` `ALLOW_PASSWORD_SIGNUP` fallback, `isPasswordSignupEnabled()`, enforced by the `before` hook on `/sign-up/email`). "Forgot password?", `/forgot-password` and `/reset-password` follow SMTP only.
      - **Return path:** `next` is read only through `lib/return-path.ts` (`safeReturnPath`); `/post-auth` follows it, and follows `/orbit` or `/admin` targets only for a live admin (`liveAdminRow`, `lib/admin-auth.ts`). `proxy.ts` sends signed-out `/orbit` requests to `/login?next=…`. Never redirect to a raw query value.
      ```
      ```markdown
      - **One admin panel: Orbit** (`/orbit`, `requireAdmin()` on every page; `/api/admin/**` handlers call `getAdminSession()`; both use `liveAdminRow`). `/admin/*` and `/admin/login` redirect (307) via `next.config.mjs`. **Impersonation** starts from Orbit → Users → a user (`app/api/admin/users/[id]/impersonate/route.ts`): the route forwards Better Auth's `Set-Cookie` headers and returns `{ url: "/" }`, never the session token, and returns 403 when an `Origin` header differs from `APP_URL`. While `session.impersonatedBy` is set the workspace layout shows `ImpersonationBanner` (`components/orbit/impersonation-banner.tsx`), whose exit returns to `/orbit/users/<id>`. **Known limitation:** the banner only shows inside `[workspaceId]` pages.
      ```
  - Bug pairs:
    - `2026-12-06-bug-password-set-on-profile-not-usable-on-login.md`: symptom; where (`auth-form.tsx`, `getAuthMethods`); root cause (the password field was tied to the sign-up switch).
    - `2026-12-06-solution-password-set-on-profile-not-usable-on-login.md`: Rulings 2 to 5, the files touched, and why sign-up stays gated.
    - `2026-12-06-bug-complete-profile-next-allows-backslash-redirect.md`: `safeNextPath` accepted `/\evil.com`, which browsers resolve to `//evil.com`, so `/complete-profile` could redirect off-site.
    - `2026-12-06-solution-complete-profile-next-allows-backslash-redirect.md`: `parseSafePath`, and the tests.
- [ ] **Step 2: Check.** Run in Docker: `pnpm docs:check`. Expected: PASS. `grep -rn "admin/login" docs CLAUDE.md DEPLOYMENT.md` shows only the redirect tables.
- [ ] **Step 3: Commit** `docs(auth): one login, Orbit as the only admin panel, return path`.

**Acceptance:** Every Ruling appears in a doc, and both bug pairs exist.

---

### Task 9: Integration check and release 0.15.0

**Model:** haiku (ops; escalate to sonnet if a check fails twice)

**Files:** `app/(orbit)/orbit-nav-pages.test.ts` (new), `package.json`, `CHANGELOG.md`, `README.md` (generated block).

- [ ] **Step 1: Integration test.** Create `app/(orbit)/orbit-nav-pages.test.ts`, "every Orbit nav item has a page": for each `ORBIT_NAV` href, `app/(orbit)${href}/page.tsx` exists. Run in Docker: `pnpm vitest run 'app/(orbit)'`. Expected: PASS. If it fails, a Task 4 to 7 page is missing: report it, don't stub it.
- [ ] **Step 2: Confirm** that the branch is rebased on `main`, `package.json` reads `0.14.0`, `git diff --stat main -- db/` is empty (no migration) and `app/admin` does not exist.
- [ ] **Step 3: Version and changelog.** Set `"version": "0.15.0"`. Add `## [0.15.0] - <release day, YYYY-MM-DD>`:
  - `### Added`:
    - Orbit now holds every admin page: workspaces and workspace detail, analytics, audit log, support tickets, help center, and a user page with sessions, workspaces and impersonation.
    - User search, status filter and paging in Orbit.
    - Grouped Orbit sidebar.
    - Signing in from a link to an Orbit page returns an admin to that page.
  - `### Changed`:
    - `/login` always offers email and password, for users and admins. Magic link stays available when email can be sent. Sign-up is unchanged.
    - "Forgot password?" shows whenever SMTP is configured.
    - `/admin` and `/admin/login` redirect to Orbit and `/login`.
    - The Orbit switch is now called "Open sign-up".
    - The admin link reads "Admin Console" everywhere.
  - `### Fixed`:
    - A password set on Profile could not be used to sign in while sign-up was off.
    - `/complete-profile` could redirect to another site through a backslash path.
  - `### Removed`:
    - The legacy admin panel and its separate login.
    - The unused admin API routes for dashboard, analytics, user list/detail/delete, ban and unban.
  - `### Upgrade notes`:
    - No migration. Back up the database before deploying, as always.
    - Old `/admin` bookmarks keep working through redirects.
- [ ] **Step 4: Full check.** Run in Docker: `pnpm docs:sync && pnpm docs:check && pnpm typecheck && pnpm lint:tokens && pnpm test`, then `pnpm build` with the build env vars. Expected: all PASS.
- [ ] **Step 5: Commit** `Kanbanica 0.15.0` (version, changelog and README block in one commit). Open the PR `feat/single-login` → `main`. After the merge, block on `timeout 170 gh run watch <id> || echo still running` until `release.yml` tags `v0.15.0`. The owner's server deploy (with a DB backup first) is the lead's call, outside this plan.

**Acceptance:** CI is green on `main`, and the `v0.15.0` tag and GitHub Release exist.

---

## Open questions (owner)

1. **Sign-up link on `/login` while the switch is on?** Today it is hidden even when sign-up is open (a commented-out block). Default: keep it hidden (non-goal: no sign-up change). Task 3 deletes the dead comment.
2. **`/dashboard` scaffold pages.** A leftover template (`app/dashboard/`, `components/scaffold/app-shell.tsx`) that shows any signed-in user the five newest email-outbox subjects of the whole instance. This plan only stops `requireAdmin()` from sending non-admins there (Ruling 9) and renames its link. Default: not in 0.15.0. Recommend removing it in a follow-up hardening card.
3. **Workspace force delete (moved as is).** It doesn't delete the workspace's task attachment files (only agent avatars), and its notice email puts the workspace name into HTML unescaped. Default: moved unchanged (non-goal: no new admin features). Recommend a follow-up fix.

## Lead rulings on the open questions (binding; 2026-12-06)

- **Q1, Ruling L1:** keep the sign-up link hidden on `/login` (architect's default). Task 3 deletes the dead comment. Why: the design's non-goal is "no change to who can sign up", and the hidden link predates this request. Cost if wrong: while the switch is on, people need the `/signup` URL. Listed for the owner.
- **Q2, Ruling L2:** fix the `/dashboard` leak in 0.15.0, not in a follow-up. The owner's standing rule is that clear bugs are fixed without asking, and nothing is deferred. Task 1 also owns `app/dashboard/page.tsx`. It removes the instance-wide email-outbox panel there; Orbit → Email already shows the outbox to admins. Add a test that `/dashboard` no longer reads the outbox. Task 8 adds a bug pair (`dashboard-shows-instance-email-subjects`). Cost: none.
- **Q3, Ruling L3:** fix workspace force delete in 0.15.0. Task 5 is no longer mechanical, and it also owns the force-delete route it ports, `app/api/admin/workspaces/[id]` (whichever route holds the force delete). It follows CLAUDE.md "File Uploads" and "Trash": delete the workspace's task attachment and inline-image storage files first (the `deleteStorageForTasks` pattern that `deleteList`/`deleteSpace` use), then the rows. It also escapes the workspace name in the notice email HTML. Tests cover both. Task 8 adds a bug pair (`workspace-force-delete-leaves-files-and-unescaped-name`). Cost: none.
