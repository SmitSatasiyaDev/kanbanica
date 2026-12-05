# Task 5 report: epic service

Branch `wt-14-task5`, based on `00ebf83` (Task 1). No push.

## Result

- Epic membership rules, readers, progress, search and copies are in place. A card can join, leave and move between epics within the rules, and readers never show a trashed or hidden epic.
- Run in Docker on the remote host: `pnpm typecheck` clean, `pnpm lint:tokens` clean, `pnpm test` 209 files passed (1 skipped), 3854 tests passed (1 skipped).
- Every new test was written first and watched failing (missing exports or behavior). Mutation check on `duplicateList`: with the epic remap removed, both new list tests fail.
- No schema change: nothing for migration 0047 or `pnpm db:generate`.

## Exports (for Tasks 9, 10, 11)

`lib/epics.ts` (pure, client-safe, `import type` from client code)
```ts
export type EpicRef = { id: string; seqNumber: number; title: string };
export type EpicProgress = { total: number; closed: number; hiddenCount: number };
export type EpicMember = { id: string; seqNumber: number; title: string; status: { name: string; color: string; type: string } | null; projectId: string };
export const EPIC_MEMBERS_CAP = 200;
export const EPIC_SEARCH_DEFAULT_LIMIT = 20;
export const EPIC_SEARCH_MAX_LIMIT = 50;
```

`lib/services/epic-service.ts` (also re-exports the three types)
```ts
// error constants (Task 1 text, unchanged)
export const EPIC_NOT_FOUND_ERROR, EPIC_NOT_EPIC_ERROR, EPIC_SUBTASK_MEMBER_ERROR, EPIC_IN_EPIC_ERROR, EPIC_ARCHIVED_ERROR, EPIC_HAS_TASKS_ERROR;

export function checkEpicForCreate(actor, { workspaceId, epicId: string | null, isSubtask, type }): Promise<{ ok: true } | { error: string }>;
// no query when epicId is null; subtask -> EPIC_SUBTASK_MEMBER_ERROR and epic type -> EPIC_IN_EPIC_ERROR with no query

export type EpicChangePlan = { from: string | null; to: string | null; fromRef: EpicRef | null; toRef: EpicRef | null; changed: boolean };
export function checkEpicChange(actor, ctx: TaskContext, epicId: string | null, member?: { type: TaskType; parentTaskId: string | null; epicId: string | null }): Promise<{ ok: true; plan: EpicChangePlan } | { error: string }>;   // reads only; Edit on the card's project, View on the epic's
export function writeEpicChange(actor, ctx, plan): Promise<void>;  // column, epic_changed activity row (withActorSource), refresh of each epic involved; NOT the card itself
export function applyEpicChange(actor, ctx, epicId: string | null): Promise<{ ok: true; changed: boolean } | { error: string }>;  // check + write + refresh of the card (once per task)

export function loadTaskEpic(actor, epicId): Promise<EpicRef | null>;   // resolveTaskContext + View + live top-level epic row
export function loadEpicSummaries(epicIds: string[], accessibleSpaceIds: readonly string[]): Promise<Map<string, EpicRef>>;  // no query for [] ids or [] projects
export function loadEpicProgress(actor, epicTaskId, workspaceId, ownSpaceId?): Promise<{ progress: EpicProgress; members: EpicMember[]; totalMembers: number }>;
export function searchEpics(actor, workspaceId, query, limit?): Promise<EpicRef[]>;   // default 20, max 50
export function hasLiveEpicMembers(epicTaskId): Promise<boolean>;
export function clearTrashedEpicMembers(epicTaskId): Promise<void>;

// SQL for readers over member cards (use inside a query that selects from `task`)
export function epicIsVisibleSql(accessibleSpaceIds): SQL;   // EXISTS: the epic behind task.epic_id is live, top-level, type epic, in those projects
export function noEpicSql(accessibleSpaceIds): SQL;          // task.epic_id is null OR NOT epicIsVisibleSql
```

`app/actions/epic.ts`: `searchEpicsAction(workspaceId, query): Promise<{ epics: EpicRef[] } | { error: string }>` ("Unauthorized" without a session).

`lib/services/task-service.ts`
- `UpdateTaskPatch.epicId?: string | null` (absent leaves it, null removes membership).
- `loadTaskDetail` returns `epic: EpicRef | null`, `epicProgress: EpicProgress | null` (null unless the task is an epic), `epicMembers: EpicMember[]` (max 200, [] unless an epic), `epicTotalMembers: number` (the visible count behind the "Showing 200 of N" line). `getTask` carries them through its spread.

`lib/services/task-list-service.ts`: `ListTasksFilters.epicId?: string` (`"none"` for no epic), `TaskListItem.epicId: string | null`.

`app/actions/task.ts`: `updateTask` data type gains `epicId?: string | null`.

## Behavior notes

