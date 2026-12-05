### Task 1: Schema, migration 0046, pure constants, landing/done helpers, cursor kinds, activity events

**Files:**
- Modify: `db/schema/task.ts` (columns, checks, indexes, tables `taskLink`, `taskExternalLink`), `db/schema/list.ts` (`role`, checks), `db/schema/index.ts` (exports if not automatic)
- Generate: `db/migrations/0046_pm_card_model.sql` + `meta/0046_snapshot.json` + journal entry; append the backfill by hand
- Create: `db/migrations/pm-card-model-migration.test.ts`
- Create: `lib/task-types.ts`, `lib/status-templates.ts`, `lib/task-links.ts`, `lib/external-ref.ts` (pure) with a `*.test.ts` each
- Create: `lib/status-landing.ts`, `lib/status-landing.test.ts`
- Modify: `lib/services/status-service.ts` (re-export the moved types and seeds; `statusRowsFor` writes `role`), `lib/services/status-service.test.ts` and `lib/services/project-create-service.test.ts` (row fixtures gain `role`)
- Modify: `lib/services/cursor.ts` (kinds `tags`, `tasks_updated`, `tasks_created`, `tasks_position`)
- Modify: `lib/activity-log.ts` (event union), `lib/activity-descriptions.ts`, `lib/activity-descriptions.test.ts`

**Interfaces (Produces):**
- `task` gains:
  - `type: text("type").$type<TaskType>().notNull().default("task")`
  - `externalRef: text("external_ref")`
  - `check("task_type_check", sql\`${t.type} in ('task','feature','bug','chore','spike','epic')\`)`
  - `uniqueIndex("task_list_external_ref_unique").on(t.listId, t.externalRef).where(sql\`${t.externalRef} is not null and ${t.deletedAt} is null\`)`
  - `index("task_workspace_type_idx").on(t.workspaceId, t.type)`
  - `index("task_workspace_updated_idx").on(t.workspaceId, t.updatedAt, t.id)`
- `listStatus` gains:
  - `role: text("role").$type<StatusRole>()` (nullable)
  - `check("list_status_role_check", role is null or role in (the 9 values))`
  - `check("list_status_role_type_check", role is null or (role in ('backlog','todo','on_hold') and type = 'OPEN') or (role in ('in_progress','in_review','waiting_on_owner','blocked') and type = 'ACTIVE') or (role in ('done','cancelled') and type = 'CLOSED'))`
- `taskLink` / `task_link`:
  - Columns:
    - `id` text PK
    - `workspaceId` FK `workspace.id` cascade
    - `taskId` FK `task.id` cascade
    - `targetTaskId` `target_task_id` FK `task.id` cascade
    - `kind` text not null (`"relates_to" | "duplicate_of"`)
    - `createdBy` `created_by` text not null
    - `createdByAgentId` `created_by_agent_id` text nullable, no FK
    - `createdAt`, `updatedAt`
  - Constraints and indexes:
    - `unique("task_link_unique").on(taskId, targetTaskId, kind)`
    - `uniqueIndex("task_link_one_duplicate_of").on(taskId).where(kind = 'duplicate_of')`
    - `index("task_link_target_idx").on(targetTaskId)`
    - `check("task_link_kind_check", kind in ('relates_to','duplicate_of'))`
    - `check("task_link_not_self", task_id <> target_task_id)`
- `taskExternalLink` / `task_external_link`:
  - Columns:
    - `id` text PK
    - `workspaceId` FK cascade
    - `taskId` FK `task.id` cascade
    - `kind` text not null
    - `url` text not null
    - `title` text nullable
    - `state` text nullable
    - `provider` text nullable (`"github" | "gitlab"`)
    - `createdBy` text not null
    - `createdByAgentId` text nullable
    - `createdAt`, `updatedAt`
  - Constraints:
    - `unique("task_external_link_task_url_unique").on(taskId, url)`
    - `check("task_external_link_kind_check", kind in ('pull_request','branch','commit','url'))`
    - `check("task_external_link_state_check", state is null or (kind = 'pull_request' and state in ('open','draft','merged','closed')))`
- Hand-appended backfill, after the generated statements:
  ```sql
  UPDATE "list_status" SET "role" = 'todo' WHERE "role" IS NULL AND "name" = 'Todo' AND "type" = 'OPEN';
  UPDATE "list_status" SET "role" = 'in_progress' WHERE "role" IS NULL AND "name" = 'In Progress' AND "type" = 'ACTIVE';
  UPDATE "list_status" SET "role" = 'in_review' WHERE "role" IS NULL AND "name" = 'Review' AND "type" = 'ACTIVE';
  UPDATE "list_status" SET "role" = 'done' WHERE "role" IS NULL AND "name" = 'Done' AND "type" = 'CLOSED';
  ```
