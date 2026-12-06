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

