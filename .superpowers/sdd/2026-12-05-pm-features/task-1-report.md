# Task 1 report: PM card model (schema, migration 0046, pure constants, landing/done helpers, cursor kinds, activity events)

Branch `wt-pm-task1`, from `feat/pm-card-model` (base 88d3059: 0.11.0 with 0.10.0 merged, 33 MCP tools, 0045 newest).

Status: DONE_WITH_CONCERNS (concerns are listed at the end; none block Tasks 2-5).

## What was implemented

- `task` gains `type` (text, not null, default `task`, `task_type_check`) and `external_ref` (text, null), plus the partial unique index `task_list_external_ref_unique` on (`list_id`, `external_ref`) where the ref is not null and `deleted_at` is null.
- `list_status` gains nullable `role` with `list_status_role_check` and `list_status_role_type_check`.
- New tables `task_link` and `task_external_link` (columns and constraints as in the brief, plus the amendments below).
- Migration `db/migrations/0046_pm_card_model.sql` (generated, then hand-ordered; snapshot and journal are the generated ones). `pnpm db:generate` afterwards prints "No schema changes, nothing to migrate".
- Pure modules: `lib/task-types.ts`, `lib/status-templates.ts`, `lib/task-links.ts`, `lib/external-ref.ts`. Server helper: `lib/status-landing.ts`.
- `lib/services/status-service.ts` re-exports the moved constants and types; `statusColumns` selects `role`; `createStatus` builds its row with `role: null`; `statusSeedsFromProject` selects and copies `role`; `statusRowsFor` writes `role` through the seed spread.
- `lib/services/cursor.ts`: kinds `tags`, `tasks_updated`, `tasks_created`, `tasks_position`.
- `lib/activity-log.ts`: eight new event types. `lib/activity-descriptions.ts`: texts for each.

### Amendments applied (preflight rulings)