- `lib/task-types.ts`:
  ```ts
  export const TASK_TYPES = ["task", "feature", "bug", "chore", "spike", "epic"] as const;
  export type TaskType = (typeof TASK_TYPES)[number];
  export const DEFAULT_TASK_TYPE: TaskType = "task";
  export const TASK_TYPE_LABELS: Record<TaskType, string>; // "Task", "Feature", "Bug", "Chore", "Spike", "Epic"
  export function isTaskType(value: unknown): value is TaskType;
  export const EPIC_SUBTASK_ERROR = "A subtask can't be an epic.";
  export const INVALID_TYPE_ERROR = "Unknown task type.";
  ```
- `lib/status-templates.ts` (`StatusType`, `DashboardCategory`, `StatusSeed` move here; `status-service.ts` re-exports them):
  ```ts
  export const STATUS_ROLES = ["backlog", "todo", "on_hold", "in_progress", "in_review", "waiting_on_owner", "blocked", "done", "cancelled"] as const;
  export type StatusRole = (typeof STATUS_ROLES)[number];
  export const ROLE_STATUS_TYPE: Record<StatusRole, StatusType>;
  export const STATUS_ROLE_LABELS: Record<StatusRole, string>;            // Global Constraints copy
  export const ROLE_TYPE_ERRORS: Record<StatusType, string>;              // the three role errors
  export function roleFitsType(role: StatusRole, type: StatusType): boolean;
  export type StatusSeed = { name: string; color: string; type: StatusType; dashboardCategory: DashboardCategory; orderIndex: number; role: StatusRole | null };
  export const STATUS_TEMPLATE_IDS = ["default", "full_workflow"] as const;
  export type StatusTemplateId = (typeof STATUS_TEMPLATE_IDS)[number];
  export const DEFAULT_STATUSES: readonly StatusSeed[];       // today's four, roles todo/in_progress/in_review/done
  export const FULL_WORKFLOW_STATUSES: readonly StatusSeed[]; // the owner's nine, orderIndex 1000..9000, roles per Ruling 9
  export const STATUS_TEMPLATES: Record<StatusTemplateId, { label: string; seeds: readonly StatusSeed[] }>;
  export const TEMPLATE_AND_COPY_ERROR = "Pass copyStatusesFrom or statusTemplate, not both.";
  ```
- `lib/external-ref.ts`:
  ```ts
  export const EXTERNAL_REF_MAX_LENGTH = 200;
  export const EXTERNAL_REF_INVALID_ERROR: string; // Global Constraints copy
  export const EXTERNAL_REF_TAKEN_ERROR: string;
  export const EXTERNAL_REF_NEEDS_LIST_ERROR: string;
  export function normalizeExternalRef(raw: string): string | null; // trimmed, or null when empty, over 200 or holding a char < U+0020 or U+007F
  ```
- `lib/task-links.ts`:
  ```ts
  export const LINK_TYPES = ["blocks", "blocked_by", "relates_to", "duplicate_of"] as const; export type LinkType;
  export const TASK_LINK_KINDS = ["relates_to", "duplicate_of"] as const; export type TaskLinkKind;
  export const EXTERNAL_LINK_KINDS = ["pull_request", "branch", "commit", "url"] as const; export type ExternalLinkKind;
  export const PR_STATES = ["open", "draft", "merged", "closed"] as const; export type PrState;
  export const MAX_TASK_LINKS_PER_TASK = 100;
  export const MAX_EXTERNAL_LINKS_PER_TASK = 50;
  export const EXTERNAL_URL_MAX_LENGTH = 2000;
  export type ParsedExternalUrl = { url: string; kind: ExternalLinkKind; provider: "github" | "gitlab" | null; label: string };
  export function parseExternalUrl(raw: string): ParsedExternalUrl | null; // Ruling 12; url = new URL(raw.trim()).toString()
  export function externalLinkLabel(url: string, kind: ExternalLinkKind): string;
  // plus every link error string from Global Constraints as named constants:
  // LINK_SELF_ERROR, LINK_TARGET_NOT_FOUND, LINK_CROSS_WORKSPACE_ERROR, LINK_CYCLE_ERROR,
  // DUPLICATE_ALREADY_ERROR, DUPLICATE_CHAIN_ERROR, LINK_LIMIT_ERROR, EXTERNAL_URL_ERROR,
  // PR_STATE_KIND_ERROR, EXTERNAL_LINK_LIMIT_ERROR, EXTERNAL_LINK_NOT_FOUND
  ```
