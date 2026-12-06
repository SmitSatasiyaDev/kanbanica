# Task 3 report: login form, reset gating, sign-up switch copy

Branch `wt-15-task3`, based on origin/main (91ee9e0), then merged `origin/feat/single-login` (Task 2, 6c25612) with no conflicts.

## Commits
- `5c8721c` feat(auth): password sign-in on /login for everyone, reset follows SMTP
- merge of `origin/feat/single-login` (Task 2)
- the report and memory commit that holds this file

## What changed
- `lib/login-form-layout.ts` (new, pure): `LoginFormLayout`, `loginFormLayout(methods)`, `LOGIN_SUBTITLE_WITH_LINK`, `LOGIN_SUBTITLE_PASSWORD_ONLY`, `WRONG_PASSWORD_HINT` with the exact Ruling 3 copy. The layout has five keys and no sign-up key.
- `app/(auth)/_components/auth-form.tsx`:
  - `LoginFormFlat({ methods, next })`. The password field and "Sign in" are always rendered; `onSubmit` always takes the password path.
  - `signIn.email({ email, password, callbackURL: postAuthUrl(next) })`, then `router.push(postAuthUrl(next))`.
  - Google, magic link and resend use `callbackURL: postAuthUrl(next)`. `errorCallbackURL: "/login"` is unchanged.
  - "Forgot password?" follows `layout.forgotPassword`; the ghost magic-link button follows `layout.magicLinkButton`.
  - On `INVALID_EMAIL_OR_PASSWORD` the hint shows as a `text-xs text-base-content/60` line under the alert (only when the layout has a hint).
  - Removed `LoginForm`, `AuthForm`, `DEFAULT_METHODS`, the commented sign-up block, and the unused icon and Card imports.
- `app/(auth)/login/page.tsx`: `next = safeReturnPath(singleParam(sp.next))`, a signed-in visitor goes to `redirect(postAuthUrl(next))`, subtitle from the layout, `next` passed to the form.
- `forgot-password/page.tsx`, `reset-password/page.tsx`: `if (!methods.passwordReset) notFound();`, comments updated.
- `lib/auth-config.ts`: doc comments for `passwordSignup` and `passwordReset` only.
- Ruling 17 copy: `password-signup-settings-form.tsx` (title, aria-label, both toasts, description, component comment) and the Orbit Settings index card ("Who can create an account on this instance.").
- Ruling L1: the sign-up link stays hidden; the dead comment is deleted.

## Stand-ins (SWAP)
- `SWAP(task-1)`: `lib/return-path-swap.ts` (new, mine) holds `safeReturnPath`, `postAuthUrl`, `singleParam` with the plan's signatures. Two imports use it, each marked `// SWAP(task-1)`: `app/(auth)/_components/auth-form.tsx` (`postAuthUrl`) and `app/(auth)/login/page.tsx` (`postAuthUrl`, `safeReturnPath`, `singleParam`).
- To swap once Task 1 has merged: point both imports at `@/lib/return-path` and delete `lib/return-path-swap.ts`.
- `SWAP(task-2)`: none were needed. This task uses no Orbit header or nav. The Task 2 merge changed only imports inside `app/(orbit)/orbit/settings/page.tsx`, and my description edit is intact.

## TDD evidence
- RED (before implementing): `pnpm vitest run lib/auth-config.test.ts lib/login-form-layout.test.ts 'app/(auth)'`. The reset-page tests failed with `NOT_FOUND` when the switch was off, and the login-page test got `REDIRECT:/post-auth` where `/post-auth?next=%2Forbit%2Fusers` was expected. The layout and static tests failed on the missing module and the old source. `auth-config.test.ts` passed at once: it pins behavior that was already correct.
- GREEN: same command. 7 files, 58 tests passed (includes `sign-in-copy.test.ts`).

## Verification
- In Docker, own volume: `pnpm vitest run lib/auth-config.test.ts lib/login-form-layout.test.ts 'app/(auth)'` gave 58/58. `pnpm vitest run lib/auth-signup-gate.test.ts` gave 17/17, unchanged. `pnpm typecheck` and `pnpm lint:tokens` were clean.
- `pnpm exec biome check` on touched files: the only remaining findings were already there (`noJsxPropsBind`, `noLeakedRender` in `auth-form.tsx`, and `handleChange` in the switch form). My new files are clean.
- Not re-run after the Task 2 merge: typecheck and tests (no files I edited were touched by it beyond import lines in the Orbit settings page). CI covers it. I did not run the full suite, per the repo rule.

## Render check (BrowserOS Neo, throwaway stack on 127.0.0.1:3940, dev, SMTP toggled via DB host and env pass, switch toggled in Orbit)
- Switch off, SMTP off, dev, 1440: password field, "Sign in", "Email me a magic link instead", no "Forgot password?". Subtitle is the WITH_LINK copy.
- Wrong password for a real user: "Incorrect email or password." plus the hint line, no account created.
- Admin password sign-in from the form lands on `/onboarding` (no workspace in the stack).
- Signed-in visitor to `/login?next=/orbit/users`, `?next=//evil.com`, `?next=/login`: each redirected to `/post-auth`. The exact URL is pinned by `login-page.test.ts`. The landing page was not checked, because `/post-auth` ignoring `next` is Task 1's work. All three landed on `/onboarding`.
- SMTP on, switch off: "Forgot password?" shows next to the label, `/forgot-password` returns 200. `/signup` returns 404. With SMTP off, `/forgot-password` and `/reset-password` returned 404.
- Switch on: `/login` still has no sign-up link, `/signup` returns 200.
- Orbit Settings index shows "Who can create an account on this instance." Authentication page shows "Open sign-up", the new description and both toasts ("Open sign-up turned on.").
- 390 wide: no horizontal overflow (scrollWidth 390), no clipped text.
- The login page forces light, so dark mode does not apply. Orbit renders dark on its own.
- Not rendered: production mode without SMTP (the `LOGIN_SUBTITLE_PASSWORD_ONLY` state, no magic-link button). It is covered by the 16-combination layout test. `/login?next=/orbit/users` landing as admin vs plain user needs Task 1.
- Stack, containers and the node_modules volume are removed. The temporary `allowedDevOrigins` edit to `next.config.mjs` was reverted before the commit (clean diff).

## Interfaces exported
- `loginFormLayout`, `LoginFormLayout`, the three copy constants (`lib/login-form-layout.ts`).
- `LoginFormFlat({ methods, next })`.

## Notes for the docs task
- The password field is always on `/login`. The sign-up switch ("Open sign-up") governs sign-up only: it changes nothing on `/login`, and the form never calls `signUp`.
- Forgot and reset password follow SMTP only. The sign-up switch plays no part. In development without SMTP there is no reset.
- Orbit → Settings → Authentication now says "Open sign-up". Update `docs/authentication.md` and `docs/integrations.md` wording where they say "Email + password".
- Pre-existing, not changed: after a failed sign-in the "Sign in" button stays greyed until a field changes (react-hook-form `isValid` after `setError("root")`); Enter still submits.

## Concerns
- None blocking. The `SWAP(task-1)` stand-in must be removed after Task 1 merges.
