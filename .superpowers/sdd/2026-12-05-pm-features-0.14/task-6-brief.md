### Task 6: Card template service and enforcement

**Files:**
- Create: `lib/card-templates.ts` (+ test), `app/actions/card-template.ts`, `app/actions/card-template-scope.test.ts`, `lib/services/card-template-service.test.ts`, `lib/services/task-service-template.test.ts`.
- Modify: `lib/services/card-template-service.ts` (replace the stub), `app/actions/task.ts` (`createTask` and `createSubtask` wrappers map `code === TEMPLATE_REQUIREMENTS_CODE` to `{ error: templateRequirementsMessage(missing) }`).
- Modify the queue fixtures (insert `[]` at the template lookup, Ruling 19a) in every existing test that drives `createTask` / `createSubtask` past the outside-transaction ref lookup. Find them with `grep -rln "createTask\|createSubtask" lib/services/*.test.ts app/actions/*.test.ts`.

**Interfaces (Produces):**
```ts
// lib/card-templates.ts (pure)
export const REQUIRED_FIELD_KEYS = ["priority", "dueDate", "assignee", "tags"] as const;
export const TEMPLATE_NAME_MAX = 80; export const MAX_REQUIRED_SECTIONS = 20; export const SECTION_NAME_MAX = 200;
export function isEmptyDoc(doc: unknown): boolean;
export function sectionText(doc: unknown, heading: string): string | null; // null = no such heading; whitespace-collapsed text
export function headingTexts(doc: unknown): string[];
export function missingRequirements(input: { template: { body: unknown; requiredSections: string[]; requiredFields: string[] }; description: unknown; priority: string; dueDateEnd: string | null; assigneeIds: string[]; tagIds: string[]; setFieldIds: Set<string>; fieldNames: Map<string, string> }): TemplateMissing[];
export function templateRequirementsMessage(missing: TemplateMissing[]): string; // "This card type's template needs: A, Priority."
// card-template-service.ts
export type CardTemplateView = { id: string; scope: "project" | "workspace"; type: TaskType; name: string; body: unknown; requiredSections: string[]; requiredFields: string[]; enforce: boolean; updatedAt: string };
export function listCardTemplates(actor: Actor, where: { projectId: string } | { workspaceId: string }): Promise<{ ok: true; templates: CardTemplateView[] } | TaskServiceError>;
// projectId: View; per type the effective one (project wins). workspaceId: Owner/Admin; workspace rows only.
export function saveCardTemplate(actor: Actor, input: { workspaceId: string; projectId: string | null; type: TaskType; name: string; body: unknown; requiredSections: string[]; requiredFields: string[]; enforce: boolean }): Promise<{ ok: true; template: CardTemplateView } | TaskServiceError>; // upsert on the scope's unique index
export function deleteCardTemplate(actor: Actor, templateId: string): Promise<{ ok: true } | TaskServiceError>;
export function applyCardTemplate(...): ...; // final; one select (Ruling 16); a second select of custom field names only when a customField requirement exists
// app/actions/card-template.ts: listCardTemplatesAction(where), saveCardTemplateAction(input), deleteCardTemplateAction(templateId), each "Unauthorized" without a session
```
- Writes refuse non-web actors with `"Forbidden"`.
- A project write needs `actorCheckSpaceAccess(..., "full_access")`. A workspace write needs `actorWorkspaceRole` OWNER/ADMIN.
- Writes refresh `/${ws}/${space}/settings/card-templates` or `/${ws}/settings/card-templates`.

- [ ] **Step 1: Write the failing tests.**
  - `card-templates.test.ts`:
    - `"a section ends at the next heading of the same or higher level"`
    - `"a section equal to the template's text is missing"`
    - `"an empty doc is empty"`
    - `"each required field key is checked"`
    - `"the web message lists the missing names"`
  - `card-template-service.test.ts`:
    - `"the project template wins"`
    - `"a required section without a heading in the body is refused"`
    - `"a list-scoped custom field is refused"`
    - `"Full Access for project, Owner/Admin for workspace"`
    - `"an MCP actor can't write"`
    - `"delete removes it and refreshes"`
  - `task-service-template.test.ts`:
    - `"an empty description gets the template body"`
    - `"enforce refuses with missing and writes nothing"`
    - `"a repeated ref returns the existing task before the template check"`
    - `"duplicateTask, duplicateList and bulkImportTasks are exempt"` (no template select in their select log)
    - `"the web create wrapper returns the message"`
  - `card-template-scope.test.ts`: `"each action is Unauthorized without a session"`.
- [ ] **Step 2: Run to see them fail.** Run in Docker: `pnpm vitest run lib/card-templates.test.ts lib/services/card-template-service.test.ts lib/services/task-service-template.test.ts app/actions/card-template-scope.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement**, then fix the listed fixtures.
- [ ] **Step 4: Run.** Run in Docker: `pnpm vitest run lib app && pnpm typecheck && pnpm test`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(tasks): per-type card templates with required sections and fields`.

**Acceptance:** templates fill empty descriptions and, with Enforce, block incomplete creates for every actor with a precise `missing` list.

---

