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

