# Solution: `safeNextPath` uses `parseSafePath`

## What changed

`safeNextPath` in `lib/profile-name.ts` is now `parseSafePath(next) ?? "/post-auth"`. `parseSafePath` (`lib/return-path.ts`) is the one place that decides whether a `next` value is a same-origin path. It refuses a value that does not start with `/`, one whose second character is `/` or `\`, any value that holds a backslash or a control character, one longer than 2048 characters, and one that the URL parser resolves to another origin. It also checks its own output (see the next bug pair).

`/complete-profile` uses `parseSafePath` and not `safeReturnPath`. `safeReturnPath` also refuses `/post-auth` and `/complete-profile`, but `/post-auth?next=...` is the normal value here: `/post-auth` sends a visitor without a name to `/complete-profile?next=<postAuthUrl(next)>` so they come back.

## Files touched

- `lib/profile-name.ts`
- `lib/profile-name.test.ts`: `/\evil.com`, `/..//evil.com`, `/%2e%2e//evil.com`, `//evil.com`, `null` and `undefined` all give `/post-auth`; `/post-auth?next=%2Forbit` and `/join/abc` are kept
- `lib/return-path.ts`, `lib/return-path.test.ts` (new in 0.15.0)

## Why it works

The backslash is refused before the value reaches `redirect()` or `router.replace()`, in the same function that every other return path goes through. A later change to the rules applies to `/complete-profile` too, because there is no second copy of the check.
