### Task 4: Custom field service

**Files:**
- Modify: `lib/services/custom-field-service.ts` (replace the stub), `app/actions/custom-field.ts` (`setCustomFieldValue`, `deleteCustomFieldValue`, `findApplicableField` move to the service; the actions become wrappers with `webActor`).
- Create: `lib/custom-fields/mcp-values.ts`, `lib/custom-fields/mcp-values.test.ts`, `lib/services/custom-field-service.test.ts`.
- `app/actions/custom-field-scope.test.ts` must pass unchanged.

**Interfaces (Produces):**
```ts
// lib/custom-fields/mcp-values.ts (pure)
export const TEXT_MAX = 5000;
export const FIELD_VALUE_MESSAGE_PATTERN = /^(Value must be (text|a number|true or false|a single option id|a list of option ids|a valid date|a user id|at least -?\d+(\.\d+)?|at most -?\d+(\.\d+)?)|Not a valid option for this field|User is not an active workspace member)$/;
export function coerceMcpValue(field: { type: CustomFieldType; config: CustomFieldConfig }, raw: unknown, me: string): { value: unknown } | { error: string };
// Ruling 4; errors are the Global Constraints strings

// lib/services/custom-field-service.ts
export const SLUG_AMBIGUOUS_ERROR: string; export const FIELD_REQUIRED_CODE = "FIELD_REQUIRED"; export const INVALID_FIELD_VALUE_CODE = "INVALID_FIELD_VALUE";
export type CustomFieldView = { id: string; slug: string; name: string; type: CustomFieldType; required: boolean; description: string | null; options?: { id: string; label: string }[]; min?: number; max?: number };
export function listApplicableFields(actor: Actor, where: { listId: string } | { taskId: string }): Promise<{ ok: true; fields: CustomFieldView[] } | TaskServiceError>; // View; non-archived; orderIndex
export function setCustomFieldValue(actor: Actor, taskId: string, fieldRef: string, value: unknown, opts?: { coerce: boolean }):
  Promise<{ ok: true; field: CustomFieldView; value: unknown; display: string; changed: boolean } | { error: string; code?: string }>;
export function deleteCustomFieldValue(actor: Actor, taskId: string, fieldRef: string): Promise<{ ok: true; changed: boolean } | { error: string; code?: string }>;
export type TaskCustomFieldView = { id: string; slug: string; name: string; type: CustomFieldType; value: unknown; display: string };
export function loadTaskCustomFields(actor: Actor, ctx: TaskContext): Promise<TaskCustomFieldView[]>; // applicable, non-archived, value ?? defaultValue; DATE as YYYY-MM-DD
// plus prepareCustomFieldValues (final) and insertCustomFieldValues (from Task 1)
```
- `setCustomFieldValue` with `opts.coerce` (MCP) runs `coerceMcpValue` first. Web calls pass ids and raw values, and `coerce` is false.
- `value === null` routes to the delete path.
- `display` uses `describeCustomFieldValue` semantics: labels, a person's name (one `user` select only for PERSON), `Yes`/`No`, the day.

- [ ] **Step 1: Write the failing tests.**
  - `mcp-values.test.ts`:
    - `"labels resolve case-insensitively to option ids"`
    - `"an ambiguous label is refused"`
    - `"MULTI_SELECT de-duplicates mixed ids and labels"`
    - `"DATE needs YYYY-MM-DD and becomes midnight UTC"`
    - `"TEXT over 5000 is refused"`
    - `"PERSON me becomes the actor"`
    - `"NUMBER rejects NaN and strings"`
  - `custom-field-service.test.ts`:
    - `"an id wins over a slug"`
    - `"a slug used by two applicable fields is refused"`
    - `"an archived field is refused"`
    - `"View-only gets Forbidden"`
    - `"a named agent without a grant gets Task not found"`
    - `"null clears and a required field returns code FIELD_REQUIRED"`
    - `"setting the same value changes nothing and logs nothing"`
    - `"agent writes log with withActorSource"`
    - `"prepareCustomFieldValues validates every value before any insert"`
    - `"more than 50 values is refused"`
    - `"loadTaskCustomFields returns default values and display text"`
  - `custom-field-scope.test.ts` passes unchanged.
- [ ] **Step 2: Run to see them fail.** Run in Docker: `pnpm vitest run lib/custom-fields lib/services/custom-field-service.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** to Ruling 4.
- [ ] **Step 4: Run.** Run in Docker: `pnpm vitest run lib app/actions && pnpm typecheck && pnpm test`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(custom-fields): custom field value service for web and MCP`.

**Acceptance:** one service sets, clears and reads values with the web's rules, and create paths insert validated values in the create transaction.

---

