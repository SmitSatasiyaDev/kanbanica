**Summary**

Task 3 meets its brief. The login form always shows the password field, and sign-up stays gated. I found no Critical issues. The worst finding is the error text on `/login`, which fails contrast at 2.5:1.

I rendered a throwaway dev stack on `127.0.0.1:3990`, using a `t3r.localhost` host and the T3 worktree. I covered 1440 and 390 in BrowserOS Neo, plus 768 and 1024 for Orbit. The stack, containers, volumes and network are torn down, and the worktree is clean. Dev-mode caveat: production without SMTP was not rendered. It is only unit-tested.

The Docker run of `lib/auth-config.test.ts`, `lib/login-form-layout.test.ts`, `app/(auth)` and `lib/auth-signup-gate.test.ts` gave 8 files and 75 tests, all passing.

**Spec**

- ✅ **Password field always shown.**
  - Rendered in four of the eight combinations of sign-up switch, SMTP and Google:
    - switch off, SMTP off, Google off
    - switch on, SMTP off, Google off
    - switch off, SMTP on, Google off
    - switch on, SMTP on, Google on (checked at 1440 and 390)
  - The field is always present, with a "Sign in" button.
  - The magic-link button follows the link flag.
  - "Forgot password?" follows SMTP only.
  - There is no sign-up link in any state.
- ✅ **Production without SMTP.** `lib/auth-config.test.ts` pins `magicLink = S || !P` over 16 combinations. `lib/login-form-layout.test.ts` pins the password-only subtitle and no link for `magicLink=false`. The two tests are separate, with no end-to-end render of that state. The expected value in the first test is the same formula as the code.
- ✅ **No account created while the switch is off.**
  - `signIn.email` with an unknown email returns `INVALID_EMAIL_OR_PASSWORD`.
  - `/sign-up/email` returns `EMAIL_PASSWORD_SIGN_UP_DISABLED`.
  - A magic link for an unknown email, opened in the same browser, redirects to `/login?error=SIGNUP_INVITE_ONLY`.
  - The forgot-password form for an unknown email shows "Check your inbox" and creates nothing.
  - The user count stayed at 3 and the `verification` row count stayed at 3 throughout.
  - `/signup` returns 404 with the switch off and 200 with it on.
- ✅ **Reset pages follow SMTP only.** `/forgot-password` and `/reset-password` returned 404 with SMTP off, and 200 with SMTP on and the switch off. The "Forgot password?" link appears only with SMTP.
- ✅ **Copy and errors.**
  - Wrong password shows "Incorrect email or password." plus the hint.
  - Unverified email shows "Please verify your email address before signing in. Check your inbox for the verification link."
  - Banned shows Better Auth's own banned message. It has no entry in `lib/auth-errors.ts`.
  - Orbit shows "Open sign-up" in the card title, aria-label, description and the settings index.
  - The Orbit toasts were not captured.
- ✅ **Focus order, labels, autocomplete.**
  - Tab order with SMTP on: Email, Forgot password, Password, magic link, Terms, Privacy.
  - Labels are associated, and `current-password` is set.
  - Email uses `autocomplete="email"`.
- ✅ **Light and dark.** `/login` is `force-light`. The card renders identically with the `dark` class on or off, because I compared computed styles on the card's text, input and button elements. Orbit Authentication renders correctly in dark and light at 1440 and 390 (no overflow, headings on one line). The settings index card copy and the Orbit toasts were not rendered (the Orbit card copy check was text only).
- ✅ **Lead ruling L1.** There is no sign-up link and the dead comment is gone.
- ✅ **Rubric.** No waivers (`slop-ok`/`slop-ignore`) are in the change.
  - SD4 (tracked all-caps labels on four or more elements) and C9 (muted text below AA) are present on the page.
  - SD4's source is the Button and label styling, which this change does not touch. C9's source is the Alert primitive, which it also does not touch.
  - Only C9 comes through a flow T3 now makes primary.

**Findings**

*Critical*
- None.

