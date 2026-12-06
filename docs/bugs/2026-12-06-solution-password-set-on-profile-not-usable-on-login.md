# Solution: the password field is always on the login form, and sign-up stays gated

## What changed

- The login form always shows the email field, the password field and a "Sign in" button. "Email me a magic link instead" is a secondary button, shown when SMTP is configured or `NODE_ENV` is not `production`. "Forgot password?" shows when SMTP is configured. A pure function, `loginFormLayout` in `lib/login-form-layout.ts`, decides these from three flags of `getAuthMethods()` (`google`, `magicLink`, `passwordReset`). The sign-up switch is not an input to it.
- In production without SMTP the subtitle reads "Sign in with your email and password.", and a note says "Forgot your password? Ask your admin to reset it.", because neither a magic link nor a reset can be delivered. After a wrong password the alert adds a hint to use the magic link for people who never set one.
- `/forgot-password` and `/reset-password` return 404 only when SMTP is missing. They used to need the sign-up switch on as well, so on an invite-only instance nobody could reach a reset even though people there have passwords. Better Auth's reset creates a credential account for a user who has none, so a magic-link user can also add a password this way. That proves mailbox ownership the same way a magic link does, and an unknown email still gets the generic answer with nothing sent.
- The Orbit switch is labeled "Open sign-up", and its description says it governs who can create an account, not who can sign in. The audit entry reads `auth (open sign-up on)` or `auth (open sign-up off)`.

## Why sign-up stays gated

The form only calls `authClient.signIn.email` and `authClient.signIn.magicLink`. Better Auth's `/sign-in/email` never creates a user, so an unknown email with any password answers `INVALID_EMAIL_OR_PASSWORD`. Account creation still goes through `validateUserInfoGate` and the `before` hook on `/sign-up/email`, which this change did not touch. `/signup` still returns 404 while the switch is off, and `/login` has no sign-up link in either state. A static test (`app/(auth)/login-form-static.test.ts`) fails if the form source contains `/signup` or `signUp.`.

## Files touched

- `lib/login-form-layout.ts`, `lib/login-form-layout.test.ts` (all 16 combinations of the four inputs)
- `app/(auth)/_components/auth-form.tsx`, `app/(auth)/login/page.tsx`
- `app/(auth)/forgot-password/page.tsx`, `app/(auth)/reset-password/page.tsx`, `app/(auth)/password-reset-pages.test.ts`
- `lib/auth-config.ts` (comments), `lib/auth-config.test.ts`
- `components/orbit/settings/password-signup-settings-form.tsx`, `app/(orbit)/orbit/settings/page.tsx`, `app/(orbit)/orbit/settings/authentication/page.tsx`, `app/actions/integrations.ts`
- `app/(auth)/login-form-static.test.ts`, `app/(auth)/login/login-page.test.ts`
- `docs/authentication.md`, `docs/integrations.md`, `DEPLOYMENT.md`

## Why it works

The server already accepted a password from any existing account. The form now offers what the server accepts, and the one thing the switch protects, creating accounts, is enforced where it always was.
