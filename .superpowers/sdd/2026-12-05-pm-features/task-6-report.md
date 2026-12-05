# Task 6 report: MCP tools for the card model

Branch `wt-pm-task6`, from `a97a039` (0.11.0 final plus Tasks 1 to 5), then fast-forwarded to `feat/pm-card-model` at `5495c3b` (Task 4 round 1 and round 2). Container: `node:26-bookworm-slim`, worktree mounted, own node_modules volume.

Status: DONE. No round-2 text is pending: every text of Task 4 round 2 is in `SAFE_ERRORS`.

## What was built

- `lib/mcp/server.ts`: 7 new tools (40 in all), new parameters on 7 existing tools, `role` and `type` in outputs, new `SAFE_ERRORS` entries.
- `lib/services/cursor.ts`: `instantString` now checks that the timestamp is a real instant (`isRealInstant`).
- `lib/services/task-list-service.ts`: `includeArchived` at workspace scope also includes archived projects.
- Docs: `docs/mcp.md` (tool tables, new section 15, error table in 14.5, tool count 40, cursor table), `docs/mcp-user-guide.md`.

## Requirements from the lead, one by one

1. list_tasks review:
   - `updatedSince` is `z.string().datetime({ offset: true })` (accepts `Z` and offsets; the plain form accepts only `Z`).
   - SAFE_ERRORS has all four `LIST_TASKS_*` texts; "Invalid cursor", "List not found", "Project not found" and "Workspace not found" were already there.
   - The description says "Empty arrays mean no filter."
   - Workspace scope with `includeArchived: true` unions `actorAccessibleSpaceIds(actor, ws, true)`. Named agents stay capped by their grants. Tests: archived project excluded by default, included with the flag, agent cap with the flag, all-archived case.
   - Tests for archived-project reads at list and project scope, and for tag names trimmed and lowercased (and empty arrays as no filter).
   - `instantString` validates the date (month, real day with leap years, time up to 23:59:59, offset up to 15:59). `2026-13-45 99:99:99` now reads "Invalid cursor". Tested in `cursor.test.ts` for search, notifications, comments, tasks_updated and tasks_created (forged and real values), and at service level for `searchTasks`, `listNotifications` and `listTasks` (both orders).