*Important*
1. **Error text fails contrast.**
   - Where: `/login`, 1440 and 390, after any failed sign-in (`[data-slot=alert-description]`).
   - Measured about 2.5:1 for the red text on white. WCAG AA needs 4.5:1.
   - The text comes from the Alert primitive's `text-error/90` in the forced-light page.
   - This message is now the main failure path for every user.
   - Fix: on the login alert, use a darker error color or `text-base-content` with the red side stripe.

*Minor*
1. **Sign in stays greyed after a failed sign-in.**
   - `auth-form.tsx:182`, `disabled={!isValid || busy}`. The author already flagged it.
   - After a mouse click, focus drops to `body`, since the disabled button took it.
   - Pressing Enter in the field keeps focus, and editing a field re-enables the button.
   - Fix: drop `isValid` from `disabled`, or clear the root error on change.
2. **Orbit Authentication page description is stale.**
   - Where: `app/(orbit)/orbit/settings/authentication/page.tsx`.
   - It reads "Control how people can create an account and sign in." The switch no longer touches sign-in, and the card below now says so.
   - Fix: "Control who can create an account on this instance."
3. **Wrong-password hint is outside the alert.**
   - The hint (`auth-form.tsx`, the `<p>` after the `Alert`) is not announced by screen readers because it sits outside the `role=alert`.
   - Measured 4.95:1, so it passes.
   - Fix: put the hint inside `AlertDescription`.
4. **Production without SMTP is a dead end for a forgotten password.**
   - There is no reset, no magic link, and no "ask your admin" line under "Sign in with your email and password."
   - Fix: add one.
5. **Redundant navigation after password sign-in.**
   - `signIn.email` with `callbackURL` triggers Better Auth's hard redirect, so `router.push` and `router.refresh` after it do nothing useful.
   - Fix: remove them, or drop `callbackURL` from the call.
6. **Show/hide password is skipped by keyboard.** `components/common/password-input.tsx` sets `tabIndex={-1}` on the eye button. This is an existing shared component.
7. **Small touch targets and focus style.**
   - "Forgot password?" and the Terms and Privacy links are 15 to 16px tall at 390.
   - They use the browser's default focus outline instead of the repo's `ring-base-content` convention.
8. **Audit-log label still says the old name.** `app/actions/integrations.ts:175` writes "password sign-up on/off", while Orbit says "Open sign-up".
9. **Banned has no mapped error.** `lib/auth-errors.ts` has no entry for `BANNED_USER`. It works through the fallback to Better Auth's text.
10. **`lib/return-path-swap.ts` must be deleted after Task 1 merges.** This is the known `SWAP(task-1)` stand-in. It was checked only for plan-signature parity, and the logic is a copy.

**Not rendered:** production mode without SMTP, a Google sign-in click, and the `?next=` landing as admin versus plain user. That landing depends on Task 1, and on Task 3's side the stack always landed on `/onboarding`.

**Verdict:** pass with fixes. No Critical findings; fix the login error contrast (Important) and the stale Orbit page description (Minor) before merge, the rest can follow.

**Skills used:** none matched.

**Worth remembering:** saved a note in `.claude/agent-memory/anthology-ui-reviewer/reference-login-page-review-quirks.md`. It is uncommitted, and the folder is git-ignored. It records the forced-light login page, and the Docker stack setup without compose or an `allowedDevOrigins` edit. It also records the toggles for SMTP and Google.

Files:
- ~/Desktop/Projects/kanbanica/.claude/worktrees/agent-aebc7bb6ee4e21af5/app/(auth)/_components/auth-form.tsx
- ~/Desktop/Projects/kanbanica/.claude/worktrees/agent-aebc7bb6ee4e21af5/app/(orbit)/orbit/settings/authentication/page.tsx
- ~/Desktop/Projects/kanbanica/.claude/worktrees/agent-aebc7bb6ee4e21af5/lib/login-form-layout.ts
- ~/Desktop/Projects/kanbanica/.claude/worktrees/agent-aebc7bb6ee4e21af5/lib/auth-errors.ts
- ~/Desktop/Projects/kanbanica/.claude/worktrees/agent-aebc7bb6ee4e21af5/app/actions/integrations.ts