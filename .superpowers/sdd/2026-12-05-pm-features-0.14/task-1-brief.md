### Task 1: Schema, migration 0047, create hooks, shared helpers

**Files:**
- Modify: `db/schema/task.ts` (`epicId`, check, index; table `taskTemplate`), `db/schema/workspace.ts` (`cardKeyPrefix`, check), `db/schema/integration-settings.ts` (`githubWebhooksEnabled`).
- Create: `db/schema/git.ts` (`gitRepositoryLink`, `gitWebhookDelivery`). Modify `db/schema/index.ts` (export).
- Generate: `db/migrations/0047_pm_integrations.sql` + snapshot + journal. Create `db/migrations/pm-integrations-migration.test.ts`.
- Modify: `lib/services/task-service.ts` (create wiring only), `lib/services/actor-access.ts` (+ test), `lib/status-landing.ts` (+ test), `lib/activity-log.ts`, `lib/activity-descriptions.ts` (+ test).
- Create stubs: `lib/services/epic-service.ts`, `lib/services/custom-field-service.ts`, `lib/services/card-template-service.ts`.
- Test: `lib/services/task-service-hooks.test.ts`.

**Interfaces (Produces):**
- Schema (exact names):
  - `task`:
    - `epicId: text("epic_id").references((): AnyPgColumn => task.id, { onDelete: "set null" })`
    - `index("task_epic_id_idx").on(t.epicId).where(sql\`${t.epicId} is not null\`)`
    - `check("task_epic_not_self", sql\`${t.epicId} is null or ${t.epicId} <> ${t.id}\`)`
  - `workspace`:
    - `cardKeyPrefix: text("card_key_prefix")`
    - `check("workspace_card_key_prefix_check", sql\`${t.cardKeyPrefix} is null or ${t.cardKeyPrefix} ~ '^[A-Z]{2,10}$'\`)`
  - `integrationSettings`: `githubWebhooksEnabled: boolean("github_webhooks_enabled")` (nullable, no default).
  - `gitRepositoryLink` / `git_repository_link`:
    - Columns:
      - `id` text PK
      - `workspaceId` FK cascade
      - `provider` text not null default `'github'`
      - `repoFullName` `repo_full_name` text not null
      - `webhookSecretEncrypted` text not null
      - `previousSecretEncrypted` text
      - `previousSecretExpiresAt` timestamptz
      - `autoStatus` boolean not null default true
      - `createdBy` text not null
      - `lastDeliveryAt` timestamptz
      - `createdAt`, `updatedAt`
    - Constraints:
      - `unique("git_repository_link_workspace_repo_unique").on(workspaceId, provider, repoFullName)`
      - `check("git_repository_link_provider_check", provider in ('github'))`
      - `check("git_repository_link_repo_lower_check", repo_full_name = lower(repo_full_name))`
  - `gitWebhookDelivery` / `git_webhook_delivery`:
    - Columns: `repoLinkId` FK `git_repository_link.id` cascade, `deliveryId` text not null, `receivedAt` timestamptz not null default now.
    - Constraints: `primaryKey({ name: "git_webhook_delivery_pk", columns: [repoLinkId, deliveryId] })`, `index("git_webhook_delivery_received_idx").on(receivedAt)`.
  - `taskTemplate` / `task_template`:
    - Columns:
      - `id` text PK
      - `workspaceId` FK cascade
      - `spaceId` FK `space.id` cascade, nullable
      - `type` text `$type<TaskType>()` not null
      - `name` text not null
      - `body` json nullable
      - `requiredSections` `text().array().notNull().default(sql\`'{}'::text[]\`)`
      - `requiredFields` (same)
      - `enforce` boolean not null default false
      - `createdBy` text not null
      - `createdAt`, `updatedAt`
    - Constraints:
      - `check("task_template_type_check", type in the six 0.12.0 values)`
      - `uniqueIndex("task_template_workspace_type_unique").on(workspaceId, type).where(space_id is null)`
      - `uniqueIndex("task_template_space_type_unique").on(spaceId, type).where(space_id is not null)`
