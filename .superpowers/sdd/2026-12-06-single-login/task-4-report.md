# Task 4 report: Users list, user detail, legacy user routes removed

Branch `wt-15-task4`, based on `origin/main` (91ee9e0), then merged with `origin/feat/single-login` (6c25612, Task 2).

## Commits

- `7935e6b` feat(orbit): user search and detail with sessions and impersonation
- `48c70ce` Merge of `origin/feat/single-login` (one conflict, `app/(orbit)/orbit/users/page.tsx`, resolved by taking my page with Task 2's import paths)
- A final commit with the swap follow-ups and this report (see `git log`).

## SWAP(task-2) stand-ins: all swapped, none remain

| Stand-in | Replaced by |
|---|---|
| `components/orbit/swap-task2.tsx` (re-export of the header and a minimal `OrbitPagination`) | deleted |
| `OrbitPageHeader` import in `users/page.tsx` and `users/[id]/page.tsx` | `@/components/orbit/orbit-page-header` |
| `OrbitPagination` import in `users/page.tsx` | `@/components/orbit/orbit-pagination` (real one has no `"use client"`, so passing `hrefFor` from a server page works) |

`orbitFetcher` and `OrbitLoadError` were never needed: both pages read on the server.
`grep -rn "SWAP(task\|swap-task2" app components lib` is empty.

## Files

Created:
- `lib/orbit/user-list-params.ts` (+ test): `OrbitUserStatus`, `ORBIT_USERS_PAGE_SIZE = 50`, `parseOrbitUserListParams`, plus `escapeLikePattern` and `orbitUsersHref` (pure helpers).
- `lib/orbit/users.ts` (+ test): `listOrbitUsers`, `getOrbitUserDetail`, `OrbitUserRow`, `OrbitSessionRow`, `OrbitUserWorkspaceRow`.
- `lib/orbit/impersonation-url.ts` (+ test): `impersonationLandingUrl(body)`, follows only a same-origin path from the impersonate route, else `/`.
- `app/(orbit)/orbit/users/[id]/page.tsx` (+ `page.test.ts`).
- `components/orbit/user-impersonate-button.tsx`, `components/orbit/orbit-date-time.tsx` (client component, see Deviations).

Modified: `app/(orbit)/orbit/users/page.tsx`, `components/orbit/user-actions.tsx` (`afterDeleteHref`, clearer delete dialog copy), `app/actions/orbit-users.ts` (`revalidatePath("/orbit/users", "layout")` x3), `app/actions/orbit-users.test.ts` (asserts the call for ban, role and delete).

Deleted: `app/api/admin/users/route.ts`, `[id]/route.ts`, `[id]/ban/route.ts`, `[id]/unban/route.ts`. `impersonate/` stays.

## Interfaces exported (as published)

- `type OrbitUserStatus = "all" | "active" | "banned"`, `parseOrbitUserListParams(sp)`, `ORBIT_USERS_PAGE_SIZE = 50` (in `lib/orbit/user-list-params.ts`).
- `listOrbitUsers(p)`, `getOrbitUserDetail(id)` (in `lib/orbit/users.ts`).
- `UserImpersonateButton({ userId })`; `UserDeleteButton` gains `afterDeleteHref?: string`.

## Tests (all in Docker, own volume `kanbanica-15t4-nm`, removed afterwards)

- Red first: the new tests failed before the code existed (5 files failed, 3 revalidate tests failed).
- After the merge and swap: `pnpm exec vitest run lib/orbit "app/(orbit)" app/actions/orbit-users.test.ts app/legacy-admin-removed.test.ts "app/api/admin"` gave 9 files, 42 tests passed. A wider run that also included `components/orbit` and `app/admin-console-links.test.ts` gave 12 files, 57 tests passed.
- `pnpm typecheck`: clean. `pnpm lint:tokens`: clean.
- I did not run the full `pnpm test` suite (the dispatch says CI runs it on the PR). `route-guards.test.ts` (Task 1) is not in this tree yet, so the deletions are not checked against it.
- `biome check` on the new files: only repo-wide advisory rules left (`noJsxPropsBind`, `useDestructuring`, `&&` in JSX). I restored the repo's inline `type` import style after `--write`.

## Manual check (BrowserOS Neo, throwaway stack, 66 seeded users, host `t4.127.0.0.1.nip.io:3960`)

Done: search by part of an email (`person0` gives 9), `100%` finds the one `100% Real_Name` user and `_` only that one (wildcards escaped), Banned tab, Active tab with a query, page 2 shows 16 of 66, `page=99` redirects to page 2, `page=-3&status=x` falls back to page 1 of all, empty result shows "No users found" with "Clear filters". Detail: sessions (expired one hidden, impersonated one shows `root@example.com`) and workspaces (long name wraps). Ban refreshes the detail in place: ban reason "Disabled by Orbit admin" shows and sessions drop to 0; unban restores. Impersonate Maya: banner shows in her workspace; "Exit impersonation" returns to Maya's Orbit page as the admin. Impersonate is hidden for an admin target and for yourself (the self page shows a note). Delete from the detail page lands on `/orbit/users` with the count down by one. Unknown id renders the 404. Light and dark at 1440 and 390: no horizontal page overflow (tables scroll inside their card), keyboard focus ring on the email link.

Not rendered: 1024 and 768 widths; the load-error states (the pages have none, they read on the server); a signed-out visit (Task 1's proxy owns that).

## Deviations and additions

1. `OrbitDateTime` (new client component): server components cannot know the viewer's time zone, and the old list formatted in the server's zone. It renders UTC on the server and the viewer's zone after mount (`useSyncExternalStore`), with the UTC instant in the tooltip.
2. Own row on the list and the whole detail page hide the role, ban and delete controls, since the actions refuse them silently; a note says "This is you" / "This is your own account...". The impersonate button is hidden for admin targets and for yourself.
3. The user detail shows the four facts ("Status", "Role", "Email verified", "Joined") as one card with a definition list rather than four stat cards.
4. `getOrbitUserDetail` selects explicit session columns: the legacy route returned `session.token` (a live credential) to the browser. "Impersonated by" shows the admin's email when that account exists, else the raw id.
5. `listOrbitUsers` escapes `%`, `_` and `\` in the search and orders by `createdAt desc, id desc` so paging is stable. The list page shows "1 user" (singular) in the description.
6. Delete dialog copy now names what happens to comments and activity (carried over from the legacy dialog) and is sentence case.
7. `impersonationLandingUrl` is local to Task 4. Task 1's `parseSafePath` could replace it once merged (optional).

## For the docs task (Task 8)

- `docs/authentication.md` lines 192 and 266 (and the two `docs/bugs/2026-12-0*orbit-ban-does-not-revoke-sessions.md` files) mention `app/api/admin/users/[id]/ban/route.ts` and "the legacy admin user page". The ban route is gone: Orbit's `toggleUserBanAction` (revokes sessions in one transaction) is the only ban path. Impersonation now starts from `/orbit/users/[id]`. Leave the bug files as history.
- `CLAUDE.md` "Legacy admin impersonation" paragraph: impersonate route stays, the button lives on the Orbit user detail page.
- No `/api/admin/users` GET, DELETE, ban or unban routes exist any more (only `impersonate`).

## Worth remembering (project map)

- `lib/orbit/` - server reads for Orbit pages (`users.ts`: `listOrbitUsers`, `getOrbitUserDetail`; `user-list-params.ts`: URL params for `/orbit/users`); `components/orbit/orbit-date-time.tsx` shows UTC timestamps in the viewer's zone.
- Memory note saved (git-ignored here): `reference-private-host-nip-io-cookie-jar`.