- Visibility (PF-10): every reader left-joins `list` and filters on the list's project (`effectiveTaskSpaceId`, or the same `coalesce` on the epic alias inside `epicIsVisibleSql`). Location and permission for the member and the epic come from `resolveTaskContext(id, actor)` then the `actor*` wrappers, so a named agent without a grant gets "Epic not found". Test: "an epic moved to a private project is hidden from a viewer of the old project".
- Two-phase update (PF-16): `updateTask` runs every epic check (`becomes epic with an epic_id`, `leaves epic with live members`, `checkEpicChange`) right after the ref clash check, before the description snapshot or any update. The membership write is the last write, after the activity logs. Test: a bad `epicId` writes nothing (not even the description snapshot).
- Member cap (PF-15): the detail payload lists at most 200 members, open then active then closed (statusless cards count as open), then by number. `totalMembers` comes from the count query. The count and the list share the live, non-archived rule. The member query is skipped when no member is visible.
- `none` filter (PF-39a): `task.epic_id is null or not exists(live visible epic)`. A specific `epicId` also requires the epic to read as visible, so a hidden epic's membership cannot be probed.
- Copies (PF-39b): `duplicateTask` keeps `epic_id` only when `loadTaskEpic` finds the epic for the copier; subtasks never get one. `duplicateList` remaps to the copied epic, keeps an epic outside the copy only if one `loadEpicSummaries` call (the copier's accessible projects) returns it, else null.
- Type change: to `epic` with an `epic_id` set (after the same patch) -> `EPIC_IN_EPIC_ERROR`; `{ type: "epic", epicId: null }` is allowed. From `epic` with live members (archived ones count, trashed ones do not) -> `EPIC_HAS_TASKS_ERROR` before any write. With only trashed members the epic changes type, then `clearTrashedEpicMembers` runs right after the main update.
- Select order for web actors is unchanged unless `epicId` is given, the type leaves `epic`, `epic_id` is set (one epic select at the end of `loadTaskDetail`) or the task is an epic (count plus members). The epic fixtures in existing tests did not move.
- Refreshes: `writeEpicChange` refreshes the old and new epics (layout-wide, `{ taskId }`); `updateTask`'s own final refresh covers the card, so nothing is refreshed twice.
- Activity `epic_changed` titles come from `loadTaskEpic`, so an epic the actor cannot open is logged by id only.

## Concerns

- PF-39c says to reuse `matchesTaskTextSearch` for LIKE escaping. That function does not escape (it takes a pre-wrapped pattern) and also searches descriptions and custom field values, which is wrong for a picker. `searchEpics` matches the title only (plus `#number` or a bare number), with `\`, `%` and `_` escaped (Postgres' default escape). Same intent, different means.
- `TaskListItem.epicId` is null for an epic the viewer cannot see, so it costs one `loadEpicSummaries` select (and, for a project or list scope, the accessible-project lookup) per page that has any `epic_id`. Pages with none cost nothing.
- `duplicateTask` and `duplicateList` do not check the epic's archived flag (only visibility, per PF-39b).
- `checkEpicChange` does not look at `actor.scope` (Task 2 reshapes it); `updateTask` already refuses read-only tokens before reaching it. A caller of `applyEpicChange` alone must do the same.
- Biome: the new files are clean except `useImportsFirst` in the test files (imports after `vi.mock`, the repo's pattern). The existing style noise in `task-service.ts`, `task.ts`, `list.ts` is left alone.

## Hunks in hot files (for merge order)

- `app/actions/task.ts`: one import line, the `epicId` field in `updateTask`'s data type, the `copyEpicId` block in `duplicateTask` and one field in its insert.
- `lib/services/task-service.ts`: the epic-service import block, the `loadTaskDetail` tail, `UpdateTaskPatch.epicId`, the epic block after the `existing` select in `updateTask`, `clearTrashedEpicMembers` after the update and `writeEpicChange` after the logs.
- `app/actions/list.ts`: two imports, the outside-epic lookup before `nextListOrderIndex` and one field in the task insert.

## Tests added

- `lib/services/epic-service.test.ts` (26): every case in the brief plus PF-10, PF-15, search, the shared `none` rule and the plan/write split.
- `lib/services/task-service-epic.test.ts` (13): `updateTask` (remove membership, bad id writes nothing, written last, type guards) and `loadTaskDetail` select counts.
- `lib/services/task-list-service.test.ts` (+4, one assertion updated for `epicId: null`).
- `app/actions/epic-scope.test.ts` (7): `searchEpicsAction`, `duplicateTask` epic copy.
- `app/actions/list-duplicate-limit.test.ts` (+2): remap and the outside epic.

## Worth remembering (project map lines for the lead)

- `lib/epics.ts`: pure epic types and limits (`EpicRef`, `EpicProgress`, `EpicMember`, member cap 200); client code imports types from here.
- `lib/services/epic-service.ts`: epic membership rules (`checkEpicForCreate`, `checkEpicChange` then `writeEpicChange`, `applyEpicChange`), readers (`loadTaskEpic`, `loadEpicSummaries`, `loadEpicProgress`, `searchEpics`) and `epicIsVisibleSql` / `noEpicSql` for filters. Every reader filters on the list's project and reads a trashed, non-epic or hidden epic as no epic.
- `app/actions/epic.ts`: `searchEpicsAction`.
- Cleanup duty: a new reader of `task.epic_id` must go through these helpers (never `task.spaceId` alone); a new path that copies tasks must decide what happens to `epic_id` (duplicate and duplicateList keep it only for an epic the copier can see).
