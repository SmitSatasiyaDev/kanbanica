# Task 1 report: schema, migration 0047, create hooks, shared helpers

Branch `wt-14-task1`, based on `feat/pm-integrations` (84f709d). No push.

## Result

- Migration `db/migrations/0047_pm_integrations.sql` (+ `meta/0047_snapshot.json`, journal entry idx 47). A second `pnpm db:generate` reports "No schema changes".
- The migration was applied from an empty Postgres 16 container through `pnpm db:migrate:prod` (all 48 migrations, 0000 to 0047). Constraints were exercised by hand (prefix pattern, lowercase repo name, body-hash unique, one template per type). The container and network were removed.
- Full run in Docker: `pnpm typecheck` clean, `pnpm lint:tokens` clean, `pnpm test` 206 files passed (1 skipped), 3803 tests passed (1 skipped). Existing create tests are unchanged and pass.

## Migration 0047 statement order (Ruling 21, PF-31)

1. `SET LOCAL lock_timeout = '5s';`
2. `task`: `ADD COLUMN epic_id`, `CREATE INDEX task_epic_id_idx` (partial), FK `task_epic_id_task_id_fk` (`ON DELETE set null`), CHECK `task_epic_not_self`.
3. `workspace`: `card_key_prefix` + CHECK `workspace_card_key_prefix_check`.
4. `integration_settings`: `github_webhooks_enabled boolean` (nullable, no default).
5. `CREATE TABLE` `task_template`, `git_repository_link`, `git_webhook_delivery`, then their FKs and indexes.

Rulings applied: PF-04 (`body_sha256 text not null`, unique index `git_webhook_delivery_body_unique` on `(repo_link_id, body_sha256)`), PF-05 (`completed_at timestamptz` nullable), PF-30 (no `created_at`/`updated_at` on `git_webhook_delivery`), PF-31 (the additive test checks that no statement begins with DROP/UPDATE/DELETE/TRUNCATE).

Task 13: write "0047" in the CHANGELOG upgrade note and the `docs/task-model.md` Migrations section, and add "git_webhook_delivery is a delivery log keyed by received_at (no created_at/updated_at)" to the CLAUDE.md block (PF-30). The CLAUDE.md Account Deletion note should say `git_repository_link.created_by` and `task_template.created_by` are plain text, safe when orphaned.

## Schema exports (`@/db/schema`)

- `task.epicId` (self FK, set null), `workspace.cardKeyPrefix`, `integrationSettings.githubWebhooksEnabled`.
- `taskTemplate` (`db/schema/task.ts`): `id, workspaceId, spaceId|null, type, name, body (json|null), requiredSections text[], requiredFields text[], enforce, createdBy, createdAt, updatedAt`.
- `gitRepositoryLink`, `gitWebhookDelivery` (`db/schema/git.ts`, exported from `db/schema/index.ts`):
  - `gitRepositoryLink`: `id, workspaceId, provider ('github'), repoFullName (lowercase), webhookSecretEncrypted, previousSecretEncrypted, previousSecretExpiresAt, autoStatus, createdBy, lastDeliveryAt, createdAt, updatedAt`.
  - `gitWebhookDelivery`: `repoLinkId, deliveryId, bodySha256, receivedAt, completedAt`. Primary key `(repoLinkId, deliveryId)`.

## Exact exports other tasks use

`lib/status-landing.ts`
```ts
export function statusIdByRole(database: Pick<typeof db, "select">, listId: string, role: StatusRole): Promise<string | null>;
// one select: where list_id = ? and role = ? order by order_index, id collate "C" limit 1
```

`lib/services/actor-access.ts`
```ts
export function actorWorkspaceRole(actor: Actor, workspaceId: string): Promise<"OWNER" | "ADMIN" | "MEMBER" | "GUEST" | null>;
// null for actor.agent or actor.session, for a token restricted to another workspace,
// and for a user who is not an ACTIVE member (getWorkspaceMembership only returns ACTIVE rows)
```

`lib/card-templates.ts` (pure, new; Task 6 adds its pure helpers to this same file)
```ts
export const TEMPLATE_REQUIREMENTS_CODE = "TEMPLATE_REQUIREMENTS";
export const TEMPLATE_REQUIREMENTS_ERROR = "This card type's template needs more: see missing.";
export type TemplateMissing =
  | { kind: "section"; name: string }
  | { kind: "field"; name: "priority" | "dueDate" | "assignee" | "tags" }
  | { kind: "customField"; id: string; name: string };
```

`lib/services/card-template-service.ts` (Task 6 replaces the `applyCardTemplate` body)
```ts
export { TEMPLATE_REQUIREMENTS_CODE, TEMPLATE_REQUIREMENTS_ERROR };   // re-exported from lib/card-templates.ts
export type { TemplateMissing };                                        // re-exported
export type TemplateCheckInput = { workspaceId: string; spaceId: string; type: TaskType; description: unknown; priority: TaskPriority; dueDateEnd: string | null; assigneeIds: string[]; tagIds: string[]; fieldValues: ValidatedFieldValue[] };
export function applyCardTemplate(input: TemplateCheckInput): Promise<{ ok: true; description: unknown } | { error: string; code: "TEMPLATE_REQUIREMENTS"; missing: TemplateMissing[] }>;
// stub: { ok: true, description: input.description }; no query
```

