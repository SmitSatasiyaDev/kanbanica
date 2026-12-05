# Task 4 report: custom field service

Branch `wt-14-task4`, based on 00ebf83 (Task 1). No push.

## Result

- `lib/services/custom-field-service.ts` holds the real prepare step, the set/clear/list/load functions and `queryFieldDefinitions`.
- `lib/custom-fields/mcp-values.ts` (pure) holds `coerceMcpValue`, `TEXT_MAX` and `FIELD_VALUE_MESSAGE_PATTERN`.
- `app/actions/custom-field.ts`: `setCustomFieldValue` and `deleteCustomFieldValue` are wrappers (`webActor`, `coerce: false`). `findApplicableField` moved to the service. `queryFieldDefinitions` moved too (three service functions and the web readers all use it); the action imports it.
- `app/actions/custom-field-scope.test.ts` passes unchanged.
- Full run in Docker: `pnpm typecheck` clean, `pnpm lint:tokens` clean, `pnpm test` 208 files passed (1 skipped), 3861 tests passed (1 skipped).
- No schema change, no migration.

## Exact exports

`lib/custom-fields/mcp-values.ts` (pure, no db import)
```ts
export const TEXT_MAX = 5000;
export const FIELD_VALUE_MESSAGE_PATTERN: RegExp;   // verbatim from the brief
export function coerceMcpValue(field: { type; config: CustomFieldConfig }, raw: unknown, me: string): { value: unknown } | { error: string };
```
Coerce errors are the Global Constraints strings: `"Option not found. Use list_custom_fields to see the options."`, `"Two options have that label. Pass the option id."`, `"DATE values are written as YYYY-MM-DD."`, `"TEXT values are at most 5000 characters."`, `"PERSON values are a userId from list_members, or me."`. Wrong-type errors are the validator's own messages (`"Value must be text"`, `"Value must be a number"`, `"Value must be true or false"`, `"Value must be a single option id"`, `"Value must be a list of option ids"`), so they match `FIELD_VALUE_MESSAGE_PATTERN`.

`lib/services/custom-field-service.ts`
```ts
export const SLUG_AMBIGUOUS_ERROR = "Two fields here use that slug. Pass the field id from list_custom_fields.";
export const DUPLICATE_FIELD_ERROR = "Each custom field can be given only once.";   // NEW, Task 9 adds it to SAFE_ERRORS
export const FIELD_REQUIRED_CODE = "FIELD_REQUIRED";
export const INVALID_FIELD_VALUE_CODE = "INVALID_FIELD_VALUE";
export type CustomFieldInput = { field: string; value: unknown };
export type ValidatedFieldValue = { fieldId: string; value: unknown };
export type CustomFieldView = { id; slug; name; type; required; description: string | null; options?: { id; label }[]; min?; max? };
export type TaskCustomFieldView = { id; slug; name; type; value: unknown; display: string };
export function queryFieldDefinitions(workspaceId, spaceId | null, listId | null, includeArchived = false): Promise<CustomFieldRow[]>;
export function listApplicableFields(actor, where: { listId } | { taskId }): Promise<{ ok: true; fields: CustomFieldView[] } | { error: string }>;
export function setCustomFieldValue(actor, taskId, fieldRef, value, opts?: { coerce: boolean }): Promise<{ ok: true; field: CustomFieldView; value: unknown; display: string; changed: boolean } | { error: string; code?: string }>;
export function deleteCustomFieldValue(actor, taskId, fieldRef, opts?: { coerce: boolean }): Promise<{ ok: true; changed: boolean } | { error: string; code?: string }>;
export function prepareCustomFieldValues(actor, where: { workspaceId; spaceId; listId: string | null }, input: CustomFieldInput[]): Promise<{ ok: true; values: ValidatedFieldValue[] } | { error: string; code?: string }>;
export function insertCustomFieldValues(tx, taskId, values): Promise<void>;   // unchanged from Task 1
export function loadTaskCustomFields(actor, ctx: TaskContext): Promise<TaskCustomFieldView[]>;
```

## Behavior Task 9 needs to know

