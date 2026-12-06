### Task 1: Return path, proxy, legacy redirects, live admin check, `/post-auth`

**Model:** sonnet (security-sensitive)

**Files:**
- Create: `lib/return-path.ts`, `lib/return-path.test.ts`, `lib/profile-name.test.ts`, `proxy.ts`, `proxy.test.ts`, `next.config.test.ts`, `app/post-auth/post-auth-next.test.ts`, `app/api/admin/route-guards.test.ts`.
- Modify: `lib/profile-name.ts` (`safeNextPath`), `lib/admin-auth.ts` (+ `liveAdminRow`), `lib/admin-auth.test.ts`, `lib/authz.ts` (`requireAdmin`), `lib/authz.test.ts` (3 redirect expectations), `next.config.mjs` (`redirects()`), `app/post-auth/page.tsx`, `app/post-auth/post-auth-invite.test.ts` (calls now pass `{ searchParams: Promise.resolve({}) }`).

**Interfaces:**
- Produces:
  - `lib/return-path.ts`:
    - `RETURN_PATH_MAX_LENGTH = 2048`
    - `parseSafePath(raw: unknown): string | null`
    - `safeReturnPath(raw: unknown): string | null`
    - `isAdminOnlyPath(path: string): boolean`
    - `postAuthUrl(next: string | null): string`
    - `loginUrl(next: string | null): string`
    - `singleParam(v: string | string[] | undefined): string | undefined`
  - `lib/admin-auth.ts`: `type LiveAdmin = { email: string; role: string; banned: boolean }`; `liveAdminRow(userId: string): Promise<LiveAdmin | null>`; `getAdminSession()` (unchanged signature).
  - `lib/authz.ts`: `requireAdmin()` (unchanged signature; a non-admin → `redirect("/post-auth")`).
  - `proxy.ts`: `proxy(request: NextRequest): NextResponse`; `config = { matcher: ["/orbit", "/orbit/:path*"] }`.
  - `app/post-auth/page.tsx`: `PostAuthPage({ searchParams }: { searchParams: Promise<{ next?: string | string[] }> })`.

