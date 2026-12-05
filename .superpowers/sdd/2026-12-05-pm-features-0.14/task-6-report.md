# Task 6 report: card template service and enforcement at create

Branch `wt-14-task6`, based on 00ebf83 (Task 1). No push.

## Result

- Per-type card templates are stored, listed, saved and deleted through `lib/services/card-template-service.ts`. `applyCardTemplate` is final.
- Every create (`createTask`, `createSubtask`, any actor) runs one template select before the transaction. An empty description gets the template body. With Enforce, an incomplete create is refused with a precise `missing` list and nothing is written.
- `duplicateTask`, `duplicateList` and `bulkImportTasks` do not call the template service.
- Checks, run in Docker on the remote host: `pnpm typecheck` clean, `pnpm lint:tokens` clean, `pnpm test` 210 files passed (1 skipped), 3852 tests passed (1 skipped). Biome on the new files: only `useImportsFirst` (imports after `vi.mock`, the repo's test pattern) remains.
- No schema change (Task 1's migration 0047 already has `task_template`).

## Rulings applied

- PF-12: `lib/card-templates.ts` imports `asDoc`, `findSection`, `headingKey`, `headingText`, `normalizeHeading` from `lib/description-sections.ts`. That module had no exported section finder, so I added `findSection(doc, heading)` there and made `editSection` use it (same behavior; its 20 tests pass). Only top-level headings count, so a quoted "Steps" heading never starts a section. `headingTexts` (what the editor offers) uses the same rule.
- PF-17: `missingRequirements` ignores a `customField:<id>` requirement whose id is not in `fieldNames`. `applyCardTemplate` puts only active, applicable fields (not archived, not list-scoped, workspace-wide or of the create's project) into `fieldNames`. `listCardTemplates` marks such a template `stale: true`. Both are tested.
- PF-27: `saveCardTemplate` rejects `mention`, `noteImage` and `noteFile` nodes anywhere in the body with "The template body is not valid." The create path already reads the template's returned `description` for the insert and the mention tail (Task 1 wired it that way).
- PF-35: the web `createTask` action's `data` gained `epicId` and `customFields`; the web `createSubtask` `extra` gained `customFields` and passes it to the service.
- PF-41: client-facing types (`CardTemplateView`, `TemplateMissing`) are in pure `lib/card-templates.ts`; `app/actions/card-template.ts` imports `CardTemplateView` with `import type`. In `app/actions/task.ts` the hunks are: two imports, the two wrapper types, and the two `return webCreateResult(await ...)` wrappers.

## Exports

`lib/card-templates.ts` (pure)
```ts
export const TEMPLATE_REQUIREMENTS_CODE; TEMPLATE_REQUIREMENTS_ERROR   // Task 1
export type TemplateMissing                                              // Task 1
export const REQUIRED_FIELD_KEYS = ["priority","dueDate","assignee","tags"] as const;
export const CUSTOM_FIELD_KEY_PREFIX = "customField:";
export const TEMPLATE_NAME_MAX = 80; MAX_REQUIRED_SECTIONS = 20; SECTION_NAME_MAX = 200; TEMPLATE_BODY_MAX_JSON = 100_000;
export type CardTemplateView = { id; scope: "project"|"workspace"; type: TaskType; name; body: unknown;
  requiredSections: string[]; requiredFields: string[]; enforce: boolean; stale: boolean; updatedAt: string /* ISO */ };
export function isEmptyDoc(doc: unknown): boolean;
export function sectionText(doc: unknown, heading: string): string | null;
export function headingTexts(doc: unknown): string[];            // top-level heading texts, no repeats
export type MissingInput; export function missingRequirements(input: MissingInput): TemplateMissing[];
export function templateRequirementsMessage(missing: TemplateMissing[]): string;
export function webCreateResult<T>(result: T): T | { error: string };  // template refusal -> its sentence
```
`stale` is the one addition to the brief's `CardTemplateView` (PF-17).

`lib/description-sections.ts`: new `findSection(doc, heading): { start: number; end: number } | null`.

`lib/services/card-template-service.ts`
```ts
export { TEMPLATE_REQUIREMENTS_CODE, TEMPLATE_REQUIREMENTS_ERROR }; export type { CardTemplateView, TemplateMissing };
export type TemplateCheckInput;                                          // Task 1
export function applyCardTemplate(input: TemplateCheckInput): Promise<{ ok: true; description: unknown } | { error; code: "TEMPLATE_REQUIREMENTS"; missing }>;
export function listCardTemplates(actor, where: { projectId } | { workspaceId }): Promise<{ ok: true; templates: CardTemplateView[] } | TaskServiceError>;
export function saveCardTemplate(actor, input: { workspaceId; projectId: string | null; type; name; body; requiredSections; requiredFields; enforce }): Promise<{ ok: true; template: CardTemplateView } | TaskServiceError>;
export function deleteCardTemplate(actor, templateId: string): Promise<{ ok: true } | TaskServiceError>;
export const TEMPLATE_NAME_ERROR, TEMPLATE_SECTIONS_ERROR, TEMPLATE_SECTION_HEADING_ERROR, TEMPLATE_FIELD_ERROR, TEMPLATE_CUSTOM_FIELD_ERROR, TEMPLATE_BODY_ERROR, TEMPLATE_NOT_FOUND_ERROR;  // the brief's exact strings
```
- `app/actions/card-template.ts`: `listCardTemplatesAction(where)`, `saveCardTemplateAction(input)`, `deleteCardTemplateAction(templateId)`, each `{ error: "Unauthorized" }` without a session.

## Behavior notes (for Tasks 9, 11, 12)

- Writes refuse `actor.source !== "web"` with "Forbidden" before any query. A project write: `resolveSpaceContext` (the project's own row decides the workspace; a project from another workspace or an archived one is "Project not found"), then `actorCheckSpaceAccess(..., "full_access")`. A workspace write or list: `actorWorkspaceRole` OWNER/ADMIN, else "Forbidden". `deleteCardTemplate` finds the row first ("Template not found") and a project the actor can't see also reads "Template not found".
- `listCardTemplates({ projectId })` needs View and returns, per type, the project template or else the workspace one (`scope` tells which). `{ workspaceId }` returns workspace rows only. When any returned template requires a custom field, one extra select reads those definitions (for `stale`).
- Save normalizes: section names through `normalizeHeading` (trimmed, collapsed, repeats dropped by heading key); required fields as built-in keys in `REQUIRED_FIELD_KEYS` order, then custom ids in given order, no repeats; at most 50 custom requirements (more is "Unknown required field."). Body may be `null` (a template that only requires fields); then required sections must be empty.
- A save upserts on the scope's partial unique index (`onConflictDoUpdate` with `targetWhere`), keeps `created_by`, sets `updated_at`. Refresh: `/${ws}/${space}/settings/card-templates` or `/${ws}/settings/card-templates`.
- Enforce check at create: required sections use the section rule above (missing heading, empty text, or text equal to the template's own text). `assignee` counts only human `assigneeIds`. A required custom field is met by a non-null given value or a non-null `defaultValue`.
- `missing` order: sections (template order), then fields (stored order).
- Select count at create: one template select; a second (custom field names) only when the template enforces and requires a custom field.

## Fixtures edited (Ruling 19a)

Only `lib/services/task-service-write.test.ts` (the grep also lists `lib/mcp/server.test.ts`, `app/actions/task-limit-enforcement.test.ts`, `app/actions/task-tag-scope.test.ts`, `app/actions/task-bulk-scope.test.ts`; none needed a change). An empty entry was inserted at the template lookup in: the `createTask with a type and an external ref` `arrange` helper (now `arrange(outside, inside)`), two unique-violation tests (now push the re-lookup row after `arrange`), the createSubtask "another parent" and "unique violation" tests, the two "a session's repeated ... does not self-assign" tests, and the "plain create" select count (2 to 3). Two of those tests had kept passing for the wrong reason (the next fixture row was read as the template); they now test what they say.

## Tests added (all failed first)

- `lib/card-templates.test.ts` (9), `lib/services/card-template-service.test.ts` (25), `lib/services/task-service-template.test.ts` (13), `app/actions/card-template-scope.test.ts` (2).
- The "duplicateTask, duplicateList and bulkImportTasks are exempt" test runs `duplicateTask` and checks the select log has no `task_template` read. For `duplicateList` and `bulkImportTasks` (long fixtures) it checks that their source files never import the template service.

## Concerns

- `lib/description-sections.ts` was outside the files the brief names; the change is the small exported `findSection` and one refactor of `editSection` onto it, required by PF-12.
- The template select runs for every create, including subtasks of any type. That is the intended cost (Ruling 19a).
- Task 5 / Task 4 stubs: the template test file mocks `epic-service` and `custom-field-service`, so their real bodies replacing the stubs won't disturb it.

## Worth remembering (project map lines for the lead)

- `lib/card-templates.ts`: pure card template rules (section text, missing requirements, web message, `webCreateResult`) built on `lib/description-sections.ts` (`findSection`).
- `lib/services/card-template-service.ts`: template CRUD (web actors only) and `applyCardTemplate`, the create hook that fills an empty description and enforces required sections and fields; `app/actions/card-template.ts` are its web actions.
- Cleanup duty: a new task-creating path outside `createTask`/`createSubtask` must decide whether card templates apply (duplicate, import and the onboarding sample are exempt).

## Fix round 1

Merged `c33c81c` (Tasks 3 to 6 tip) first; it was a fast-forward. Tests first, then code.

1. Exemption test (`task-service-template.test.ts`): `app/actions/list.ts` and `lib/import-export/bulk-import-tasks.ts` must not contain `services/task-service` (nor `card-template-service`); `app/actions/task.ts` is no longer in the list. The template hook lives only in `createTask` / `createSubtask`, so a path that never imports `task-service` cannot reach it. `duplicateTask` still runs for real and its select log has no `task_template`.
2. PF-35 proof: `prepareCustomFieldValues` is now a hoisted mock; both web wrappers are asserted to pass `[{ field: "sev", value: "high" }]` as its third argument.
3. `saveCardTemplate` input guards: a non-string `name` gives the name error; `requiredSections` that is not an array of strings gives the sections error; `requiredFields` likewise gives "Unknown required field."; a body that is not a plain object (string, number, array, boolean) gives "The template body is not valid."; a non-task `type` gives "Unknown task type."; `enforce` is stored as `enforce === true`. No exception reaches the caller.
4. `deleteCardTemplate` maps "Workspace not found" to "Template not found", as it already did for "Project not found". Forbidden is still returned for a member who can see the template's scope but may not change it.
5. One `loadFieldDefs(workspaceId, ids)` helper now serves the three custom-field definition selects (apply, list, save). Same selects, same order.
6. Real check: `lib/services/card-template-service.pg.test.ts`, opt-in (`CARD_TEMPLATE_PG_TEST=1` plus `DATABASE_URL`), skipped otherwise (the suite shows it as skipped). Run on a scratch `postgres:16` container on its own Docker network with all migrations applied through `pnpm db:migrate:prod`. Result: pass. A project template saved twice keeps one row (same id, second name wins, `created_by` kept); a workspace template (same type) saved twice keeps one row; the project and workspace rows are different; `ON CONFLICT` inferred both partial unique indexes; `deleteCardTemplate` removed only the project row. The container, network and per-run volume were removed. The test mocks `refreshWorkspace` (no Next request store in a test run).

Checks after the fix: `pnpm typecheck` clean, `pnpm lint:tokens` clean, `pnpm test` 217 files passed (2 skipped), 3988 tests passed (2 skipped). Biome on the touched files: only `useImportsFirst`.

Note for docs (Task 13): a required section that holds only an image or a file counts as empty, because the section rule compares text only.
