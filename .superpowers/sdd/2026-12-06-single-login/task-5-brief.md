### Task 5: Workspaces list and detail (mechanical port)

**Model:** sonnet

**Files:**
- Create:
  - `app/(orbit)/orbit/workspaces/page.tsx` (`requireAdmin()`, `metadata = { title: "Workspaces" }`, renders `<OrbitWorkspacesList />`).
  - `app/(orbit)/orbit/workspaces/[id]/page.tsx` (`requireAdmin()`, `metadata = { title: "Workspace" }`, renders `<OrbitWorkspaceDetail id={id} />`).
  - `components/orbit/workspaces/orbit-workspaces-list.tsx`, `components/orbit/workspaces/orbit-workspace-detail.tsx`.
  - `components/orbit/workspaces/force-delete.ts` + `force-delete.test.ts`.
- Source to port: `git show 'v0.14.0:app/admin/(protected)/workspaces/page.tsx'` and `'…/workspaces/[id]/page.tsx'`. The API routes stay as they are.

**Interfaces:**
- Consumes: Task 2 `orbitFetcher`, `OrbitLoadError`, `OrbitPagination` (`onPageChange`), `OrbitPageHeader`; `useDebouncedSearch` (`hooks/use-debounced-search.ts`), `SearchInput`.
- Produces: `canForceDelete(typed: string, name: string): boolean` (exact match, no trimming, false for an empty name).

- [ ] **Step 1: Write the failing test** `force-delete.test.ts`: "needs the exact name" (`("Acme","Acme")` true; `(" Acme","Acme")`, `("acme","Acme")` and `("","")` false).
- [ ] **Step 2: Run it to see it fail.** Run in Docker: `pnpm vitest run components/orbit/workspaces`. Expected: FAIL.
- [ ] **Step 3: Port.**
  - List: SWR `/api/admin/workspaces?page=&search=` through `orbitFetcher`. Card + Table with columns "Name" (link to `/orbit/workspaces/[id]`, slug below), "Owner" (link to `/orbit/users/[createdBy]`), "Status" (Badge), "Created".
  - Detail: stat cards "Projects", "Tasks", "Comments" (the legacy said "Spaces"; the copy rule says "project"). A Members table with the name linked to `/orbit/users/[userId]` when present.
  - Force delete with the standard `Dialog`, an `Input`, `canForceDelete`, the error toast, and `router.push("/orbit/workspaces")` on success.
  - Copy from Global Constraints.
- [ ] **Step 4: Run the tests to see them pass.** Run in Docker: `pnpm vitest run components/orbit/workspaces && pnpm typecheck && pnpm lint:tokens && pnpm test`. Expected: PASS.
- [ ] **Step 5: Manual check:**
  - Search, page, open a workspace, follow an owner link.
  - Force delete is refused until the exact name is typed, then lands on the list.
  - Mobile, dark mode.
- [ ] **Step 6: Commit** `feat(orbit): workspaces list and detail`.

**Acceptance:** Parity with the legacy workspace pages, plus cross-links.

---