- [ ] **Step 1: Write the failing tests.**
  - `lib/return-path.test.ts`:
    ```ts
    it("keeps a same-origin path with query and hash", () => {
      expect(parseSafePath("/orbit/users?status=banned#x")).toBe("/orbit/users?status=banned#x");
      expect(parseSafePath("/a/../orbit")).toBe("/orbit");
      expect(parseSafePath("/%2F%2Fevil.com")).toBe("/%2F%2Fevil.com");
    });
    it("rejects scheme-relative, backslash, absolute, control-character, array and over-long values", () => {
      for (const v of ["//evil.com", "/\\evil.com", "/a\\b", "https://evil.com", "javascript:alert(1)",
        "/\tevil", "/a\u007f", "", "orbit", undefined, null, 42, ["/a"], `/${"a".repeat(2048)}`]) {
        expect(parseSafePath(v)).toBeNull();
      }
    });
    it("safeReturnPath refuses auth and API targets on a segment boundary", () => {
      for (const v of ["/login", "/login?next=/x", "/api/join/consume", "/post-auth", "/admin/login",
        "/complete-profile", "/setup", "/signup", "/forgot-password", "/reset-password/x", "/_next/x"]) {
        expect(safeReturnPath(v)).toBeNull();
      }
      expect(safeReturnPath("/loginx")).toBe("/loginx");
      expect(safeReturnPath("/admin/users")).toBe("/admin/users");
    });
    it("isAdminOnlyPath", () => {
      expect(isAdminOnlyPath("/orbit")).toBe(true);
      expect(isAdminOnlyPath("/orbit/users?x=1")).toBe(true);
      expect(isAdminOnlyPath("/admin")).toBe(true);
      expect(isAdminOnlyPath("/orbital")).toBe(false);
      expect(isAdminOnlyPath("/administrator")).toBe(false);
      expect(isAdminOnlyPath("/ws-1/space/list/l")).toBe(false);
    });
    it("builds encoded post-auth and login URLs", () => {
      expect(postAuthUrl(null)).toBe("/post-auth");
      expect(postAuthUrl("/orbit/users?status=banned")).toBe("/post-auth?next=%2Forbit%2Fusers%3Fstatus%3Dbanned");
      expect(loginUrl("/orbit")).toBe("/login?next=%2Forbit");
      expect(singleParam(["/a", "/b"])).toBeUndefined();
    });
    ```
  - `lib/profile-name.test.ts` (mock `@/lib/db`): "safeNextPath refuses a backslash path" (`"/\\evil.com"` → `"/post-auth"`); "keeps /post-auth with its next" (`"/post-auth?next=%2Forbit"` unchanged); "keeps /join/abc".
  - `next.config.test.ts`:
    - "maps every legacy admin URL in order": `await (await import("./next.config.mjs")).default.redirects()` deep-equals the 13 entries of Ruling 8, each with `permanent: false`.
    - "never redirects /api/admin": no `source` starts with `/api`.
  - `proxy.test.ts`:
    - "a request without a session cookie goes to login with next": `proxy(new NextRequest("http://localhost/orbit/users?status=banned"))` → status 307, `location` ends with `/login?next=%2Forbit%2Fusers%3Fstatus%3Dbanned`.
    - "a request with a session cookie passes": cookie `better-auth.session_token=a.b`, and also `__Secure-better-auth.session_token=a.b` → no `location` header.
    - "matches /orbit only": `config.matcher` equals `["/orbit", "/orbit/:path*"]`.
  - `lib/admin-auth.test.ts`: add "liveAdminRow returns null for a banned admin, a user role and a missing row, and the row for an active admin". The existing `getAdminSession` cases stay green.
  - `lib/authz.test.ts`: the three non-admin cases now expect `redirect("/post-auth")`.
  - `app/post-auth/post-auth-next.test.ts` (same mocks as `post-auth-invite.test.ts`, plus `@/lib/admin-auth` `liveAdminRow` and `@/lib/workspace-landing`):
    - "an admin follows next into Orbit" → `/orbit/users`.
    - "a non-admin never lands in Orbit" (`liveAdminRow` → null) → not `/orbit/users`; it reaches the landing logic.
    - "a banned admin is treated as a non-admin" (same expectation).
    - "a non-admin follows an app path" (`next=/ws-1`) → `/ws-1`.
    - "next=//evil.com is ignored".
    - "a pending invite wins over next" → `/api/invite/consume`.
    - "the name step keeps next" → `completeProfileUrl` receives `/post-auth?next=%2Forbit%2Fusers`.
    - "no session sends to login with next" → `/login?next=%2Forbit%2Fusers`.
  - `app/api/admin/route-guards.test.ts`:
    - "every exported admin handler calls getAdminSession": walk `app/api/admin` for `route.ts` (`readdirSync(dir, { recursive: true })`). For each file, the count of `/export async function (GET|POST|PUT|PATCH|DELETE)\b/g` is at least 1, and the count of `getAdminSession()` is at least that number.
- [ ] **Step 2: Run them to see them fail.** Run in Docker: `pnpm vitest run lib/return-path.test.ts lib/profile-name.test.ts next.config.test.ts proxy.test.ts lib/admin-auth.test.ts lib/authz.test.ts app/post-auth app/api/admin/route-guards.test.ts`. Expected: FAIL (missing modules and new expectations). `route-guards` already passes.
- [ ] **Step 3: Implement.**
  - `lib/return-path.ts` per Ruling 6.
  - `safeNextPath` → `parseSafePath(next) ?? "/post-auth"`.
  - `liveAdminRow` per Ruling 9; `getAdminSession` and `requireAdmin` call it.
  - `proxy.ts`: `getSessionCookie(request)` from `better-auth/cookies`. Without a cookie, `NextResponse.redirect(new URL(loginUrl(pathname + search), request.url))`; otherwise `NextResponse.next()`.
  - `next.config.mjs`: `async redirects()` with Ruling 8's array.
  - `app/post-auth/page.tsx` per Ruling 6 (`next` parsed once at the top with `safeReturnPath(singleParam(...))`).
- [ ] **Step 4: Run the tests to see them pass.** Same command. Expected: PASS. Then run in Docker: `pnpm typecheck && pnpm test`. Expected: PASS.
- [ ] **Step 5: Build check.** Run in Docker (build env vars): `pnpm build`. Expected: success, and the route summary lists the proxy (`ƒ Proxy`). If Next reports an unknown file convention, stop and report; do not rename it to `middleware.ts` without a ruling.
- [ ] **Step 6: Commit** `feat(auth): safe next return path, Orbit proxy, legacy admin redirects`.

**Acceptance:** Review Focus 1, 2 and 4 are pinned by tests. `requireAdmin` and `getAdminSession` share one check.

---

