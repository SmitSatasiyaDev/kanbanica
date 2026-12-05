### Task 9 (UI): Templates and roles (create project, create list, status settings)

**Files:**
- Modify: `components/workspace/create-space-modal.tsx`, `components/list/create-list-modal.tsx` and their callers (pass `copySources` to the list modal the way the project modal gets them)
- Modify: `components/list/list-statuses-settings.tsx`, `components/list/manage-statuses-dialog.tsx` (if it renders the same rows)

**Interfaces:**
- Consumes: `STATUS_TEMPLATES`, `STATUS_ROLES`, `STATUS_ROLE_LABELS`, `ROLE_STATUS_TYPE` (Task 1); web `createSpace` / `createList` with `statusTemplate` and `copyStatusesFrom`, and `createListStatus` / `updateListStatus` with `role` and `roleCleared` (Task 2).
- Produces:
  - Create project modal:
    - The "Statuses" field is always shown: "Default (…)", "Full workflow (…)", then "Copy from <project>" per source.
    - Values `template:default`, `template:full_workflow`, or a project id.
    - Sends `statusTemplate` or `copyStatusesFrom`, never both. It resets to `template:default` on close (the existing reset logic).
  - Create list modal: the same "Statuses" field with the same options and values, sent to `createList`.
  - Status settings:
    - Each status row gets a "Role" `Select`: "None", then only the roles whose `ROLE_STATUS_TYPE` equals the row's type, with `STATUS_ROLE_LABELS`.
    - The help text from Global Constraints shows under the list header.
    - Changing a row's type keeps the role when it fits. Otherwise the save result's `roleCleared` resets it to "None" and toasts "Role cleared: it didn't fit the new type."
    - The new-status form has the same Role select.
- [ ] **Step 1: Build** the three surfaces.
- [ ] **Step 2: Static checks.** Run in Docker: `pnpm typecheck && pnpm lint:tokens && pnpm exec biome check <touched files> && pnpm test`. Expected: PASS.
- [ ] **Step 3: Manual check** (BrowserOS neo):
  - Create a project with Full workflow: nine columns in the owner's colors, and a quick-created task lands in Todo.
  - Create a list with Full workflow, and one copying another project.
  - Set a role, change the status type to an unfitting one, and see the toast.
  - Long project names truncate in the select. Dark mode, narrow width.
- [ ] **Step 4: Commit** `feat(statuses): template and role controls`.

**Acceptance:** feature 4 is available on the web as on MCP, and admins can see and set roles.

---