- **`opts` on delete (added).** The brief's `deleteCustomFieldValue(actor, taskId, fieldRef)` gets an optional 4th argument `{ coerce }`, because slug lookup must be off for the web (PF-40c). `coerce` defaults to `actor.source === "mcp"` for both set and delete, so an MCP caller that passes nothing gets slug lookup. The web wrappers pass `{ coerce: false }` explicitly.
- **MCP error mapping.** Value errors carry `code: INVALID_FIELD_VALUE_CODE` (coerce errors and validator errors). Show the text for that code only when it is one of the fixed coerce strings above or matches `FIELD_VALUE_MESSAGE_PATTERN`; otherwise use the generic error. Clearing a required field returns `{ error: "<name> is required and cannot be cleared", code: "FIELD_REQUIRED" }`; MCP maps the code to `"This field is required and can't be cleared."`. Other errors (`"Field not found"`, `"This field is archived"`, `SLUG_AMBIGUOUS_ERROR`, `"Task not found"`, `"Forbidden"`, `READ_ONLY_ERROR`) are fixed strings with no code.
- **Null.** `setCustomFieldValue` with `null`/`undefined` and `coerce` clears through the same path as `deleteCustomFieldValue` and returns `value: null, display: ""`. Archived fields are refused for clear too (MCP only).
- **`value` and `display`** in a set result: DATE comes back as `YYYY-MM-DD` (stored as `...T00:00:00.000Z`); `display` is the option label, the person's name (one `user` select, active workspace members only), `Yes`/`No`, or the day.
- **`loadTaskCustomFields`** returns every applicable non-archived field, in orderIndex order. An unset field with no default has `value: null, display: ""`. A stored row wins even when its value is null; the default fills only a field with no row. At most three selects (fields, values, one user select only when a PERSON value is present); none beyond the first when no field applies. The `actor` argument is unused today. The caller authorizes the task first.
- **`prepareCustomFieldValues` rules:** more than 50 entries is `"Pass at most 50 custom fields."` (before any query); a null value is skipped (PF-40a); the same field named twice (id and slug, or either twice, even with a null) is `DUPLICATE_FIELD_ERROR` (Task 1 review); unknown is `"Field not found"`; archived is `"This field is archived"`; an ambiguous slug is `SLUG_AMBIGUOUS_ERROR`; every value is coerced and validated before anything returns. One select (fields at the location, archived included). It writes nothing and logs nothing. Required fields are not enforced here. Enforcement (template `requiredFields`) is create-time only: changing a card's type later does not re-check (PF-40b); the docs and Ruling 16 text should say so.
- **Writes.** `refreshWorkspace` uses the list path for MCP and the old `/{ws}/{space}/settings/custom-fields` path for the web (so `custom-field-scope.test.ts` stays as is). Activity rows use `withActorSource`. The read-only check (`actor.scope === "read"`) runs first and writes nothing.

## Decisions and deviations (please read)

1. **`changed` and RETURNING apply to `coerce: true` only.** PF-40d (`INSERT ... ON CONFLICT DO UPDATE ... WHERE value IS DISTINCT FROM excluded.value RETURNING`) is implemented for MCP callers, and the same RETURNING is used for the MCP clear (`DELETE ... RETURNING id`). The unchanged `custom-field-scope.test.ts` runs through the shared db mock, whose `.returning()` always resolves to `[]`. With RETURNING on the web path that test would see "no change" and fail its `writeActivityLog` and `refreshWorkspace` assertions. So `coerce: false` keeps today's write exactly: a plain upsert or delete, always logs, always refreshes, and reports `changed: true`. A web user re-saving the same value therefore still gets an activity row, as before. If the owner wants the no-op skip for the web too, the scope test's mock needs a `.returning()` that yields a row; that is a test-file change this task was told not to make.
2. **`custom-field-scope.test.ts` selects unchanged.** The web does exactly one select for the field (id only). The slug select exists only for `coerce: true`.
3. **Web null semantics.** Web `set` with `null`: required field says `"<name> is required"` (unchanged text); optional field stores `null` (unchanged). Only `coerce: true` routes null to the delete path (`"... is required and cannot be cleared"` + `FIELD_REQUIRED`). Web delete keeps `"... is required and cannot be cleared"`; the wrapper drops the `code`.
4. **Slug rule.** A slug is trimmed and lowercased. One non-archived match wins; two non-archived matches are ambiguous; an archived match is used only when no active field has that slug, so it is reported as archived instead of missing.
5. **Web actions return `{ ok: true } | { error }` as before**; they strip `code`, `field`, `value`, `display` and `changed`.

## Tests added (all failed first, then passed)

