# Bug: `/complete-profile?next=/\evil.com` could redirect off-site

## Symptom

A signed-in visitor who opened `/complete-profile?next=/\evil.com` was sent to `evil.com`. The page is meant to send people back to a path on this site once they have a name, and it accepted a value that points at another host.

## Where

- `safeNextPath` in `lib/profile-name.ts`.
- `app/complete-profile/page.tsx`, which calls `redirect(next)` for a user who already has a name and passes the same value to `CompleteProfileForm`, which calls `router.replace(next)` after the name is saved.

## Root cause

`safeNextPath` was one line: it kept the value when it started with `/` and not with `//`, and used `/post-auth` otherwise. A value that starts with `/\` passes that test. Browsers treat a backslash in a URL like a slash, so `Location: /\evil.com` is read as `//evil.com`, a scheme-relative URL for another host. The check looked for `//` only and never for the backslash.