| Finding | What was done |
|---|---|
| F2 | `pickLandingStatus` / `pickDoneStatus` are pure and live in `lib/status-templates.ts`. They return the chosen row (generic), or null. |
| F9 | 0046 is hand-ordered, opens with `SET LOCAL lock_timeout = '5s'`, and a test checks the order. See Deviation 1 for the one place the amendment cannot hold literally. |
| F10 | Ten backfill updates (nine template names plus the old name `Review`), each by exact name and type, only where `role IS NULL`. |
| F12 | `task_external_link.external_id` column, non-unique index `task_external_link_external_id_idx` on (`workspace_id`, `provider`, `external_id`). `parseExternalUrl` canonicalizes recognized GitHub and GitLab pull request, commit and branch URLs and returns `externalId`. |
| F18 | `normalizeRelatedPair` in `lib/task-links.ts`; CHECK `task_link_relates_to_ordered` using `COLLATE "C"`. |
| F23 | `task_workspace_updated_idx` and `task_workspace_type_idx` are not created. A test asserts neither name appears in the SQL. |
| F26 | `lib/status-landing.test.ts` renders the `ORDER BY` and the `WHERE` with `PgDialect` and compares the SQL text. The pure pickers have fixture tests. The ORDER BY text was also run against real Postgres (see Verification). |
| F27 | `STATUS_TYPES`, `DASHBOARD_CATEGORIES`, `DASHBOARD_CATEGORY_BY_TYPE` moved into `lib/status-templates.ts` and are re-exported from `status-service.ts` (type exports first, value exports second, to satisfy biome's export order). `lib/mcp/server.ts` still imports them from `status-service`, unchanged. |

## TDD evidence

RED (before any production code), command:
`pnpm vitest run db/migrations/pm-card-model-migration.test.ts lib/task-types.test.ts lib/status-templates.test.ts lib/external-ref.test.ts lib/task-links.test.ts lib/status-landing.test.ts lib/activity-descriptions.test.ts lib/services/cursor.test.ts`
Result: `Test Files 8 failed (8)`, `Tests 24 failed | 22 passed (46)`. The failures were the expected ones: the migration entry was undefined (`Cannot read properties of undefined (reading 'tag')`), the new cursor kinds had no shape (`reading 'safeParse'`), and the new modules did not exist. The 22 passing tests were the old cursor and activity-description tests in the same files.

GREEN, same command after implementation: `Test Files 8 passed (8)`, `Tests 104 passed (104)`.

Note: the two service fixtures (`status-service.test.ts`, `project-create-service.test.ts`) were updated for `role`. The first full run after the schema change caught one failure I had not predicted (`createStatus` insert values now carry `role: null`); the test expectation was updated.

## Verification (fresh output, final state)

Run in Docker (`node:26-bookworm-slim`, worktree mounted):
- `pnpm typecheck`: exit 0.
- `pnpm lint:tokens`: `lint:tokens: clean`.
- `pnpm db:generate`: `No schema changes, nothing to migrate`.
- `pnpm test`: `Test Files 184 passed (184)`, `Tests 2920 passed (2920)`.
- `pnpm exec biome check` on the touched and new files: the only remaining findings in my files are `lint/style/useNamedCaptureGroup` in `lib/task-links.ts` (see Concerns). Findings in files I only touched (`cursor.ts` regexes, `activity-descriptions.ts` `/_/g`, `useImportsFirst` in two service tests) were there before.

Migration against real Postgres 16 (throwaway container on its own network, removed afterwards; script deleted):
- Fresh database: 0000 to 0046 applied, 47 rows in `drizzle.__drizzle_migrations`.
- Constraints checked with real inserts: role `done` on an OPEN status refused (23514); unknown role refused; a type change that strands a role refused; `task.type = 'bogus'` refused; same ref twice in one list refused (23505); same ref in another list accepted; a trashed task gives its ref back; `relates_to` with the larger id first refused (23514); self link refused; second `duplicate_of` from one task refused (23505); same pair and kind twice refused; state on a branch link refused; unknown PR state refused; same URL twice on one task refused; two rows sharing an `external_id` accepted; deleting a task cascades to both link tables.
- Upgrade: a database migrated to 0045, seeded with a list using the four old names, a list using the nine template names, and a list with near-miss names (`todo` lowercase, `Todo` as ACTIVE, `Done` as ACTIVE, `Finished`, `Blocked` as CLOSED) plus one existing task; then 0046 applied alone. Result: old four got `todo`, `in_progress`, `in_review`, `done`; the nine template names got all nine roles; every near-miss stayed null; the existing task became `type = 'task'`, `external_ref = null`.
- The landing and done `ORDER BY` expressions, run for real on the seeded template list, picked Todo (not Plans) and Done (also when a cancelled status sorted first).

## Files changed

Modified: `db/schema/task.ts`, `db/schema/list.ts`, `db/migrations/meta/_journal.json`, `lib/services/status-service.ts`, `lib/services/status-service.test.ts`, `lib/services/project-create-service.test.ts`, `lib/services/cursor.ts`, `lib/services/cursor.test.ts`, `lib/activity-log.ts`, `lib/activity-descriptions.ts`, `lib/activity-descriptions.test.ts`.

Created: `db/migrations/0046_pm_card_model.sql`, `db/migrations/meta/0046_snapshot.json`, `db/migrations/pm-card-model-migration.test.ts`, `lib/task-types.ts` (+test), `lib/status-templates.ts` (+test), `lib/task-links.ts` (+test), `lib/external-ref.ts` (+test), `lib/status-landing.ts` (+test).

`db/schema/index.ts` needed no change (`export *` from `task.ts` already exports the new tables).

## Exact interfaces for Tasks 2 to 5

### `@/lib/task-types` (pure)
```ts
export const TASK_TYPES = ["task","feature","bug","chore","spike","epic"] as const;
export type TaskType = (typeof TASK_TYPES)[number];
export const DEFAULT_TASK_TYPE: TaskType;                 // "task"
export const TASK_TYPE_LABELS: Record<TaskType, string>;  // "Task","Feature","Bug","Chore","Spike","Epic"
export function isTaskType(value: unknown): value is TaskType;
export const EPIC_SUBTASK_ERROR: string;   // "A subtask can't be an epic."
export const INVALID_TYPE_ERROR: string;   // "Unknown task type."
```

### `@/lib/status-templates` (pure)
```ts
export const STATUS_TYPES = ["OPEN","ACTIVE","CLOSED"] as const;
export const DASHBOARD_CATEGORIES = ["OPEN","WORKING","REVIEW","COMPLETED"] as const;
export type StatusType; export type DashboardCategory;
export const DASHBOARD_CATEGORY_BY_TYPE: Record<StatusType, DashboardCategory>;

export const STATUS_ROLES: readonly [ "backlog","todo","on_hold","in_progress","in_review","waiting_on_owner","blocked","done","cancelled" ];
export type StatusRole;
export const ROLE_STATUS_TYPE: Record<StatusRole, StatusType>;
export const STATUS_ROLE_LABELS: Record<StatusRole, string>;
export const ROLE_TYPE_ERRORS: Record<StatusType, string>;   // keyed by the type the role NEEDS
export function roleFitsType(role: StatusRole, type: StatusType): boolean;

export type StatusSeed = { name: string; color: string; type: StatusType; dashboardCategory: DashboardCategory; orderIndex: number; role: StatusRole | null };
export const STATUS_TEMPLATE_IDS = ["default","full_workflow"] as const;
export type StatusTemplateId;
export const DEFAULT_STATUSES: readonly StatusSeed[];          // roles todo, in_progress, in_review, done
export const FULL_WORKFLOW_STATUSES: readonly StatusSeed[];    // nine, orderIndex 1000..9000
export const STATUS_TEMPLATES: Record<StatusTemplateId, { label: string; seeds: readonly StatusSeed[] }>;
export const TEMPLATE_AND_COPY_ERROR: string;

export type StatusPickRow = { id: string; type: StatusType; role?: StatusRole | null; orderIndex: number };
export function pickLandingStatus<T extends StatusPickRow>(statuses: readonly T[]): T | null;
// todo role first, else first OPEN, else first status; ties by orderIndex then id. Returns the ROW, not the id.
export function pickDoneStatus<T extends StatusPickRow>(statuses: readonly T[]): T | null;
// among CLOSED only: done role first, else first CLOSED; null when none is CLOSED.
```

### `@/lib/services/status-service` (server)
Re-exports `STATUS_TYPES`, `DASHBOARD_CATEGORIES`, `DASHBOARD_CATEGORY_BY_TYPE`, `DEFAULT_STATUSES` and the types `StatusType`, `DashboardCategory`, `StatusSeed`. `StatusView = StatusSeed & { id: string }` (so it now carries `role`). `statusColumns` selects `role`. `createStatus` still has no `role` input; Task 2 adds it.

### `@/lib/status-landing` (server)
```ts
export function landingStatusId(database: Pick<typeof db, "select">, listId: string): Promise<string | null>;
export function doneStatusId(database: Pick<typeof db, "select">, listId: string): Promise<string | null>;
```
One select each, `limit 1`. Landing: `case when role = 'todo' then 0 when type = 'OPEN' then 1 else 2 end, order_index, id`. Done: `where list_id = ? and type = 'CLOSED'`, `case when role = 'done' then 0 else 1 end, order_index, id`.

### `@/lib/external-ref` (pure)
```ts
export const EXTERNAL_REF_MAX_LENGTH = 200;
export const EXTERNAL_REF_INVALID_ERROR: string;
export const EXTERNAL_REF_TAKEN_ERROR: string;
export const EXTERNAL_REF_NEEDS_LIST_ERROR: string;
export function normalizeExternalRef(raw: string): string | null;
// trimmed; null when empty, over 200 code points, or any char < U+0020 or U+007F. Case is kept.
```

### `@/lib/task-links` (pure)
```ts
export const LINK_TYPES = ["blocks","blocked_by","relates_to","duplicate_of"] as const; export type LinkType;
export const TASK_LINK_KINDS = ["relates_to","duplicate_of"] as const; export type TaskLinkKind;
export const EXTERNAL_LINK_KINDS = ["pull_request","branch","commit","url"] as const; export type ExternalLinkKind;
export const PR_STATES = ["open","draft","merged","closed"] as const; export type PrState;
export const MAX_TASK_LINKS_PER_TASK = 100;
export const MAX_EXTERNAL_LINKS_PER_TASK = 50;
export const EXTERNAL_URL_MAX_LENGTH = 2000;
export function normalizeRelatedPair(a: string, b: string): { taskId: string; targetTaskId: string };
export type ParsedExternalUrl = { url: string; kind: ExternalLinkKind; provider: "github" | "gitlab" | null; label: string; externalId: string | null };
export function parseExternalUrl(raw: string): ParsedExternalUrl | null;
export function externalLinkLabel(url: string, kind: ExternalLinkKind): string;
// error strings: LINK_SELF_ERROR, LINK_TARGET_NOT_FOUND, LINK_CROSS_WORKSPACE_ERROR, LINK_CYCLE_ERROR,
// DUPLICATE_ALREADY_ERROR, DUPLICATE_CHAIN_ERROR, LINK_LIMIT_ERROR, EXTERNAL_URL_ERROR,
// PR_STATE_KIND_ERROR, EXTERNAL_LINK_LIMIT_ERROR, EXTERNAL_LINK_NOT_FOUND
```
`parseExternalUrl` details Task 4 needs: `provider` and `externalId` are null for any URL that is not a recognized GitHub (`github.com`, `www.github.com`) or GitLab (`gitlab.com`, `www.gitlab.com`) pull request, commit or branch URL (self-hosted GitLab reads as a plain `url`). `externalId` forms: `owner/repo#12`, `owner/repo@<full sha>`, `owner/repo:branch`, `group/proj!7`. The label for a commit uses the first 7 characters of the sha. Write `parsed.url`, `parsed.provider`, `parsed.externalId` into `task_external_link`; compute the label on read with `externalLinkLabel(url, kind)`.

### `@/lib/services/cursor`
`CursorKind` gains `"tags" | "tasks_updated" | "tasks_created" | "tasks_position"`. Shapes in `cursorShapes`:
```ts
tags: { n: string(max 500), i: id }
tasks_updated: { u: instantString, id }
tasks_created: { c: instantString, id }
tasks_position: { s: sortInt, o: sortInt, id }
```
`readCursor("tasks_position", raw)` etc. A cursor of one kind returns null under another.

### `@/lib/activity-log`
`ActivityEventType` gains `type_changed`, `external_ref_changed`, `external_ref_cleared_on_restore`, `link_added`, `link_removed`, `external_link_added`, `external_link_updated`, `external_link_removed`.
Meta keys `describeEvent` reads: `type_changed {from,to}` (raw type values); `external_ref_changed {from,to}` (string or null); `external_ref_cleared_on_restore {ref}`; `link_added` / `link_removed {kind, targetTaskId, target_title, target_number}`; `external_link_added|updated|removed {kind, url, label}`. Every text tolerates missing meta (never prints "undefined").

### Schema (`@/db/schema`)
- `task.type: TaskType` (not null, default `"task"`), `task.externalRef: string | null`.
- `listStatus.role: StatusRole | null`.
- `taskLink`: `id, workspaceId, taskId, targetTaskId, kind: TaskLinkKind, createdBy, createdByAgentId, createdAt, updatedAt`.
- `taskExternalLink`: `id, workspaceId, taskId, kind: ExternalLinkKind, url, title, state: PrState | null, provider: "github" | "gitlab" | null, externalId, createdBy, createdByAgentId, createdAt, updatedAt`.
- Constraint names: `task_type_check`, `task_list_external_ref_unique`, `list_status_role_check`, `list_status_role_type_check`, `task_link_unique`, `task_link_one_duplicate_of`, `task_link_target_idx`, `task_link_kind_check`, `task_link_not_self`, `task_link_relates_to_ordered`, `task_external_link_task_url_unique`, `task_external_link_kind_check`, `task_external_link_state_check`, `task_external_link_external_id_idx`.
- A conflict on the ref index surfaces as Postgres code 23505 with constraint `task_list_external_ref_unique` (Task 3's `isExternalRefConflict` must walk `.cause`).

## Deviations and decisions

1. **F9 order cannot be literal.** The amendment says every `CREATE INDEX ... "task"` precedes `ALTER TABLE "task"`. The only task index left after F23 is `task_list_external_ref_unique`, and it is on the column `external_ref` that this migration adds, so the two `ALTER TABLE "task" ADD COLUMN` statements must come first. The file order is: `SET LOCAL lock_timeout`, add `type`, add `external_ref`, build the index, then the `task_type_check` CHECK (the full-table validation), then `list_status`, then the new tables, FKs, their indexes, and the ten updates last. The migration test asserts exactly this: only the two ADD COLUMN statements precede the index, no task `ADD CONSTRAINT` precedes it, and every `UPDATE` is after every DDL statement.
2. **`lock_timeout` in 0046.** 0045 opens with `SET LOCAL lock_timeout = '5s'`, which carries into 0046 only when both run in one pass. A 0.11.0 database runs 0046 alone, so 0046 sets it too. Effect: when a 0.11.0 app holds a conflicting lock, 0046 fails fast after 5 s; retry. All locks are held for the whole file (one transaction). This belongs in the changelog upgrade note.
3. **`role` reaches `StatusView`.** `StatusView = StatusSeed & { id }`, so it now carries `role`. To keep typecheck green without starting Task 2, `statusColumns` selects `role`, `createStatus` builds `role: null`, and `statusSeedsFromProject` selects and copies `role` (an extra column in the existing select; no new query). No role validation, input or `roleCleared` logic yet; those are Task 2 (F13).
4. **Regexes use plain capture groups.** `tsconfig.json` targets ES2017, so named groups fail typecheck (TS1503). Biome's `useNamedCaptureGroup` flags the new patterns in `lib/task-links.ts`; `lib/services/cursor.ts` already has the same finding. The lint is advisory.
5. **Backfill statements** carry `WHERE "role" IS NULL AND "name" = '<exact>' AND "type" = '<exact>'`, so a re-run never overwrites a role and the CHECK is always satisfied. The last statement has no trailing `--> statement-breakpoint` (as drizzle writes it).
6. **`parseExternalUrl` canonicalizes** recognized URLs only (PR tabs `/files`, `/commits`, `/checks`; GitLab `/diffs`, `/commits`, `/pipelines`, `/changes`; trailing slash; query; fragment; `www.`; host case). A GitHub URL that is not a PR, commit or tree path (an issue, the repo root) is a plain `url` with provider null. Other URLs keep `new URL(raw).toString()` including query and fragment.

## Self-review

- Every spec item in the brief and the eight amendments has a test or a recorded check above.
- `ROLE_TYPE_ERRORS` is keyed by the type the role needs (OPEN, ACTIVE, CLOSED), so Task 2 selects the message with `ROLE_TYPE_ERRORS[ROLE_STATUS_TYPE[role]]`.
- No new select was added to any existing function, so the queue-fed mock tests are unaffected (the one extra column in `statusSeedsFromProject` is on an existing select).
- `status-landing.ts` imports `db` as a type only, so the module has no runtime database import.

## Concerns for the lead

- Deviation 1 above (the test for the F9 order is weaker than the literal amendment, by necessity).
- `onboarding.ts` still seeds its own four statuses without roles (Task 2, F7); until then new workspaces' first project has null roles.
- `lib/mcp/server.ts` `statusView`, `list_statuses`, and `reorder_statuses` do not output `role` yet (Task 6). The role does flow through `statusColumns` into `StatusView` objects, but the MCP mappers pick fields by hand.
- Biome `useNamedCaptureGroup` findings in `lib/task-links.ts` (see Deviation 4).

## Worth remembering (project map)

No project map file exists in the worktree (`.claude/memory/reference-project-map.md`: `File does not exist`), so there is no line to edit. Suggested map line: "Pure client-safe card-model modules: `lib/task-types.ts`, `lib/status-templates.ts` (roles, templates, `pickLandingStatus`/`pickDoneStatus`), `lib/task-links.ts`, `lib/external-ref.ts`; server twin `lib/status-landing.ts`; tables `task_link`, `task_external_link` in `db/schema/task.ts`; migration 0046."
