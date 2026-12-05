# Task 4 report: copy statuses from a project (+ Step 8)

Status: DONE (with concerns below, none blocking).
Worktree: .claude/worktrees/agent-a96d7cf4501fd3037, branch `worktree-agent-a96d7cf4501fd3037` (based on a45b54e).

## Commits
- `4d01996` feat(projects): copy statuses from an existing project
- `2ccd626` fix(lists): keep status dashboard category when duplicating a list

## What was built
- `lib/services/status-service.ts`: `COPY_SOURCE_NOT_FOUND`, `COPY_SOURCE_NO_LIST`, `COPY_SOURCE_NO_CLOSED` (verbatim from the brief) and `statusSeedsFromProject(actor, workspaceId, sourceProjectId)`. `canAccessSpace` false -> NOT_FOUND with no DB query; first active list `ORDER BY order_index, created_at, id LIMIT 1`; its statuses `ORDER BY order_index, id`; no CLOSED -> NO_CLOSED; seeds renumbered `(i+1)*1000`.
- `lib/services/project-create-service.ts`: `CreateProjectInput.copyStatusesFrom?: string | null`. After the duplicate-name check and before the count/transaction, a truthy `copyStatusesFrom` calls `statusSeedsFromProject`; an error is returned as is (no write, no transaction); otherwise its seeds feed `statusRowsFor`. `null`/`undefined`/`""` -> `DEFAULT_STATUSES`.
- `app/actions/space.ts`: `createSpace` data type gains `copyStatusesFrom?: string | null` (interface exactly as in the brief). The body already spreads `...data` into `createProject`, so no logic change.
- `lib/mcp/server.ts`: `create_project` gains `copyStatusesFrom: z.string().optional()` with the brief's description, passes it through, tool description gets the appended sentence, three COPY_* messages added to `SAFE_ERRORS` mapping to themselves.
- Docs: `docs/mcp.md` §12 (create_project row, new "Copy statuses" paragraph), `docs/mcp-user-guide.md` (one sentence).
- Step 8: `app/actions/list.ts` `duplicateList` now copies `dashboardCategory`; docs/bugs pair `2026-12-05-{bug,solution}-duplicate-list-drops-status-dashboard-category.md`.

## Differences from the brief / real exports
- `createProject` returns `{ ok, workspaceId, projectId, listId, listName, statuses }` (no `name`/`isPrivate`), as Task 3 found; nothing in this task needed them.
- Step 8: did not reuse `statusRowsFor`/`statusSeedsFromProject`. `duplicateList` needs a source-id to new-id map for task status remapping and keeps the source `orderIndex` (no renumbering), so the shapes do not match. One-line fix instead.
- Step 8 test lives in `app/actions/list-duplicate-limit.test.ts` (the file that already drives `duplicateList` with an insert recorder and a status select). `list-scope.test.ts` only checks denial paths.
- `app/api/mcp/route.test.ts` mock of `status-service` needed the three COPY_* constants (done), as did `lib/mcp/server.test.ts`.

## TDD evidence
RED (Step 2 command, before implementation): `Test Files 3 failed | 1 passed (4); Tests 11 failed | 159 passed (170)`. Failures: `statusSeedsFromProject is not a function` (5), createProject copy cases (3 of the 5 new; the `null/undefined/""` default cases pass by design), MCP `create_project passes copyStatusesFrom` and the 3 error-mapping cases.
Note: `app/actions/space-create.test.ts` passed at RED (3/3). Reason: `createSpace` already spreads `...data` into `createProject`, so only the TypeScript signature was missing. It is a regression/interface guard; the signature was verified by `pnpm typecheck`, not by a runtime failure.
GREEN: `pnpm vitest run` on the 4 files + `app/api/mcp/route.test.ts`: 5 files, 185 tests passed.
Step 8 RED: `app/actions/list-duplicate-limit.test.ts` failed with `dashboardCategory: undefined` in every inserted status row (6 passed, 1 failed). GREEN after the one-line fix.

## Final verification (Docker, node:26-bookworm-slim, worktree mounted)
- `pnpm typecheck`: clean (exit output only `tsc --noEmit`).
- `pnpm test` (full, once, after all code changes): `Test Files 149 passed (149); Tests 2081 passed (2081)`.
- `pnpm exec biome check` on touched files: my two real findings (`useDestructuring`, `noUnsafeOptionalChaining`) were fixed. Remaining findings are all of classes present on the base in the same files: `useImportsFirst` (every test file that puts `vi.mock` before imports, including the new `space-create.test.ts`, copying the sibling pattern), `useImportType` / `useUnicodeRegex` / `noAwaitInLoops` in `lib/mcp/server.ts` and `server.test.ts` (untouched lines), `useDestructuring` at `app/actions/list.ts:326` and `noIncrementDecrement` at `list.ts:537-541` (untouched lines). I could not run biome on the base to diff counts without stashing; judged by line numbers against the diff.
- Docker containers: all runs used `--rm`; none remain.

## Concerns
- Biome is not clean on touched files (advisory in CI, pre-existing classes above). A strict "no findings" reading of Step 6 is not met.
- `statusSeedsFromProject` honors the MCP token rules only through `createProject`'s earlier workspace role check (destination workspace == source workspace by construction, `canAccessSpace` is scoped to that workspace). If it is ever called from elsewhere, the caller must apply the token gate itself.
- Not committed (per instructions): this report.