- `lib/custom-fields/mcp-values.test.ts` (12): the seven named cases plus id-over-label, CHECKBOX and SINGLE_SELECT type errors, the DATE value equals what the validator stores, and the message pattern accepts the validator's messages and rejects others.
- `lib/services/custom-field-service.test.ts` (46): all eleven named cases plus slug fallback, active-over-archived slug, unknown/other-scope field, read-only token, unresolved task, coerced label, the RETURNING statement shape (setWhere renders `is distinct from excluded.value`), changed/unchanged for set and clear, agent log meta (`source`, `agentId`), PERSON/DATE/CHECKBOX values, the web path (id-only single select, raw values, always logs, null semantics, settings refresh path), duplicate field by id and slug writes nothing, null skipped at create, unknown/archived/ambiguous at create, `listApplicableFields` by list and by task, and `loadTaskCustomFields` select counts.
- `lib/services/custom-field-service-insert.test.ts` (Task 1's) untouched and passing.

## Concerns and notes

- Biome on the touched files: no new findings beyond repo-style noise. Remaining: `useImportsFirst` in the test (imports after `vi.mock`, same as `task-service-write.test.ts`), and `useUnicodeRegex`/`useNamedCaptureGroup` on `FIELD_VALUE_MESSAGE_PATTERN`, which the brief fixes verbatim. `app/actions/custom-field.ts` keeps its two pre-existing findings (slugify regex, an inline `type` import).
- `listApplicableFields` and `loadTaskCustomFields` do not check `isMcpEnabled()`; the MCP tool layer does that.
- Task 13 docs: say that required custom fields are enforced only by a card template at create, and that the web re-save of an unchanged value still logs.

## Worth remembering (project map lines for the lead to apply)

- `lib/services/custom-field-service.ts`: one place for custom field values (web wrappers in `app/actions/custom-field.ts` pass `coerce: false`; MCP passes `coerce: true`), the create hook `prepareCustomFieldValues`, `insertCustomFieldValues`, `listApplicableFields`, `loadTaskCustomFields` and `queryFieldDefinitions` ("which fields apply here").
- `lib/custom-fields/mcp-values.ts`: pure MCP value coercion (labels, YYYY-MM-DD, "me") and `FIELD_VALUE_MESSAGE_PATTERN`, the allow-list for validator messages shown to MCP.
- Cleanup duty: a new path that writes a `custom_field_value` row must go through the service; a new validator message that may reach MCP must be added to `FIELD_VALUE_MESSAGE_PATTERN`.

## Fix round 1

Review items, all in tests; `custom-field-service.ts` is unchanged.

1. **Slug-path scope SQL asserted** (`custom-field-service.test.ts`). The slug select's where is rendered: params are exactly `["ws-1", "severity", "sp-1", "l1"]`, with `space_id is null or space_id = $3` and `list_id is null or list_id = $4`. For a card with no list the params are `["ws-1", "severity", "sp-1"]` and the SQL has `list_id is null` and no `list_id =`.
2. **Id path `listApplies`.** A list-scoped field of another list (`listId: "l-other"`, `spaceId: null`) gives `"Field not found"` with no write and no activity row, for MCP (after the slug select also finds nothing) and for the web path (one select only).
3. **Real check on Postgres 16** (scratch container, all migrations applied by `pnpm db:migrate:prod`). New opt-in test `lib/services/custom-field-service.pg.test.ts`, off unless `CUSTOM_FIELD_PG_TEST=1` is set and `DATABASE_URL` is set explicitly and non-empty (`lib/env.ts` falls back to the dev database when `DATABASE_URL` is unset, so the gate checks both; fixed in re-review. `waiting-queue.pg.test.ts` only checks its own flag and is being fixed in 0.13.0). It runs the service on the real database, by slug, with a second field of the same slug scoped to another list (the slug scope SQL must pick one, no ambiguity):
   - set "High" → `changed: true`, stored `o1`
   - set "o1" again → `changed: false`, stored unchanged
   - set "low" → `changed: true`, stored `o2`
   - clear → `changed: true`, row gone; clear again → `changed: false`
   - activity rows: 3 (set, set-changed, cleared), so the two no-ops logged nothing
   - web path (`coerce: false`): two saves of the same value both report `changed: true` and log (5 rows total), as designed.

   Result: passes. Mutation check: flipping `is distinct from` to `is not distinct from` and dropping the list branch of the slug select made three tests fail (the pg test and the two new unit assertions); both mutations were reverted. The container, network and volume were removed.

Run results: `pnpm typecheck` clean; `pnpm test` (pg test skipped) 208 files passed, 2 skipped, 3865 tests passed, 2 skipped; with the pg flag, `lib/services/custom-field-service*` 53 passed. Biome on the two test files: only `useImportsFirst` (imports after `vi.mock`, as before).