2. Task 2 texts: `ROLE_TYPE_ERRORS` (all three, keyed by the role's own type), `INVALID_STATUS_VALUE_ERROR` (was already mapped; now reads "The status type, dashboard category or role is not valid."), `TEMPLATE_AND_COPY_ERROR`, `INVALID_TEMPLATE_ERROR`. `update_status` returns `roleCleared`.
3. Task 3: `EXTERNAL_REF_TAKEN_ERROR`, `EXTERNAL_REF_INVALID_ERROR`, `EXTERNAL_REF_NEEDS_LIST_ERROR`, `INVALID_TYPE_ERROR`, `EPIC_SUBTASK_ERROR`, and "Tag not found" mapped to the `list_tags` text. `create_task` and `create_subtask` return `created`. `get_task`, `cardView` and the list outputs carry `type` and `externalRef`; `list_agent_tasks` items carry `type` (F4).
4. Task 4: all of `TAGS_NOT_FOUND_ERROR`, `AGENT_TAG_CREATE_ERROR`, `TAG_NAME_ERROR`, the nine link errors, `DUPLICATE_HAS_DUPLICATES_ERROR` ("This task has duplicates of its own, so it can't be marked as a duplicate."), `EXTERNAL_URL_ERROR`, `PR_STATE_KIND_ERROR`, `EXTERNAL_LINK_LIMIT_ERROR`, `EXTERNAL_LINK_NOT_FOUND`, `EXTERNAL_LINK_REF_ERROR`, and from round 2 `EXTERNAL_TITLE_ERROR` ("title must be at most 200 characters."). `remove_external_link` checks exactly-one with a zod schema (`z.object({ linkId, url }).refine(xor)`) inside `run`, and answers `EXTERNAL_LINK_REF_ERROR`. `add_external_link` caps `title` at 200 in its schema, and its description says an existing URL returns that link with `created: false`.
5. F1: `update_status` guard covers `name`, `color`, `type`, `dashboardCategory`, `position`, `role`; message "Pass at least one of name, color, type, dashboardCategory, position or role."; position-only and role-only calls work (tests).
6. Tool count 40. The explicit name list in `server.test.ts` is kept and extended; `app/api/mcp/route.test.ts` counts updated to 40. The annotation test covers the seven tools (`list_tasks`, `list_tags` read only; the other five idempotent, not destructive).
7. All new write tools go through `define()`: read-scope refusal, session-attach fail-closed, `mcp:write`. They are added to the read-only table and to `WRITE_CALLS` (session marking, attach failure). They do not count against `mcp:create`, as the brief says (no new tool is `creates`). A test checks the rate-limit keys, the refused-at-limit path and the work-claim touch.
8. F20: the stale sentences of `create_task` ("default is the list's first open status"), `create_subtask` ("It starts in the parent's list with the list's first open status.") and `create_list` ("It starts with the statuses Todo, In Progress, Review and Done.") are replaced, and so is `create_project`'s; tests assert the old text is gone.

Also: `reorder_statuses` returns `role` (F13); `get_task` notice names `links` titles and `externalLinks[].title` as other people's text; `search_tasks` description says it matches the external ref.

## Final signatures (for the requester)

Every parameter is optional unless marked required. `ref` = `externalRef`.

| Tool | Kind | Parameters | Result |
|---|---|---|---|
| `list_tasks` (new) | read | exactly one of `workspaceId`, `projectId`, `listId`; `statusIds` (up to 50); `statusTypes` (up to 3 of OPEN, ACTIVE, CLOSED); `statusRoles` (up to 9 roles); `types` (up to 6); `parentTaskId`; `includeSubtasks`; `assigneeId` (userId or "me"); `unassigned`; `agentAssigneeId` (agent id or "me"); `tags` (up to 20 names, 1-50 chars); `externalRef` (1-200, exact); `updatedSince` (ISO date-time, offset allowed); `includeArchived`; `orderBy` (updated, created, position); `limit` (1-200, default 50); `cursor` | `{ items: [{ id, number, numberLabel, title, type, status: { id, name, type, role } or null, priority, startDate, dueDate, externalRef, parentTaskId, project: { id, name }, list: { id, name } or null, workspace: { id }, tags, assignees: [{ userId, name }], agentAssignees: [{ id, name, working }], archived, createdAt, updatedAt, url }], nextCursor }` |
| `list_tags` (new) | read | `workspaceId` (required), `query` (max 50), `limit` (1-200, default 100), `cursor` | `{ items: [{ id, name, color }], nextCursor }` |
| `set_task_tags` (new) | write, idempotent | `taskId` (required), `add` (up to 20 names), `remove` (up to 20 names), `createMissing` (default false); `add` or `remove` is required | `{ tags: string[], changed }` |
| `link_tasks` (new) | write, idempotent | `taskId`, `targetTaskId`, `type` (blocks, blocked_by, relates_to, duplicate_of); all required | `{ changed, links }` |
| `unlink_tasks` (new) | write, idempotent | same as `link_tasks` | `{ changed, links }` |
| `add_external_link` (new) | write, idempotent | `taskId`, `url` (1-2000) required; `kind` (pull_request, branch, commit, url); `title` (max 200); `state` (open, draft, merged, closed; pull requests only) | `{ created, link: { id, kind, url, title, state, label } }` |
| `remove_external_link` (new) | write, idempotent | `taskId` required; exactly one of `linkId`, `url` | `{ removed }` |
| `create_task` | write, creates | adds `type` (task default, feature, bug, chore, spike, epic), `externalRef` (1-200), `tags` (up to 20 names that exist) | card (`id`, `number`, `numberLabel`, `title`, `type`, `externalRef`, `archived`, `status`, `priority`, `startDate`, `dueDate`, `project`, `list`, `workspace`, `url`) plus `created` |
| `create_subtask` | write, creates | adds `statusId`, `type` (not epic), `externalRef`, `tags` | same as `create_task` |
| `update_task` | write, idempotent | adds `type`, `externalRef` (null clears); "Nothing to update" counts both | card (as above, no `created`) |
| `get_task` | read | unchanged | adds `type`, `externalRef`, `status.role`, `links: { blockedBy, blocks, relatesTo, duplicateOf, duplicates, hiddenCount }` (entries `{ id, number, numberLabel, title, status: { name, type } or null, projectId }`), `externalLinks: [{ id, kind, url, title, state, label }]` |
| `list_my_tasks`, `list_agent_tasks` | read | unchanged | items add `type` |
| `search_tasks` | read | unchanged (query also matches the ref) | items add `type`, `externalRef` |
| `list_task_statuses` | read | unchanged | items `{ id, name, type, role }` |
| `list_statuses` | read | unchanged | items add `role` |
| `create_status` | write, creates | adds `role` (one of the nine) | status adds `role` |
| `update_status` | write, idempotent | adds `role` (null clears); guard: one of `name`, `color`, `type`, `dashboardCategory`, `position`, `role` | status adds `role`, `roleCleared` |
| `reorder_statuses` | write, idempotent | unchanged | items add `role` |
| `create_project` | write, creates | adds `statusTemplate` (default, full_workflow; not with `copyStatusesFrom`) | statuses add `role` |
| `create_list` | write, creates | adds `statusTemplate`, `copyStatusesFrom` (a projectId) | statuses add `role` |
| `complete_task` | write, idempotent | unchanged | description now says first `done`-role status, else first completed status |

## TDD evidence

RED before production code:
- `lib/services/cursor.test.ts`, `task-list-service.test.ts`, `list-services.test.ts`, `task-service-write.test.ts`: `Tests 58 failed | 252 passed (310)` (forged instants accepted, archived projects not unioned).
- `lib/mcp/server.test.ts`: `Tests 163 failed | 240 passed (403)` (new tools missing, SAFE_ERRORS texts generic, fields absent).
GREEN: `server.test.ts` 403 passed, `lib/services` plus `lib/mcp` plus `app/api/mcp` 1389 passed.

## Verification (Docker, fresh, final state)

- `pnpm typecheck`: no errors (it caught a named-capture-group use in my first `cursor.ts`: the TS target is below ES2018, so the regex has no groups now).
- `pnpm lint:tokens`: clean.
- `pnpm test`: `Test Files 194 passed (194)`, `Tests 3607 passed (3607)`.
- `biome check` on `lib/mcp/server.ts`, `lib/services/cursor.ts`, `lib/services/task-list-service.ts`: only findings of kinds already present in these files (`useImportType` on inline `type` imports, `useUnicodeRegex` on older regexes, `noAwaitInLoops` in `add_comment`). Formatting and import order are clean. `lib/mcp/server.test.ts` and the other test files were not reformatted wholesale (they had formatter diffs before this task).
- No schema change; `pnpm db:generate` not needed.
- Manual check against a local instance (step 5 of the brief) was not run: no running app in this environment. The behavior is covered by the mocked tool tests and the service tests of Tasks 1 to 5.

## Decisions and deviations

1. `updatedSince` uses `z.string().datetime({ offset: true })`. The lead's note said `z.string().datetime()`; the brief said `z.iso.datetime({ offset: true })`. Both validate; this form is the lead's plus offsets, so `2026-12-01T00:00:00+02:00` works.
2. `remove_external_link`'s exactly-one rule: the SDK shape is a plain object, so the zod refine runs inside `run` and answers the service's fixed text (`Give exactly one of linkId or url.`) instead of a generic schema error. The brief's own text `Pass linkId or url.` is not used.
3. `set_task_tags` answers "Pass add or remove." only when both are absent; `add: []` or `remove: []` is a valid no-op that returns the current tags.
4. None of the seven tools counts against `mcp:create` (brief: no new tool is `creates`). The lead's note mentioned "mcp:create where something is created"; the only tool that can create anything (a tag, with `createMissing`) is a write on an existing task, like the web `createTag` path. Say so if tag creation should also count.
5. `link_tasks` and `unlink_tasks` re-read the links through `resolveTaskContext` and `loadTaskLinks` after the write. If the task can no longer be resolved, they return `{ changed, links: null }` instead of an error, because the change is already made.
6. The `create_task` tag lookup runs after `getListLocation` and before the create, so a caller without Edit may see the tag error before the permission error. Tags are workspace-wide and the caller already passed the workspace gate.
7. The `get_task` content notice now also names `links` titles and `externalLinks[].title`.
8. Test mocks: `task-context` is now an orig-spread mock in `server.test.ts` and `route.test.ts` (task-link-service reads `effectiveTaskSpaceId` when it loads). `getTask` fixtures gained `links` and `externalLinks`.
9. Not used: the remote host the coordinator mentioned; all runs were local Docker.
10. The project map file is missing in this worktree: `.claude/memory/reference-project-map.md` gives "File does not exist".

## Worth remembering (project map)

Suggested line: "MCP tools live in `lib/mcp/server.ts` (40 tools after 0.12.0, counts asserted in `lib/mcp/server.test.ts` and `app/api/mcp/route.test.ts`); card-model tools call `lib/services/task-list-service.ts`, `tag-service.ts` and `task-link-service.ts`; every new service message the model may see must be added to `SAFE_ERRORS`."

## Fix round 1

Base: 60b1771. Edits to `lib/mcp/server.ts` are kept small (0.13.0 Task 6 edits the same file in parallel). Deviations 1, 2 and 4 of the first pass are superseded below.

### Changes

1. `list_tasks` with `agentAssigneeId: "me"` returns `SESSION_ATTACH_ERROR` when `options.sessionAttachFailed` is set, before any service call (fail closed). Tests: refused with the fixed text, the service is not called, no write limit is counted, and other `list_tasks` calls still run.
2. `set_task_tags` with `createMissing: true` now counts against `mcp:create` in addition to `mcp:write`; without it, it is write-only. `ToolDef.creates` may be a function of the arguments, and `define()` evaluates it before `writeBlocked`. This supersedes deviation 4 of the first pass. The read-only table and `WRITE_CALLS` tests are unchanged. `docs/mcp.md` (rate-limit table, §14.1, §15.6 and the removal note) is updated.
3. `remove_external_link`: the zod refine wrapper is gone; `run` checks `(args.linkId === undefined) === (args.url === undefined)` and answers `EXTERNAL_LINK_REF_ERROR`. This supersedes deviation 2. The existing test stays and passes.
4. `updatedSince` is `z.iso.datetime({ offset: true })`. This supersedes deviation 1. A date without a time or offset ("2020-01-01") is now rejected.
5. `link_tasks` and `unlink_tasks` descriptions, and `docs/mcp.md` §15.5, say `links` is null when the task can't be re-read after the change. A test checks both descriptions.
6. The `CONTENT_NOTICE` names `externalLinks[]` (title, label, url) as text written by other people.

Also: `lib/mcp/server.test.ts` was run through the Biome formatter (it had formatter diffs from the first pass).

### RED then GREEN

- RED (server.ts reverted, new tests in place): `lib/mcp/server.test.ts` `Tests 4 failed | 407 passed (411)`: the content notice, `list_tasks` "me" refusal, the link descriptions and `set_task_tags` creating a tag counted against `mcp:create`.
- GREEN: `lib/mcp` plus `app/api/mcp` `Tests 512 passed (512)`.
- `pnpm test`: `Test Files 196 passed (196)`, `Tests 3632 passed (3632)`.
- `pnpm typecheck`: clean. `pnpm lint:tokens`: clean.
- `biome check` on the two files: only the finding kinds already present (`useImportType`, `useImportsFirst`, `useUnicodeRegex`, `noAwaitInLoops`, one `useDestructuring` in an older test). Formatting is clean.

### Real check (brief step 5)

Stack: local Docker, Postgres 17 plus the app (`next dev`) from this worktree, migrations 0000 to 0046 applied by `scripts/migrate.ts`, a seeded workspace, an owner user and a write-scope token (never printed; deleted at teardown), then plain JSON-RPC `tools/call` POSTs to `/api/mcp`. The remote host was not used. Everything was torn down afterwards (containers, network, Postgres volume).

| Tool or flow | Result |
| --- | --- |
| `create_project` with `statusTemplate: "full_workflow"` | 9 statuses; roles in the `list_status` table: Plans backlog, Todo todo, On Hold on_hold, In Progress in_progress, In Review in_review, Waiting on You waiting_on_owner, Blocked blocked, Done done, Cancelled cancelled; order 1000 to 9000, OPEN then ACTIVE then CLOSED. |
| `create_task` with `externalRef` | First call `created: true`; second call with the same ref returned the same task id with `created: false`. |
| Retry path | Five parallel `create_task` calls with the same new ref: one `created: true`, four `created: false`, all the same id. |
| `complete_task` on the full_workflow list | Moved to Done (the CLOSED status with role done), not Cancelled. |
| `list_tasks` filters | `assigneeId: "me"` returned exactly the three assigned tasks; `tags: ["ALPHA"]` (case-insensitive) returned the two tagged tasks; both together returned the one task in both sets; `statusRoles: ["done"]` with `updatedSince` `...+05:30` returned the completed task; `agentAssigneeId: "me"` on a connection without a session gives the existing "no agent session" message. |
| `list_tasks` pages | `orderBy: "position"`, `limit: 4`: four items and a `nextCursor`; the cursor gave the remaining two and `nextCursor: null`. No duplicates, none missing. |
| `link_tasks` / `unlink_tasks` | `blocks` link created (`changed: true`), repeat gave `changed: false`, the target's `get_task` showed the inverse `blockedBy`, `unlink_tasks` removed it. |
| `add_external_link` / `remove_external_link` | A pull-request URL got kind `pull_request` and a label; a repeat gave `created: false` with the same id. Neither or both of `linkId` and `url` gave "Give exactly one of linkId or url."; removal by `url` and by `linkId` both returned `{ removed: true }`. |
| `set_task_tags` with `createMissing` | Created "Alpha" and "beta" and returned both; adding "alpha" to another task reused "Alpha"; an unknown tag without `createMissing` gave the existing "One or more tags don't exist" message. |
| Rate-limit counters | After 14 create-type calls (1 project, 2 + 5 + 5 tasks, 1 `set_task_tags` with `createMissing`), the table held `mcp:create` 14 and `mcp:write` 27: the tag call that did not create counted only as a write. |
| `updatedSince` without an offset | Rejected by the schema ("Invalid ISO datetime"). |

No failure came up, so no extra regression test was needed.

### Real check, second run (the four skipped brief step-5 items)

Run on the merged code: `wt-pm-task6` fast-forwarded to `feat/pm-card-model` 545f64f (no conflicts), a fresh stack built the same way. This time the token was kept only in a temporary file outside the repo and the home folder, deleted at teardown; the containers, network and both volumes are gone too.

| Item | Result |
| --- | --- |
| 1. `create_subtask` with the In Review status id | The subtask came back `created: true` with status In Review (ACTIVE), and the `task` and `list_status` tables agree (role `in_review`). Without `statusId` the subtask lands in Todo (role `todo`). A subtask with `externalRef` was created too. |
| 2a. `link_tasks` `relates_to` | `changed: true`; the other task's `get_task` shows the inverse `relatesTo` entry. |
| 2b. `link_tasks` `duplicate_of` | Alpha duplicate_of Beta: `changed: true`, `duplicateOf` is Beta. |
| 2c. One duplicate-of per task | Alpha duplicate_of a second target refused: "This task is already marked as a duplicate of another task. Unlink it first." |
| 2d. The target can't itself be a duplicate | Gamma duplicate_of Alpha (a duplicate) refused: "That task is itself a duplicate. Link to the original task instead." |
| 2e. A task that has duplicates can't become one | Beta (which has Alpha as a duplicate) duplicate_of Gamma refused: "This task has duplicates of its own, so it can't be marked as a duplicate." All three are the `SAFE_ERRORS` texts, not the generic message. |
| 3. `list_tasks` by list with `types: ["bug"]` | Returned the two top-level bugs (Delta, Parent) and not the task, feature or the bug subtask; with `includeSubtasks: true` the bug subtask (In Review) appears too. |
| 4. `list_tasks` by workspace with `externalRef` | `externalRef: "ref-Gamma"` returned exactly Gamma with its ref and `nextCursor: null`; a ref nothing has returns `[]`; a ref held by a subtask finds the subtask (no `includeSubtasks` needed). |

No failure came up, so again no regression test was needed.

### Concerns

- `feat/pm-card-model` has moved on (now at 3f849d2, with Task 10); this round is on top of 60b1771 and was not re-merged, to keep conflicts with the parallel 0.13.0 Task 6 edits to `lib/mcp/server.ts` small.
- `list_tasks` still takes any 1 to 200 for `limit`; the position cursor was exercised with limit 4 only.
