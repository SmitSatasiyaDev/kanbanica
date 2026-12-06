---
name: 'Local check: toggling SMTP and signing in on a throwaway stack'
description: 'How to flip SMTP and the sign-up switch in a dev stack, and why sign-in suddenly fails'
metadata:
  type: reference
  modified: 2026-12-06
---

SMTP can be turned on in a throwaway stack without restarting by setting smtp_host, smtp_user and email_from in integration_settings by SQL and giving the app container an SMTP_PASS env var (the password column is encrypted, the env is the fallback); the env needs one container recreate. Once SMTP counts as configured, requireEmailVerification turns on, so users signed up earlier with email_verified false cannot sign in: update user set email_verified true. The sign-up route is closed until integration_settings has a row with password_signup_enabled true (the row has no created_at column; id and the flag are enough), so insert the row, sign users up through POST /api/auth/sign-up/email with an Origin header, then set role admin by SQL and turn the flag off. Session cookies on 127.0.0.1 are shared with other agents stacks on other ports and vanish between navigations, so run the sign-in fetch inside the same run call right before each goto. A sonner toast is not in the snapshot text; take a screenshot right after the click. Why: each cost a detour during the 0.15.0 login form check.
