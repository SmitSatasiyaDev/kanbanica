### Task 2: Status roles and templates (services, web actions, list duplication)

**Files:**
- Modify: `lib/services/status-service.ts`, `lib/services/status-service.test.ts`
- Modify: `lib/services/project-create-service.ts`, `lib/services/project-create-service.test.ts`
- Modify: `app/actions/list.ts` (`createList`, `createListStatus`, `updateListStatus`, `duplicateList`), `app/actions/list-scope.test.ts` (must pass unchanged), `app/actions/list-duplicate.test.ts` (create if missing)
- Modify: `app/actions/space.ts` (`createSpace`), `app/actions/space-create.test.ts`

**Interfaces:**
- Consumes: Task 1 (`StatusRole`, `roleFitsType`, `ROLE_TYPE_ERRORS`, `STATUS_TEMPLATES`, `TEMPLATE_AND_COPY_ERROR`, `list_status.role`, `task_link`).
- Produces:
  - `StatusView` = `StatusSeed & { id }`, so `role` is included everywhere statuses are returned (`listStatuses`, `createStatus`, `updateStatus`, `createProject`, `createList`).
  - `createStatus(actor, listId, input: { name; color; type; dashboardCategory?; role?: StatusRole | null })`. A role that doesn't fit the type returns `{ error: ROLE_TYPE_ERRORS[type] }` before any write.
  - `updateStatus(actor, statusId, patch: { name?; color?; type?; dashboardCategory?; role?: StatusRole | null })` → `{ ok: true; status: StatusView; listId; roleCleared: boolean }`.
    - The resulting type is `patch.type ?? current type`.
    - When `patch.role` is given and doesn't fit the resulting type: `ROLE_TYPE_ERRORS[resultingType]`.
    - When `patch.role` is absent and the current role doesn't fit the resulting type: write `role = null` and return `roleCleared: true`.
    - The current role is read in the existing locked `currentStatusType` select, extended to `{ type, role }`. No new select.
  - `statusSeedsFromProject` copies `role`.
  - `CreateProjectInput.statusTemplate?: StatusTemplateId | null`. Both given → `TEMPLATE_AND_COPY_ERROR`, before any query. Seeds = copied ?? `STATUS_TEMPLATES[statusTemplate ?? "default"].seeds`.
  - `createList(actor, projectId, input: CreateListInput & { statusTemplate?: StatusTemplateId | null; copyStatusesFrom?: string | null })`.
    - Both given → `TEMPLATE_AND_COPY_ERROR`.
    - `copyStatusesFrom` → `statusSeedsFromProject(actor, ctx.workspaceId, id)`, run after the authorization and `nextListOrderIndex`, only when given.
  - Web actions:
    - `createList(_ws, spaceId, data: { name; color?; description?; statusTemplate?: StatusTemplateId; copyStatusesFrom?: string })`.
    - `createSpace(..., data)` gains `statusTemplate?: StatusTemplateId | null`.
    - `createListStatus(..., data)` and `updateListStatus(..., data)` gain `role?: StatusRole | null`. `updateListStatus` returns `{ ok: true; roleCleared: boolean }`.
  - `duplicateList`: the status copy includes `role`. The task copy includes `type` and sets `externalRef: null`. After the dependency copy, copy `task_link` rows whose `taskId` and `targetTaskId` are both in the copied set, remapped to the new ids (normalize `relates_to` again with the new ids), with `createdBy` = the duplicating user. External links are not copied.

- [ ] **Step 1: Write the failing tests.**
  - `status-service.test.ts`:
    - `"createStatus stores a fitting role"`.
    - `"createStatus refuses done on an OPEN status with the OPEN-type message"`.
    - `"a type change clears a role that no longer fits"`: ACTIVE `in_review` → CLOSED; the update sets `role: null`, `roleCleared: true`.
    - `"a type change keeps a role that still fits"`.
    - `"an explicit role that doesn't fit the new type is refused"`.
    - `"role null clears it"`.
    - `"listStatuses returns role"`.
    - `"statusSeedsFromProject copies roles"`.
  - `project-create-service.test.ts`:
    - `"full_workflow writes the nine seeds with roles"`.
    - `"default writes four seeds with roles"`.
    - `"statusTemplate and copyStatusesFrom together are refused before any query"`.
    - `"createList applies a template"`.
    - `"createList copies statuses from a visible project"`.
    - `"createList refuses an invisible copy source with COPY_SOURCE_NOT_FOUND"`.
  - `space-create.test.ts`: `"createSpace passes statusTemplate through"`.
  - `list-duplicate.test.ts`:
    - `"duplicateList copies roles and task types"`.
    - `"copies task_link rows between copied tasks only"`.
    - `"copies carry no externalRef"`.
- [ ] **Step 2: Run to see them fail.** Run in Docker: `pnpm vitest run lib/services/status-service.test.ts lib/services/project-create-service.test.ts app/actions/space-create.test.ts app/actions/list-duplicate.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** to the interfaces above.
- [ ] **Step 4: Run.** Run in Docker: `pnpm vitest run lib/services app/actions && pnpm typecheck && pnpm test`. Expected: PASS, with `app/actions/list-scope.test.ts` and `space-scope.test.ts` unchanged.
- [ ] **Step 5: Commit** `feat(statuses): status roles and the full workflow template`.

**Acceptance:** a project or list created with `full_workflow` has the owner's nine statuses with roles. Roles survive copying and duplication. A type change never leaves a mismatched role.

---

