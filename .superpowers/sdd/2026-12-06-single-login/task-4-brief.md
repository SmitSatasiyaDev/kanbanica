### Task 4: Users: searchable list, detail with sessions and impersonation

**Model:** sonnet

**Files:**
- Create:
  - `lib/orbit/user-list-params.ts` + test, `lib/orbit/users.ts` + `lib/orbit/users.test.ts` (db select-queue mock, pattern of `app/api/admin/workspaces/[id]/route.test.ts`).
  - `app/(orbit)/orbit/users/[id]/page.tsx` + `page.test.ts`, `components/orbit/user-impersonate-button.tsx`.
- Modify: `app/(orbit)/orbit/users/page.tsx`, `components/orbit/user-actions.tsx` (`UserDeleteButton` `afterDeleteHref?: string`), `app/actions/orbit-users.ts` (`revalidatePath("/orbit/users", "layout")` ×3) + `app/actions/orbit-users.test.ts` if it asserts the call.
- Delete: `app/api/admin/users/route.ts`, `app/api/admin/users/[id]/route.ts`, `app/api/admin/users/[id]/ban/route.ts`, `app/api/admin/users/[id]/unban/route.ts`.

**Interfaces:**
- Consumes: Task 2 `OrbitPageHeader`, `OrbitPagination` (`hrefFor`).
- Produces:
  - `type OrbitUserStatus = "all" | "active" | "banned"`
  - `parseOrbitUserListParams(sp: Record<string, string | string[] | undefined>): { q: string; status: OrbitUserStatus; page: number }`
  - `ORBIT_USERS_PAGE_SIZE = 50`
  - `listOrbitUsers(p: { q: string; status: OrbitUserStatus; page: number }): Promise<{ users: OrbitUserRow[]; total: number }>`
    - `OrbitUserRow = { id; name; email; role: string | null; banned: boolean; createdAt: Date }`
    - Search is `ilike` on name or email; `active` = `banned = false`; ordered by `createdAt` desc; `limit`/`offset`.
  - `getOrbitUserDetail(id: string): Promise<{ user: typeof user.$inferSelect; sessions: OrbitSessionRow[]; workspaces: OrbitUserWorkspaceRow[] } | null>`
    - Sessions: `expiresAt > now`, newest first.
    - Workspaces: `workspaceId, workspaceName, role, status, joinedAt`.
  - `UserImpersonateButton({ userId }: { userId: string })`.

- [ ] **Step 1: Write the failing tests.**
  - `user-list-params.test.ts`: "defaults" (`{}` → `{ q: "", status: "all", page: 1 }`); "trims q and caps it at 100"; "unknown status and bad page fall back" (`status=x&page=-3` → `all`, `1`); "arrays are ignored".
  - `users.test.ts`: "detail is null for an unknown id"; "detail returns user, sessions and workspaces from three selects".
  - `users/[id]/page.test.ts` (mock `requireAdmin`, `getOrbitUserDetail`, `notFound`):
    - "guards before reading": the call order is `requireAdmin` then `getOrbitUserDetail`.
    - "an unknown id is notFound".
  - The existing `route-guards.test.ts` and the guard glob keep passing after the deletions.
- [ ] **Step 2: Run them to see them fail.** Run in Docker: `pnpm vitest run lib/orbit 'app/(orbit)/orbit/users' app/actions/orbit-users.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** Ruling 12:
  - The query functions.
  - The list page: GET form, status tabs as `Link`s styled as a segmented control with `Button` `asChild`, a Table, `OrbitPagination` with `hrefFor`.
  - The detail page: port the layout of `git show 'v0.14.0:app/admin/(protected)/users/[id]/page.tsx'` into server markup with Card, Table and Badge.
  - The impersonate button (Ruling 14). `afterDeleteHref`: after a successful delete, `router.push(afterDeleteHref)` instead of `router.refresh()`.
  - Then delete the four routes.
- [ ] **Step 4: Run the tests to see them pass.** Run in Docker: same, then `pnpm typecheck && pnpm lint:tokens && pnpm test`. Expected: PASS.
- [ ] **Step 5: Manual check** (BrowserOS neo):
  - Search by part of an email. Banned tab. Page 2 with more than 50 seeded users.
  - Open a user: sessions and workspaces show.
  - Ban: their sessions vanish and the ban reason shows.
  - Impersonate a member: the banner shows. "Exit impersonation" returns to that user's Orbit page.
  - Delete a user from the detail page: you land on the list.
  - Impersonate is hidden on your own row and on an admin.
  - Mobile 390 px, dark mode.
- [ ] **Step 6: Commit** `feat(orbit): user search and detail with sessions and impersonation`.

**Acceptance:** The legacy users list and detail lose nothing (search, status filter, paging, sessions, workspaces, ban reason, impersonate, delete).

---

