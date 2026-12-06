# Bug: a return path could normalize into a scheme-relative URL

This was found in review of the 0.15.0 branch, in the new return-path helper, before any release shipped it. It is recorded because every `next` value on the site goes through that helper.

## Symptom

With `next=/..//evil.com`, `/post-auth` would have redirected to `//evil.com`, which a browser reads as the host `evil.com`. The same happened with `/.//evil.com`, `/a/..//evil.com`, `/%2e%2e//evil.com` and `/a/%2E%2E//evil.com`.

## Where

`parseSafePath` in `lib/return-path.ts`, and so `safeReturnPath` (used by `/login` and `/post-auth`) and `safeNextPath` (used by `/complete-profile`).

## Root cause

`parseSafePath` checked the raw input: it must start with `/`, must not start with `//` or `/\`, and must hold no backslash or control character. It then parsed the value with `new URL(raw, "http://return.invalid")` and returned the normalized `pathname + search + hash`. URL parsing collapses dot segments, including percent-encoded ones, so `/..//evil.com` becomes the pathname `//evil.com`. The input passed every check, and the output did not. Percent-encoding can also make the output longer than the input, so the 2048-character limit on the raw value did not bound what was returned.
