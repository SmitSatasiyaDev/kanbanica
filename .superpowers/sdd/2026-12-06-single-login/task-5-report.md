# Task 5 report: Workspaces list and detail, force delete fix

Branch `wt-15-task5`, base `91ee9e0` (origin/main). Status: done.

## Files

Created:
- `app/(orbit)/orbit/workspaces/page.tsx` (`requireAdmin()`, title "Workspaces", renders `OrbitWorkspacesList`).
- `app/(orbit)/orbit/workspaces/[id]/page.tsx` (`requireAdmin()`, title "Workspace", renders `OrbitWorkspaceDetail`).
- `components/orbit/workspaces/orbit-workspaces-list.tsx`, `orbit-workspace-detail.tsx`.
- `components/orbit/workspaces/force-delete.ts` and `force-delete.test.ts`.
- `components/orbit/workspaces/task-2-standins.tsx` (see SWAP list).

Modified (Ruling L3):
- `app/api/admin/workspaces/[id]/route.ts`
- `app/api/admin/workspaces/[id]/route.test.ts`

## Interfaces exported

- `canForceDelete(typed: string, name: string): boolean`: exact match, no trimming, false for an empty name.
- `OrbitWorkspacesList()`, `OrbitWorkspaceDetail({ id })`.

## Force delete fix (L3)

- DELETE now selects every `task_attachment.file_url` of the workspace (join on `task.workspace_id`, so trashed tasks and inline images are included, with no large `IN` list) and deletes those files from storage before the workspace row. A failed delete is logged by count (no keys, no secrets) and does not stop the delete; a missing file is not counted as a failure. This is the same best-effort behavior as `deleteStorageForTasks` and the existing agent avatar sweep.
- The notice email HTML escapes the workspace name and the reason (`& < > " '`). The text part keeps the raw name.
- Select order in the handler: workspace, creator email, task files, agent images. `queueWorkspace` in the test mirrors it.
- Tests added: task files deleted before workspace rows (order asserted, with agent avatars after), a failing task file still lets the delete finish, name and reason escaped in html while the text part is raw. The four existing tests still pass.

## Tests (Docker, `node:26-bookworm-slim`)

- Red first: `pnpm vitest run components/orbit/workspaces app/api/admin/workspaces` failed (missing module, 4 route tests).
- Green: `pnpm vitest run components/orbit/workspaces app/api/admin/workspaces` gave 2 files, 8 tests passed.
- `pnpm typecheck` clean, `pnpm lint:tokens` clean.
- `pnpm exec biome check` on touched files: formatting clean. Remaining findings are the repo's baseline rules (`noJsxPropsBind`, `useImportType` on `NextRequest`, `useImportsFirst` in the test file), the same ones the existing files already have.
- Full `pnpm test` not run (CI does).

## Render check (BrowserOS Neo, throwaway stack in Docker, torn down)

Seeded 63 workspaces, one with an owner row for a missing user, one with HTML in its name, one `DELETING`.
- List at 1440 light and 390 dark: Name link with slug, Owner link to `/orbit/users/[id]` (plain id when the owner is gone), Status badge, Created.
- Pagination: "Page 1 of 2" to "Page 2 of 2" shows 13 rows. Search "Acme" gives 1 total and no pager; a no-match search gives "No workspaces found". Found and fixed a bug: clearing the search returned to the old page number. Now the page resets in the render step when the debounced query changes. Rechecked: clear returns to page 1.
- Detail at 1440 light and 390 dark: stat cards "Projects" / "Tasks" / "Comments", Members table, owner and member names link to `/orbit/users/[userId]`, invited email-only row shows "—".
- Force delete: the button is disabled for "acme" and "Acme ", enabled for "Acme". Confirming lands on `/orbit/workspaces` with 62 total. The workspace row is gone, and the audit row `workspace_force_deleted` was written.
- Unknown id shows the "Not found." load error with a Reload button.

## SWAP stand-ins (list for the lead)

- `components/orbit/workspaces/task-2-standins.tsx` holds `orbitFetcher`, `OrbitFetchError`, `orbitLoadErrorMessage`, `OrbitLoadError`, `OrbitPagination` (the `onPageChange` form only), coded to the plan's signatures. After Task 2 merges: delete this file and import the real ones in the list and detail components (two import lines each; the `// SWAP(task-2)` comments mark them).
- `orbit-workspaces-list.tsx` and `orbit-workspace-detail.tsx` import `OrbitPageHeader` from `@/components/admin/orbit-page-header` (exists on base). Task 2 moves it, so change both imports to `@/components/orbit/orbit-page-header`.

## Deviations and concerns

- Escaped `reason` as well as the name (same line of HTML; the admin route accepts any string).
- Channel message attachments (`channel_message_attachment.file_url`) are still not deleted on force delete. L3 names task attachments and inline images only, so I left it. Worth a follow-up card.
- On the list, `useDebouncedSearch` ignores queries under 2 characters (existing hook behavior), so a one-letter search shows everything.
- Brief step 4 lists `pnpm test`; skipped per dispatch-common (CI runs it).

## For the docs task (Task 8)

- Bug pair `workspace-force-delete-leaves-files-and-unescaped-name`: symptom (files stay in storage after a workspace force delete; name injected into the notice email HTML), root cause (the cascade removes `task_attachment` rows, the only holders of storage keys; unescaped template string), fix (files first, then rows; `escapeHtml` on name and reason), files above.
- Copy on the pages: Projects (not Spaces), "Force delete", "Delete this workspace?", "Delete workspace".

## Fix round 1

Merged `origin/feat/single-login` (6c25612) into `wt-15-task5`.

- Stand-ins removed: `task-2-standins.tsx` is deleted. The list and detail components now import `orbitFetcher` (`@/components/orbit/orbit-fetcher`), `OrbitLoadError`, `OrbitPagination` (`onPageChange` form) and `OrbitPageHeader` (`@/components/orbit/orbit-page-header`). No `SWAP(task-2)` marker is left (the "SWAP stand-ins" and "channel attachments" notes above are superseded by this round).
- Channel files (owner's "nothing deferred" rule): the DELETE handler now also selects `channel_message_attachment.file_url` (joined through `channel_message` and `channel` on `channel.workspace_id`) and deletes those files from storage before the workspace row, log-and-continue like the task files. Task and channel file deletes share one local helper, `deleteFilesBestEffort` (a missing file counts as deleted; failures are logged by count, never keys). Select order is now: workspace, creator, task files, channel files, agent images; `queueWorkspace` in the test has a fourth `channelFiles` parameter in that position.
- New tests (written first, red for 5 tests on the new select order, then green): "deletes the channel message attachment files before the workspace rows" (asserts task files, channel files, agent avatars, then the workspace row, in that order) and "still deletes the workspace when a channel file cannot be deleted".
- Checks in Docker: `pnpm vitest run components/orbit app/api/admin/workspaces "app/(orbit)" app/legacy-admin-removed.test.ts app/admin-console-links.test.ts` gave 7 files, 30 tests passed; after the last format edit, `app/api/admin/workspaces` gave 9 tests passed. `pnpm typecheck` and `pnpm lint:tokens` clean; `biome format` clean on touched files.
- Not re-rendered in the browser: the pages only swapped to the real shared pieces (the real pagination adds `mt-4` and `justify-between`). The lead's integration check should glance at the list pager.
- Docs task: the bug pair should also say that channel message attachment files were left in storage.