`lib/services/epic-service.ts` (Task 5 replaces the `checkEpicForCreate` body)
```ts
export const EPIC_NOT_FOUND_ERROR / EPIC_NOT_EPIC_ERROR / EPIC_SUBTASK_MEMBER_ERROR / EPIC_IN_EPIC_ERROR / EPIC_ARCHIVED_ERROR / EPIC_HAS_TASKS_ERROR  // exact text from the brief
export function checkEpicForCreate(actor: Actor, input: { workspaceId: string; epicId: string | null; isSubtask: boolean; type: TaskType }): Promise<{ ok: true } | { error: string }>;
// stub: { ok: true } when epicId is null, else { error: EPIC_NOT_FOUND_ERROR }; no query
```

`lib/services/custom-field-service.ts` (Task 4 replaces the `prepareCustomFieldValues` body only)
```ts
export type CustomFieldInput = { field: string; value: unknown };
export type ValidatedFieldValue = { fieldId: string; value: unknown };
export function prepareCustomFieldValues(actor: Actor, where: { workspaceId: string; spaceId: string; listId: string | null }, input: CustomFieldInput[]): Promise<{ ok: true; values: ValidatedFieldValue[] } | { error: string; code?: string }>;
// stub: [] -> { ok: true, values: [] }; non-empty -> { error: "Field not found" }; no query
export function insertCustomFieldValues(tx: Pick<typeof db, "insert">, taskId: string, values: ValidatedFieldValue[]): Promise<void>;
// FINAL: no-op for []; else one insert of custom_field_value rows (id createId(), taskId, fieldId, value)
```

`lib/services/task-service.ts`
- `CreateTaskInput` gains `epicId?: string | null; customFields?: CustomFieldInput[]`.
- `CreateSubtaskInput` gains `customFields?: CustomFieldInput[]`.
- `CreateResult` error arm gains `missing?: TemplateMissing[]`.
- Hook order in `createTask`: after the tag check (the ref lookup comes before it) and before the transaction: `checkEpicForCreate` (`isSubtask: false`), `prepareCustomFieldValues` with `{ workspaceId, spaceId, listId: effectiveListId }`, `applyCardTemplate`. An error arm is returned as is.
- `createSubtask` runs the same hooks without the epic check, after the tag check and the ref lookup (`listId: parent's listId`).
- In the transaction, after the tag insert: `insertCustomFieldValues(tx, taskId, prepared.values)`.
- The task insert gains `...(data.epicId ? { epicId: data.epicId } : {})`. `type` is computed once (`data.type ?? DEFAULT_TASK_TYPE`).
- The template's returned `description` replaces the given one in the insert and in the `mention_description` extraction. `createSubtask` still leaves `description` out of the insert when it is `undefined`.
- The hooks all run before the transaction, so a refusal reserves no task number and writes nothing.

`lib/activity-log.ts`: `ActivityEventType` gains `epic_changed`, `marked_duplicate`.

`lib/activity-descriptions.ts` `describeEvent`:
- `epic_changed` meta `{ from, to, from_title, from_number, to_title, to_number }` (from/to are epic ids or null):
  - "added this to epic #12 Checkout"
  - "moved this from epic #3 Signup to #12 Checkout"
  - "removed this from epic #12 Checkout"
  - A missing number or title falls back to "added this to an epic", "moved this to another epic", "removed this from an epic".
- `marked_duplicate` meta `{ duplicateOfTaskId, target_title, target_number }`: "marked this as a duplicate of #12 Fix login and cancelled it".

## Tests added (all failed first, then passed)

- `db/migrations/pm-integrations-migration.test.ts` (12), locating the file by the `_pm_integrations` suffix.
- `lib/status-landing.test.ts` (statusIdByRole), `lib/services/actor-access.test.ts` (actorWorkspaceRole), `lib/activity-descriptions.test.ts` (epic and duplicate text).
- `lib/services/task-service-hooks.test.ts` (16): the three hook modules are mocked.
- `lib/services/custom-field-service-insert.test.ts` (2): `insertCustomFieldValues`. This file is separate so Task 4's own service test file does not collide.

## Concerns and notes

- `Actor.scope` is still `"read" | "write"` here. Task 2 widens it. The hook code does not read it.
- `lib/epics.ts` and `lib/git/binding-types.ts` (PF-41) are not created: no Task 1 stub needs them. Tasks 5 and 7 create them. I created `lib/card-templates.ts` because `TemplateMissing` is client-facing. Task 6 adds the rest of its pure helpers to it.
- The hooks run before the transaction, so the Task 6 fixture insert (`[]` at the template lookup, Ruling 19a) is Task 6's job. With the placeholders no existing fixture changes.
- Biome: the files I created are formatted with `biome check --write`. `lib/services/task-service.ts` and `db/schema/task.ts` / `workspace.ts` keep the repo's existing style noise, which I left alone. The remaining diagnostic in `task-service-hooks.test.ts` is `useImportsFirst` (imports after `vi.mock`), the same pattern as `task-service-write.test.ts`.

## Worth remembering (project map lines for the lead to apply)

- `db/schema/git.ts`: `git_repository_link` (per-workspace GitHub repo binding, encrypted webhook secret) and `git_webhook_delivery` (delivery log keyed by received_at; PK (repo_link_id, delivery_id), unique (repo_link_id, body_sha256), `completed_at` null until applied).
- `db/schema/task.ts` also holds `task_template` (card templates; two partial unique indexes: workspace-wide and per project).
- `lib/services/epic-service.ts`, `card-template-service.ts`, `custom-field-service.ts`: create hooks called from `createTask`/`createSubtask` in that order (epic, custom fields, template). `insertCustomFieldValues` runs inside the insert transaction.
- `lib/status-landing.ts` `statusIdByRole`; `lib/services/actor-access.ts` `actorWorkspaceRole`.
- Cleanup duty: a new task-creating path outside `createTask`/`createSubtask` must decide whether the epic, custom field and template hooks apply (duplicate, import and the onboarding sample are exempt by ruling).
