Critical 1 and Minors 2, 3 and 4 are fully fixed. Minor 1 is fixed, but it has one small side effect in local dev. I found no bypass of the new output check.

Skills used: none matched. I loaded caveman, code-review-checklist and karpathy-guidelines.

## Verification
I read the diff and the tree. I did not run pnpm, node or biome on the host. I copied the new `parseSafePath` logic into a throwaway `node:26-bookworm-slim` container with `--network none` and nothing mounted. I ran about 55 payloads through it.

- **Dot segments, encoded dots:** all of these return null: `/..//evil.com`, `/.//evil.com`, `/a/..//evil.com`, `/%2e%2e//evil.com`, `/a/%2E%2E//evil.com`, `/%2E%2e//evil.com`, `/.%2e//evil.com`, `/.%2E/.//evil.com`, `/././/evil.com`, `/../..//evil.com`, `/a/../../..//evil.com`, `/%2e//evil.com`.
- **Collapse to the root:** `/./`, `/../../`, `/.`, `/..`, `/%2e`, `/a/..`, `/a/../?x` all normalize to `/` or `/?x`. Nothing starts with `//`.
- **Encoded slash and backslash:** `/%2f/evil.com`, `/%2F%2Fevil.com`, `/%5C/evil.com`, `/..%5C/evil.com`, `/..%2f/evil.com` and `/%252e%252e//evil.com` stay as encoded text. The second character of the output is `.` or `%`, so each is a same-origin path. Raw backslashes are refused up front, and the parser never emits one.
- **Tab, CR, LF:** raw forms like `/.\t.//evil.com`, `/\t/evil.com` and `/\n/evil.com` return null. The control-character check runs before the URL parser can strip them. The encoded forms `/%09/evil.com` and `/%0d//evil.com` stay encoded and same-origin.
- **`@` and IDN in a path:** `/@evil.com`, `/:@evil.com`, `/evil.com@x`, `/xn--evil.com` and `/。//` stay as paths. The host never changes, because the path starts with `/` and `url.origin` is checked. `/a@b/../..//x` returns null.
- **Empty after normalization:** `pathname` is always at least `/`, so the output is never empty. `out[1]` is then undefined, which is allowed and correct.
- **Other starters:** `/?//evil.com`, `/#//evil.com` and `/..;//evil.com` are same-origin.
- **Admin gate:** `isAdminOnlyPath` and `matchesPrefix` now run on the normalized path, so `/x/../orbit` becomes `/orbit` and is gated. This is an improvement.
- **Callers:** `app/post-auth/page.tsx:29,74`, `app/complete-profile/page.tsx:18` and `lib/profile-name.ts:17` all use the sanitized output. `parseSafePath` is idempotent on its own output.

## Verdicts

- **Critical 1, open redirect through normalization: ADDRESSED.**
  - The check is at `lib/return-path.ts:77-84`.
  - It requires `out[0] === "/"` and an `out[1]` that is neither `/` nor `\`.
  - It is the right fix.
  - The new tests cover the five payloads at `parseSafePath` level and at `safeReturnPath`, `safeNextPath` (`lib/profile-name.test.ts`) and `/post-auth` end to end.
- **Minor 1, proxy redirect host: ADDRESSED, with one dev caveat.**
  - `proxy.ts:24` now builds the redirect on `env.APP_URL`, which matches `app/api/join` and `app/api/invite`.
  - The test pins an `x-forwarded-host: evil.example` case.
  - There is no loop. `/login` is not in the `/orbit` matcher, and a cookie-less visitor ends at `APP_URL/login`.
  - `lib/env.ts` runs fine in the Node-runtime proxy. It uses `node:fs` (via `config/dev-database.ts`) and `zod`, and the report says the build lists the proxy.
  - **Dev caveat:** with `APP_URL` unset, `resolveAppUrl` falls back to `http://localhost:3000` (`lib/env.ts:19,115`). A dev server on another port, or one opened through `127.0.0.1` or a LAN IP, now sends an unauthenticated `/orbit` to port 3000 instead of staying put. Before this change `request.url` followed the request. It is not a loop and not a security issue, and the other `APP_URL` redirects in dev already behave this way. Document it, or set `APP_URL` in `.env`.
  - `proxy.test.ts` mocks `@/lib/env`, so the real env module is never loaded in a test.
- **Minor 2, route-guard test: ADDRESSED.**
  - It now splits each file into top-level `export` chunks and requires `await getAdminSession()` to be the first `await` in each handler.
  - It handles `export const GET =` and `export function`, and refuses `export { GET } from` re-exports.
  - A second test pins the late-guard failure.
  - My `grep` of the real routes shows each handler's first `await` is the guard, including multi-handler files.
  - Remaining weakness: it checks the first `await` text, not that a null result stops the handler. That was out of scope.
- **Minor 3, banned admin test: ADDRESSED.**
  - `liveAdminRow` is no longer mocked. The real one (`lib/admin-auth.ts:16-27`) runs against a fake db that serves a `role: "admin", banned: true` row. The "admin follows next" case proves the fake serves rows.
  - The "user row gone" case and the "app path never reads the user table" assertion are real checks.
- **Minor 4, length of the normalized output: ADDRESSED.**
  - The output is capped at 2048 (`lib/return-path.ts:78`).
  - After `postAuthUrl` and `completeProfileUrl` re-encode it, the `Location` header stays under about 10 KB (a 2048-character output at up to 5x). That is within Node's 16 KB default. Nothing is exposed beyond a crafted link failing for whoever clicks it.

## New breakage
- Only the dev-port behavior above (`proxy.ts:24`, `lib/env.ts:19,115`). Its severity is low.
- None at `lib/return-path.ts`, `app/post-auth/page.tsx` or the tests.

I updated my note `.claude/agent-memory/anthology-reviewer/project-return-path-url-normalization.md` with this result. It is git-ignored, so committing it needs `git add -f`. I started no background commands.

**Verdict: the fix round is approved. Critical 1 and all four minors are addressed. Note the dev-port redirect behavior in the docs, or set `APP_URL` in `.env` for dev.**