- Hand order of `0047` (edit the generated file):
  1. `SET LOCAL lock_timeout = '5s';`
  2. `ALTER TABLE "task" ADD COLUMN "epic_id" text;`
  3. `CREATE INDEX "task_epic_id_idx" ...;`
  4. The task FK and CHECK.
  5. The `workspace` column and check.
  6. The `integration_settings` column.
  7. The three `CREATE TABLE` statements, then their FKs and indexes.
  - Each statement is followed by `--> statement-breakpoint`.
- `lib/status-landing.ts`:
  ```ts
  export function statusIdByRole(database: StatusDb, listId: string, role: StatusRole): Promise<string | null>;
  // one select: where list_id = ? and role = ? order by order_index, id COLLATE "C" limit 1
  ```
- `lib/services/actor-access.ts`:
  ```ts
  export function actorWorkspaceRole(actor: Actor, workspaceId: string): Promise<"OWNER" | "ADMIN" | "MEMBER" | "GUEST" | null>;
  // null for agents (actor.agent or actor.session), for a token restricted to another workspace, and for non-ACTIVE members; else getWorkspaceMembership(...).role
  ```
- Stubs that later tasks replace (names, signatures and constants are final):
  ```ts
  // lib/services/epic-service.ts (Task 5 implements)
  export const EPIC_NOT_FOUND_ERROR = "Epic not found";
  export const EPIC_NOT_EPIC_ERROR = "That task is not an epic. Set its type to epic first.";
  export const EPIC_SUBTASK_MEMBER_ERROR = "A subtask can't belong to an epic. Put its parent task in the epic.";
  export const EPIC_IN_EPIC_ERROR = "An epic can't belong to an epic.";
  export const EPIC_ARCHIVED_ERROR = "That epic is archived. Unarchive it first.";
  export const EPIC_HAS_TASKS_ERROR = "Remove its tasks from the epic first, or keep the type epic.";
  export function checkEpicForCreate(actor: Actor, input: { workspaceId: string; epicId: string | null; isSubtask: boolean; type: TaskType }): Promise<{ ok: true } | { error: string }>;
  // stub: { ok: true } when epicId is null, else { error: EPIC_NOT_FOUND_ERROR }

  // lib/services/custom-field-service.ts (Task 4 implements)
  export type CustomFieldInput = { field: string; value: unknown }; // field: id or slug
  export type ValidatedFieldValue = { fieldId: string; value: unknown };
  export function prepareCustomFieldValues(actor: Actor, where: { workspaceId: string; spaceId: string; listId: string | null }, input: CustomFieldInput[]): Promise<{ ok: true; values: ValidatedFieldValue[] } | { error: string; code?: string }>;
  // stub: [] → { ok: true, values: [] }; non-empty → { error: "Field not found" }; no query
  export function insertCustomFieldValues(tx: Pick<typeof db, "insert">, taskId: string, values: ValidatedFieldValue[]): Promise<void>;
  // final in Task 1: no-op for []; else insert custom_field_value rows (id createId, taskId, fieldId, value)

  // lib/services/card-template-service.ts (Task 6 implements)
  export const TEMPLATE_REQUIREMENTS_CODE = "TEMPLATE_REQUIREMENTS";
  export const TEMPLATE_REQUIREMENTS_ERROR = "This card type's template needs more: see missing.";
  export type TemplateMissing =
    | { kind: "section"; name: string }
    | { kind: "field"; name: "priority" | "dueDate" | "assignee" | "tags" }
    | { kind: "customField"; id: string; name: string };
  export type TemplateCheckInput = { workspaceId: string; spaceId: string; type: TaskType; description: unknown; priority: TaskPriority; dueDateEnd: string | null; assigneeIds: string[]; tagIds: string[]; fieldValues: ValidatedFieldValue[] };
  export function applyCardTemplate(input: TemplateCheckInput): Promise<{ ok: true; description: unknown } | { error: string; code: "TEMPLATE_REQUIREMENTS"; missing: TemplateMissing[] }>;
  // stub: { ok: true, description: input.description }; no query
  ```
