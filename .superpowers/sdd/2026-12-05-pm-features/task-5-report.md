# Task 5 report: `list_tasks` service

Branch `wt-pm-task5`, from `feat/pm-card-model` (Task 1 included). Files: `lib/services/task-list-service.ts`, `lib/services/task-list-service.test.ts`. No schema change, no migration, no `refreshWorkspace` (read only).

Status: DONE. Concerns are at the end.

## Exact interface for Task 6 (MCP wiring) and the UI tasks

```ts
// lib/services/task-list-service.ts
export const LIST_TASKS_SCOPE_ERROR = "Give exactly one of workspaceId, projectId or listId.";
export const LIST_TASKS_POSITION_ERROR = "orderBy position needs listId.";
export const LIST_TASKS_ASSIGNEE_ERROR = "Use assigneeId or unassigned, not both.";
export const LIST_TASKS_UPDATED_SINCE_ERROR = "updatedSince must be an ISO date-time.";   // added, see Decisions
export const DEFAULT_LIST_TASKS_LIMIT = 50;
export const MAX_LIST_TASKS_LIMIT = 200;
export type ListTasksFilters = { workspaceId?, projectId?, listId?, statusIds?, statusTypes?, statusRoles?, types?, parentTaskId?, includeSubtasks?, assigneeId?, unassigned?, agentAssigneeId?, tagNames?, externalRef?, updatedSince?, includeArchived?, orderBy?: "updated" | "created" | "position", limit?, cursor? };
export type TaskListItem = { id, seqNumber, title, type, status: { id, name, type, role } | null, priority, dueDateStart, dueDateEnd, externalRef, parentTaskId, project: { id, name }, list: { id, name } | null, workspaceId, tags: string[], assignees: { userId, name }[], agentAssignees: { id, name, working: boolean }[], archived, createdAt, updatedAt };
export function listTasks(actor: Actor, filters: ListTasksFilters): Promise<{ ok: true; tasks: TaskListItem[]; nextCursor: string | null } | { error: string }>;
```

Error strings the service can return, for the MCP `SAFE_ERRORS` list (Task 6): the four `LIST_TASKS_*` constants, `INVALID_CURSOR_ERROR` ("Invalid cursor"), `SESSION_UNAVAILABLE_ERROR`, "List not found", "Project not found", "Workspace not found".

Mapping for Task 6: `tags` (tool) maps to `tagNames`; `agentAssignees[].id` is already the agent id (mapped from `agentId`).

## Behavior

- Validation order (all before any query): scope count, position without `listId`, assignee vs unassigned, cursor kind, `agentAssigneeId: "me"` without `actorAgentId(actor)` (session first, then named agent), then `updatedSince`.
- Scope: `listId` / `projectId` go through `resolve*Context` + `authorizeWithGate(..., "view")`; denied reads "List not found" / "Project not found". `workspaceId` goes through `actorCanUseWorkspace` + `actorAccessibleSpaceIds` (named agents: only granted projects). Empty accessible set returns an empty page with no task query.
- Base conditions: `task.workspace_id = ws` (so `task_workspace_id_idx` is usable, F23), `inArray(effectiveTaskSpaceId, spaceIds)`, `notDeleted()`, archived task and archived list excluded unless `includeArchived`, top-level only unless `includeSubtasks` or `parentTaskId`.
- F6: `statusRoles` given skips the default OPEN/ACTIVE type filter (an explicit `statusTypes` still ANDs in). `externalRef` given includes subtasks (unless `includeSubtasks: false` is explicit) and all status types (unless `statusTypes` given); archived stay out unless `includeArchived`. `statusIds` overrides `statusTypes` and the default.
- Working state: `working: agent.working?.live === true`. `loadAgentAssigneesByTask` computes `live` from `isWorkLive(lastSeenAt, workingSince, now)` (missing `lastSeenAt` is not live) and also false for an ended session.
- Subqueries (person assignee, unassigned, agent assignee, tags) are raw `sql` fragments, not `db.select` builders, so they do not consume the queue of the shared test db mock.
- Order and keyset: as the brief's table. Cursor times go in as `::text`, cast back with `::timestamptz`; position uses `::int` casts.
- Batch loads (tags ordered by name, assignees ordered by assignment, agents via `loadAgentAssigneesByTask(ids)`) run in parallel for the page's ids only (not the extra row), none for an empty page.

## Decisions and deviations

1. Added `LIST_TASKS_UPDATED_SINCE_ERROR` ("updatedSince must be an ISO date-time."), returned before any query. Without it an unparsable `updatedSince` makes drizzle throw on `toISOString`. Task 6's zod schema should still validate the format; this is the service-level backstop.
2. Empty arrays (`statusIds: []`, `tagNames: []` and so on) mean "no filter", never "match nothing".
3. Tag names are trimmed and lowercased before the `lower(tag.name) in (...)` match.
4. Archived project in `listId` / `projectId` scope is viewable (as the preflight noted), while workspace scope excludes archived projects through `actorAccessibleSpaceIds`.
5. Subtasks of listless parents stored with neither list nor space have a null effective space and never match. Same as the other readers that use `effectiveTaskSpaceId`.

## TDD evidence

RED (test file first, module missing): `Cannot find package '@/lib/services/task-list-service'`, 0 tests ran.
GREEN after implementation: `Test Files 1 passed`, `Tests 39 passed`. Mutation checks (dropped `notDeleted()`, dropped the roles skip) made 23 tests fail; both reverted.

## Verification (Docker, `node:26-bookworm-slim`, worktree mounted)

- `pnpm vitest run lib/services`: 15 files, 567 tests passed.
- `pnpm typecheck`: exit 0.
- `pnpm lint:tokens`: clean.
- `pnpm test`: `Test Files 185 passed (185)`, `Tests 2961 passed (2961)`.
- `pnpm exec biome check` on my two files: only `lint/style/useImportsFirst` x6 in the test file (the `vi.mock`-then-import pattern; the same finding exists in other service tests). The source file is clean.
- Real Postgres 16 (throwaway container and network, removed afterwards; temp test and JSON deleted): migrated 0000 to 0046, rendered the where and order for three filter mixes (every filter on with an updated cursor, created cursor with unassigned and statusIds, list scope with a position cursor and `includeArchived`) and ran each as a parameterized query through postgres-js. All three executed without error. The database was empty, so this proves syntax and parameter typing, not row semantics.
- No migration change: `pnpm db:generate` not needed (no schema edit).

## Concerns

- Test infrastructure for this service uses its own select chain (records where/orderBy/limit) and `permissionsMock()` from `test/authz-mock.ts`; `loadAgentAssigneesByTask` is mocked, so the real loader's `live` calculation is covered only by its own tests (`agent-assignment-service.test.ts`).
- Row-semantics of the keyset and the raw subqueries were not checked against seeded data, only against the SQL parser.
- The report and `.superpowers` files are untracked; the commit holds only the two source files.