- `lib/status-landing.ts` (server):
  ```ts
  type StatusDb = Pick<typeof db, "select">;
  export function landingStatusId(database: StatusDb, listId: string): Promise<string | null>;
  // one select: order by case when role = 'todo' then 0 when type = 'OPEN' then 1 else 2 end, order_index, id; limit 1
  export function doneStatusId(database: StatusDb, listId: string): Promise<string | null>;
  // one select where type = 'CLOSED': order by case when role = 'done' then 0 else 1 end, order_index, id; limit 1
  ```
- `cursor.ts` shapes:
  - `tags: { n: string(max 500), i }`
  - `tasks_updated: { u: instantString, id }`
  - `tasks_created: { c: instantString, id }`
  - `tasks_position: { s: sortInt, o: sortInt, id }`
- `ActivityEventType` gains:
  - `type_changed`
  - `external_ref_changed`
  - `external_ref_cleared_on_restore`
  - `link_added`, `link_removed`
  - `external_link_added`, `external_link_updated`, `external_link_removed`
- `describeEvent` texts:
  - "changed the type from Bug to Feature"
  - "set the ref to plan.md#T3", "changed the ref from A to B", "cleared the ref"
  - "cleared the ref plan.md#T3 when restoring (another task uses it)"
  - "linked #12 Fix login (relates to)", "marked this as a duplicate of #12 Fix login"
  - "removed the link to #12 Fix login"
  - "added a pull request owner/repo#7", "updated the link owner/repo#7", "removed the link owner/repo#7"

- [ ] **Step 1: Write the failing tests.**
  - Migration test (journal entry `tag.endsWith("_pm_card_model")`):
    - `"adds task.type with default task and its check"`.
    - `"adds task.external_ref and the partial unique index on list and ref"`: the SQL holds `WHERE "task"."external_ref" is not null and "task"."deleted_at" is null`.
    - `"adds list_status.role with both checks"`.
    - `"creates task_link and task_external_link with cascading FKs and no FK on created_by_agent_id"`.
    - `"backfills exactly four role updates"`: four `UPDATE "list_status"` statements, each with its name and type, and no other `UPDATE` / `DELETE`.
    - `"is otherwise additive"`: no `DROP`.
  - `task-types.test.ts`: `isTaskType("bug")` true, `isTaskType("Bug")` false, labels for all six.
  - `status-templates.test.ts`:
    - `"full_workflow is the owner's nine statuses in order"`: deep-equals the table (names, types, colors, categories, `orderIndex` 1000 to 9000, roles).
    - `"every seed's role fits its type"`.
    - `"default keeps today's four names and colors and adds roles"`.
  - `external-ref.test.ts`:
    - `"trims"`.
    - `"rejects empty, 201 characters, a newline, a tab and U+007F"`.
    - `"accepts 200 characters and unicode letters"`.
  - `task-links.test.ts` `parseExternalUrl`:
    - GitHub PR `https://github.com/o/r/pull/12` → `pull_request`, label `o/r#12`.
    - Commit → `commit`, label `o/r@abc1234`.
    - `tree/feat/x` → `branch`, label `o/r:feat/x`.
    - GitLab MR → `pull_request`, label `group/proj!7`.
    - `https://example.com/a` → `url`.
    - Refuses `javascript:alert(1)`, `ftp://x`, `https://u:p@github.com/o/r`, 2001 characters.
  - `status-landing.test.ts` (db select spy):
    - `"landing orders todo role first, then OPEN, in one select"`.
    - `"done orders done role first among CLOSED, in one select"`.
    - `"returns null for a list with no statuses"`.
  - `activity-descriptions.test.ts`: one assertion per new event text above.
- [ ] **Step 2: Run to see them fail.** Run in Docker: `pnpm vitest run db/migrations/pm-card-model-migration.test.ts lib/task-types.test.ts lib/status-templates.test.ts lib/external-ref.test.ts lib/task-links.test.ts lib/status-landing.test.ts lib/activity-descriptions.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement the schema, then generate.** Run in Docker: `pnpm db:generate --name pm_card_model`. Expected: `0046_pm_card_model.sql`, journal idx 46. Append the four `UPDATE` statements (each followed by `--> statement-breakpoint`). Read the SQL against Ruling 19.
- [ ] **Step 4: Implement** the pure modules, helpers, cursor kinds, event types and descriptions. Move `StatusSeed`, `DEFAULT_STATUSES` and the type aliases into `lib/status-templates.ts`. Re-export them from `status-service.ts` so no import changes elsewhere, and update seed fixtures in the two service tests to include `role`.
- [ ] **Step 5: Run.** Run in Docker: `pnpm vitest run db/migrations lib && pnpm typecheck && pnpm test`. Expected: PASS.
- [ ] **Step 6: Commit** `feat(tasks): schema and migration 0046 for card type, refs, links and status roles`.

**Acceptance:** the migration applies to a 0.11.0 database. Existing default statuses get roles. Nothing else behaves differently yet, except that new lists' statuses carry roles.

---

