# Task 3 report: MCP tools for projects, lists and statuses

Status: DONE (with concerns noted below)
Worktree: .claude/worktrees/agent-a5ba728d4f7777284
Branch: worktree-agent-a5ba728d4f7777284 (based on 378b4fc)
Commit: a45b54e `feat(mcp): project, list and status tools`

## What was built

`lib/mcp/server.ts`
- New tools via `define(...)`: `list_statuses` (after `list_task_statuses`), `create_project`, `create_list`, `create_status`, `update_status`, `delete_status` (after `update_task`). Zod shapes, return shapes and descriptions are the brief's, verbatim.
- `ToolDef.destructive?: boolean`; write annotations use `destructiveHint: def.destructive === true`. Only `delete_status` sets it.
- `creates` comment updated to "Creates a task, project, list or status".
- `create_status` passes the tool-level default `dashboardCategory` (OPEN -> OPEN, ACTIVE -> WORKING, CLOSED -> COMPLETED).
- `update_status` with no field returns the "Pass at least one of ..." error without calling the service.
- `update_status` / `delete_status` map "Status not found" to "Status not found. Use list_statuses to see valid ids." before `serviceError`.
- `serviceError` handles `DUPLICATE_NAME_CODE` and `STATUS_IN_USE_CODE` (with numeric `taskCount`).
- New `SAFE_ERRORS` entries exactly as in the brief.
- `create_task` description now says "ids from list_statuses".
- URL helper `listUrl` -> `${APP_URL}/${workspaceId}/${projectId}/list/${listId}`.

Tests: `lib/mcp/server.test.ts` (new mocks for both services, tool-count/annotation updates, read-only list, new describe "project, list and status tools" with 26 cases incl. it.each), `app/api/mcp/route.test.ts` (see differences).

Docs: `docs/mcp.md` (section 5.1 sentence + Never exposed, section 6 sentence, section 11.4 table row, new section 12), `docs/mcp-user-guide.md` (rows, Limits sentence, line 77 replaced), `docs/permission-model.md` section 9 bullet, `CLAUDE.md` "Actor + services" bullet.

## TDD evidence

RED: after adding tests only, `pnpm vitest run lib/mcp/server.test.ts` -> `Tests 23 failed | 77 passed (100)`, e.g. `MCP error -32602: Tool list_statuses not found`.
GREEN: after implementation, `lib/mcp/server.test.ts` 112 passed, `app/api/mcp/route.test.ts` 15 passed (127 total).

## Verification (all in Docker, worktree mounted only)

- `pnpm test`: Test Files 148 passed (148), Tests 2063 passed (2063).
- `pnpm typecheck`: clean (`tsc --noEmit`, no output).
- `pnpm lint:tokens`: `lint:tokens: clean`.
- `pnpm build` (CI env vars): route table printed, no errors. (My `echo EXIT=$?` reported tail's exit code, so exit 0 is not proof by itself; the build printed the full route list with no error lines.)
- `pnpm exec biome check` on the three touched TS files: no findings on lines I added. Remaining findings are pre-existing (useImportType, useUnicodeRegex at server.ts:96/253, noAwaitInLoops at server.ts:1190, useImportsFirst after `vi.mock` in both test files, useUnicodeRegex at server.test.ts:106/107). Two new regexes I wrote use the `u` flag.
- Container `kanbanica-test-agent-a5ba728d4f7777284` was run with `--rm`; none remain. The `kanbanica_node_modules` volume is shared and kept.

## Differences from the brief / plan

1. `app/api/mcp/route.test.ts` was not in the brief's file list but had to change: it mocks every service module, and importing the real `server.ts` now pulls `project-create-service` -> `lib/db` (crashes without DATABASE_URL). I added mocks for `project-create-service` and `status-service` there, and changed its tool-count assertion 20 -> 26 (test name "twenty-six tools").
2. Service signatures matched the brief. Differences worth knowing:
   - `createStatus` / `updateStatus` return `{ ok, workspaceId, listId, status }` where `status` is a `StatusView` including `orderIndex`; the tool drops `orderIndex`.
   - `createProject` returns `{ ok, workspaceId, projectId, listId, listName, statuses }` with no project `name`/`isPrivate`; the tool returns the zod-trimmed `args.name` and the resolved `isPrivate` (default false).
   - `createList` takes `(actor, projectId, { name, color?, description? })`; the tool passes only `{ name }`.
   - `createProject` can return `"Workspace not found"` (token gate); it is already a shared `SAFE_ERRORS` entry. `"Project not found"` is also already there.
3. The brief's single "create tools count against the create limit" test was split into two `it.each` blocks (create vs write-only) to avoid biome `noAwaitInLoops`; same assertions.
4. The brief's step 5 lists the section 5.1 "Phase 5" sentence; I kept the Phase 5 reference and appended the Phase 6 mention with "26 tools in total".

## Concerns

- None blocking. `.superpowers/` is untracked and not committed, per instructions.
- Step 6 `pnpm lint` is advisory/has a backlog; only touched files were checked.
- Steps 7 (manual acceptance) and 8 (push, open PR A) were not done: not requested of me.
