# Bug: a password set on the Profile page could not be used on the login page

## Symptom

A person who signed up by magic link set a password on their Profile, signed out and went to `/login`. The form showed an email field and a "Send magic link" button. There was no password field, so the password could not be used there.

The same happened to the first admin on a production instance without SMTP. `/setup` and `pnpm create:admin` create an account with a password, and the login form offered only "Send magic link". That link could never be delivered, because no mail was configured. The only place the password worked was the legacy admin login at `/admin/login`.

## Where

- `LoginFormFlat` in `app/(auth)/_components/auth-form.tsx`, which decided what to render from `methods.passwordSignup`.
- `getAuthMethods()` in `lib/auth-config.ts`, which fills `passwordSignup` from the sign-up switch (`isPasswordSignupEnabled()`).
- The login page subtitle in `app/(auth)/login/page.tsx`, which followed the same flag.

## Root cause

The form read `const passwordEnabled = methods.passwordSignup`. The password field, the "Sign in" button and the "Forgot password?" link were all tied to the sign-up switch. That switch answers "may anyone create an account?", but the form used it to answer "does this person have a password?". The server was never the problem: `/sign-in/email` accepts a password from any existing account whether the switch is on or off. Only the form hid the field.
