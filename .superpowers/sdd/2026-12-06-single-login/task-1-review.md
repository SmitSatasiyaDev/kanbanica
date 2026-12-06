Task 1 has one critical flaw: `parseSafePath` still allows an open redirect. I read the code and did not run it; I did not run `node` or Docker. The `//evil.com` result below comes from the WHATWG URL spec's path algorithm, so confirm it once in Docker before you rely on it.

Skills used: none matched. I loaded the caveman, code-review-checklist and karpathy-guidelines files from the startup list.

## Spec compliance

| Brief item | Result |
|---|---|
| `lib/return-path.ts` exports and Ruling 6 rules | ❌ The shape checks run on the raw string, but the function returns the normalized URL. That breaks the "same-origin path only" guarantee (Critical 1). |
| `safeNextPath` → `parseSafePath(next) ?? "/post-auth"` | ❌ It inherits the same hole. |
| `liveAdminRow`, with `getAdminSession` and `requireAdmin` both calling it | ✅ It re-reads role, ban and email on every call. All 12 Orbit pages and the layout call `requireAdmin()`. Every `app/api/admin` handler calls `getAdminSession()`. |
| `requireAdmin` sends a non-admin to `/post-auth` | ✅ `lib/authz.ts:23` |
| `proxy.ts` with matcher `/orbit`, `/orbit/:path*` | ✅ It only checks for a cookie and never grants access. `lib/auth.ts` sets no custom cookie prefix, so `getSessionCookie` finds the real cookie. |
| `next.config.mjs` `redirects()` | ✅ 13 entries in the Ruling 8 order, all with `permanent: false`. No source starts with `/api`, and `/admin/:path*` is last. |
| `/post-auth` order | ✅ The sequence matches Ruling 6. `liveAdminRow` is called only for admin-only paths. A non-admin falls through to the landing logic. |
| Tests listed in the brief | ✅ They exist. The root tests are picked up by `vitest.config.ts`. |
| `/dashboard` outbox removed (L2) | ✅ `app/dashboard/page.tsx` no longer reads `emailOutbox`. Only the Orbit pages, which sit behind `requireAdmin`, and the worker still use it. |
| Build recognizes the proxy | Not verified. I only have the report's word. |

## Findings

### Critical

1. **Open redirect through URL normalization.** `lib/return-path.ts:1038-1047`.
   - **Scenario:**
     - `parseSafePath("/..//evil.com")` passes every raw check. `raw[1]` is `.`, and there is no backslash or control character.
     - The URL parser then collapses the dot segment and keeps the empty segment. `url.pathname` becomes `//evil.com`, and that is what the function returns.
     - `safeReturnPath` does not block it, and `isAdminOnlyPath` is false.
   - **Where it lands:**
     - `app/post-auth/page.tsx:381` runs `redirect("//evil.com")`, a scheme-relative redirect to an attacker's site after login.
     - The same payload works through `safeNextPath` on `/complete-profile`. That is `app/complete-profile/page.tsx:20` (server) and `complete-profile-form.tsx:27` (`router.replace`).
   - **Same result from:** `/.//evil.com`, `/a/..//evil.com`, `/%2e%2e//evil.com` and `/a/%2E%2E//evil.com`.
   - **Why the tests miss it:** `lib/return-path.test.ts` and `post-auth-next.test.ts` only try the literal `//evil.com`.
   - **Fix:**
     - After building the output, return `null` unless `out[0] === "/"` and `out[1]` is neither `/` nor `\`.
     - Add the five payloads above to the rejection list in `lib/return-path.test.ts`.
     - Add one end-to-end case to `post-auth-next.test.ts`, such as `/..//evil.com` landing on `/wsA/spA`.
   - **Also:** no later task should treat `parseSafePath` as safe until this is fixed. Task 3 wires `next` into the login form.

### Important

None.

### Minor

1. **Proxy redirect host.** `proxy.ts:1309-1311` builds the redirect from `request.url`. The test only uses `http://localhost`. Behind a reverse proxy with `server.mjs`, I could not confirm that the host in `request.url` matches the public host. Check a deployed build that an unauthenticated `/orbit` request redirects to the public host.
2. **Weak route-guards test.** `app/api/admin/route-guards.test.ts:107` counts `getAdminSession()` text matches. A comment or a call after other work would still pass. The plan says "before anything else", and the test does not check order. It also misses `export const GET =` handlers. This is acceptable for now, but weaker than the plan implies.
3. **Duplicate test.** `post-auth-next.test.ts` "a banned admin is treated as a non-admin" is identical to the non-admin case, because both mock `liveAdminRow` as null. The ban logic is only covered in `lib/admin-auth.test.ts`. Harmless.
4. **Length cap on the raw input.** `lib/return-path.ts:1029` checks length before normalization. Percent-encoding can grow the value up to about 6 times, and `loginUrl` and `postAuthUrl` encode it again. A crafted 2 KB link could produce an oversized `Location` header and a 431 for the person who clicks it. There is no security impact. A length check on the output too would close it.

### Checked and fine

- Every input you listed is rejected, except the dot-segment forms in Critical 1:
  - `//`, `/\`, a tab, a newline, DEL, absolute URLs, `javascript:`, arrays and 2049 characters.
  - `/%2F%2Fevil.com` and `/%5C...` stay as same-origin path text and are not decoded in the `Location` header.
- Orbit and redirect loops:
  - A non-admin, a banned user and a demoted admin never get `redirect(next)` into `/orbit` or `/admin`.
  - The encoded form `/%6Frbit` is not caught by `isAdminOnlyPath`, but every Orbit page and the layout call `requireAdmin()`. That sends a non-admin to `/post-auth` with no `next`, so there is no loop.
- Proxy scope:
  - The proxy only covers `/orbit`.
  - A cookie that is present but invalid ends at `/login` with no `next` and no loop.
- Does each test fail without the change?
  - The `return-path`, `proxy`, `next.config`, `liveAdminRow`, `authz` and `profile-name` tests fail without it.
  - The non-admin tests in `post-auth-next` fail if the admin gate is removed.
  - The `/dashboard` test was run red against the old page, per the report.

I saved a note in `.claude/agent-memory/anthology-reviewer/project-return-path-url-normalization.md`. It is git-ignored, so it needs `git add -f`, and I left it uncommitted for you. I started no background commands.

**Verdict: Request changes. Fix Critical 1 and add the dot-segment tests before this merges. The rest of Task 1 is sound.**