- `task-service.ts`:
  - `CreateTaskInput` gains `epicId?: string | null; customFields?: CustomFieldInput[]`.
  - `CreateSubtaskInput` gains `customFields?: CustomFieldInput[]`.
  - `CreateResult` error arm gains `missing?: TemplateMissing[]`.
  - In both create functions, after the tag check and the outside-transaction ref lookup, in this order:
    1. `checkEpicForCreate` (`createTask` only; `isSubtask: false`).
    2. `prepareCustomFieldValues` with `{ workspaceId, spaceId, listId }`.
    3. `applyCardTemplate` (`description` replaced by its result).
  - Any error arm is returned as is.
  - In the transaction, after the tag insert: `await insertCustomFieldValues(tx, taskId, values)`.
  - The task insert gains `...(data.epicId ? { epicId: data.epicId } : {})`.
- `lib/activity-log.ts` `ActivityEventType` gains `epic_changed` and `marked_duplicate`. `describeEvent`:
  - "added this to epic #12 Checkout"
  - "moved this from epic #3 Signup to #12 Checkout"
  - "removed this from epic #12 Checkout"
  - "marked this as a duplicate of #12 Fix login and cancelled it"

- [ ] **Step 1: Write the failing tests.**
  - `pm-integrations-migration.test.ts` (journal entry `tag.endsWith("_pm_integrations")`):
    - `"starts with SET LOCAL lock_timeout"`
    - `"adds task.epic_id with an ON DELETE SET NULL self reference, its partial index and the not-self check"`
    - `"adds workspace.card_key_prefix with its pattern check"`
    - `"adds integration_settings.github_webhooks_enabled as a nullable boolean with no default"`
    - `"creates git_repository_link with a cascading workspace FK, the provider and lowercase checks and the unique (workspace_id, provider, repo_full_name)"`
    - `"creates git_webhook_delivery with the primary key (repo_link_id, delivery_id) and a received_at index"`
    - `"creates task_template with the type check and both partial unique indexes"`
    - `"is additive"`: no `DROP`, `UPDATE` or `DELETE`.
  - `status-landing.test.ts`: `"statusIdByRole renders where role = ? order by order_index, id collate C"` (SQL render, F26).
  - `actor-access.test.ts`:
    - `"actorWorkspaceRole returns the role for a web actor"`
    - `"is null for an agent and for a session"`
    - `"is null outside the token's workspace"`
  - `task-service-hooks.test.ts` (the three stub modules mocked):
    - `"createTask calls epic, custom field and template hooks in that order after the ref lookup"`
    - `"a hook error is returned and nothing is inserted"`
    - `"the template description replaces the given one"`
    - `"custom field values are inserted inside the transaction after requireTaskCapacity"`
    - `"no epicId leaves the insert payload unchanged"`
    - `"a repeated ref returns before any hook runs"`
  - `activity-descriptions.test.ts`: one assertion per new text.
- [ ] **Step 2: Run to see them fail.** Run in Docker: `pnpm vitest run db/migrations/pm-integrations-migration.test.ts lib/status-landing.test.ts lib/services/actor-access.test.ts lib/services/task-service-hooks.test.ts lib/activity-descriptions.test.ts`. Expected: FAIL.
- [ ] **Step 3: Schema, then generate.** Run in Docker: `pnpm db:generate --name pm_integrations`. Expected: `0047_pm_integrations.sql`. Hand-order it as above and read it against Ruling 21.
- [ ] **Step 4: Implement** the helpers, stubs, wiring and events.
- [ ] **Step 5: Run.** Run in Docker: `pnpm vitest run db/migrations lib && pnpm typecheck && pnpm test`. Expected: PASS. Every existing create test is unchanged (stubs make no query).
- [ ] **Step 6: Commit** `feat(pm): schema and migration 0047 for epics, card templates and GitHub bindings`.

**Acceptance:** the migration applies to a 0.13.0 database, and behavior is unchanged.

---

