### Task 3: MCP tools (list_statuses, create_project, create_list, create_status, update_status, delete_status) + docs

**Files:**
- Modify: `lib/mcp/server.ts`
- Modify: `lib/mcp/server.test.ts`
- Modify: `docs/mcp.md`, `docs/mcp-user-guide.md`, `docs/permission-model.md` (section 9), `CLAUDE.md` (MCP "Actor + services" bullet only; the Rules bullet is already updated on the base branch)

**Interfaces:**
- Consumes: Task 1 `listStatuses`, `createStatus`, `updateStatus`, `deleteStatus`, `DUPLICATE_NAME_CODE`, `STATUS_IN_USE_CODE`, `STATUS_USED_BY_HIDDEN_TASKS_ERROR`, `LAST_CLOSED_STATUS_ERROR`; Task 2 `createProject`, `createList`.
- Produces (the agent-facing contract; Task 4 extends `create_project`). New `ToolDef` flag `destructive?: boolean`: when true, write annotations use `destructiveHint: true` instead of `false`.

| Tool | Input (zod) | Returns | Flags |
|------|-------------|---------|-------|
| `list_statuses` | `listId: z.string()` | `[{ id, name, type, color, dashboardCategory }]`, board order | `readOnly: true` |
| `create_project` | `workspaceId: z.string()`, `name: z.string().trim().min(1).max(100)`, `color?: z.string().regex(/^#[0-9a-fA-F]{6}$/)` (default `"#3B82F6"`), `isPrivate?: z.boolean()` (default `false`) | `{ id, name, workspaceId, isPrivate, list: { id, name }, statuses: [{ id, name, type }], url }`, `url = ${APP_URL}/${workspaceId}/${projectId}/list/${listId}` | `readOnly: false, creates: true` |
| `create_list` | `projectId: z.string()`, `name: z.string().trim().min(1).max(100)` | `{ id, name, projectId, statuses: [{ id, name, type }], url }` | `readOnly: false, creates: true` |
| `create_status` | `listId`, `name: z.string().trim().min(1).max(100)`, `color: z.string().max(20)`, `type: z.enum(["OPEN","ACTIVE","CLOSED"])`, `dashboardCategory?: z.enum(["OPEN","WORKING","REVIEW","COMPLETED"])` | `{ id, name, type, color, dashboardCategory, listId }` | `readOnly: false, creates: true` |
| `update_status` | `statusId`, optional `name`, `color`, `type`, `dashboardCategory` (same zod as create) | same shape as `create_status` | `readOnly: false, idempotent: true` |
| `delete_status` | `statusId: z.string()` | `{ deleted: true, id, listId }` | `readOnly: false, destructive: true` |

Tool rules:
- `create_status` without `dashboardCategory` passes the type's default: OPEN -> `"OPEN"`, ACTIVE -> `"WORKING"`, CLOSED -> `"COMPLETED"` (tool level only; the service default stays `"OPEN"` for web parity).
- `update_status` with none of the four fields -> `isError` `"Pass at least one of name, color, type or dashboardCategory."`; service not called.
- `update_status` / `delete_status` service error `"Status not found"` -> `"Status not found. Use list_statuses to see valid ids."` (handled in the tool before `serviceError`; the shared `SAFE_ERRORS` entry talks about a task's list).
- `serviceError` additions: `code === DUPLICATE_NAME_CODE` -> `"That name is already used here. Pick another name."`; `code === STATUS_IN_USE_CODE` -> `` `${taskCount} task(s) still use this status. Move them to another status with set_task_status first.` `` (taskCount is a number from our own count, safe to show).
- New `SAFE_ERRORS` entries (exact): `"Only Admin and Owner can create Spaces"` -> `"Only workspace Owners and Admins can create projects."`; `"Space name is required"`, `"List name is required"`, `"Status name is required"` -> `"The name is required."`; `"You need Full Access to create lists in this space"` -> `"You need Full Access on this project to create lists."`; `"You need Full Access to manage statuses"` -> `"You need Full Access on this project to manage statuses."`; `"List not found"` -> `"List not found"`; `"Color must be a hex value like #3B82F6"`, `LAST_CLOSED_STATUS_ERROR`, `STATUS_USED_BY_HIDDEN_TASKS_ERROR` -> themselves.
- Update the `ToolDef.creates` comment to "Creates a task, project, list or status". In `create_task`'s description replace "ids from list_task_statuses on any task in the list" with "ids from list_statuses".
- Descriptions (exact text):
  - `list_statuses`: "List the statuses of a list, in board order, as [{ id, name, type, color, dashboardCategory }]. type is OPEN, ACTIVE or CLOSED. Statuses belong to a list, not to a project. Use it before create_task (statusId), set_task_status, update_status or delete_status. Get listId from list_lists."
  - `create_project`: "Create a project (also called a space) in a workspace. It starts with one list named List with the statuses Todo, In Progress, Review and Done. Needs the Owner or Admin role in the workspace. Returns the new project, its list and statuses, and a url. Project names must be unique in the workspace. Only create what the user asked for."
  - `create_list`: "Create a list in a project (get projectId from list_projects). It starts with the statuses Todo, In Progress, Review and Done. Needs Full Access on the project. Returns the list, its statuses and a url."
  - `create_status`: "Add a status to a list. color is a hex value like #3B82F6. type decides the board behavior: OPEN, ACTIVE or CLOSED (CLOSED counts as done). dashboardCategory (OPEN, WORKING, REVIEW, COMPLETED) only affects workspace analytics; it defaults from type. Names must be unique in the list. Needs Full Access on the project."
  - `update_status`: "Rename a status or change its color, type or dashboardCategory. Pass only the fields to change. A list must keep at least one CLOSED status. Needs Full Access on the project."
  - `delete_status`: "Permanently delete a status from its list. This cannot be undone. It is refused while any task uses the status (move those tasks with set_task_status first; archived and trashed tasks count too), and a list must keep at least one CLOSED status. Needs Full Access on the project. Confirm with the user before deleting."

- [ ] **Step 1: Write the failing tests** in `lib/mcp/server.test.ts`. Add mocks for `@/lib/services/status-service` (`listStatuses`, `createStatus`, `updateStatus`, `deleteStatus`, plus the real constant values `DUPLICATE_NAME_CODE: "DUPLICATE_NAME"`, `STATUS_IN_USE_CODE: "STATUS_IN_USE"`, `LAST_CLOSED_STATUS_ERROR`, `STATUS_USED_BY_HIDDEN_TASKS_ERROR` copied verbatim) and `@/lib/services/project-create-service` (`createProject`, `createList`).

```ts
// "tool list": rename to "registers the twenty-six tools ..."; add the 6 names to the sorted list;
//   list_statuses in the readOnlyHint list; update_status in the idempotent list;
//   create_project, create_list, create_status in the destructiveHint false / readOnlyHint false list;
//   expect(byName.get("delete_status")?.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: true }).
// "read-only tokens": add to `writes`:
//   ["create_project", { workspaceId: "w1", name: "P" }], ["create_list", { projectId: "s1", name: "L" }],
//   ["create_status", { listId: "l1", name: "QA", color: "#112233", type: "OPEN" }],
//   ["update_status", { statusId: "st1", name: "X" }], ["delete_status", { statusId: "st1" }]
//   and add the 5 service mocks to the not-called list.
describe("project, list and status tools", () => {
  it("create_project passes defaults and returns ids and url", ...)
    // createProject resolves { ok: true, workspaceId: "w1", projectId: "p1", listId: "l1", listName: "List",
    //   statuses: [{ id: "st1", name: "Todo", type: "OPEN", color: "#6B7280", dashboardCategory: "OPEN", orderIndex: 1000 }] }
    // createProject toHaveBeenCalledWith(writeActor, { workspaceId: "w1", name: "P", color: "#3B82F6", isPrivate: false })
    // JSON.parse(text) toEqual { id: "p1", name: "P", workspaceId: "w1", isPrivate: false, list: { id: "l1", name: "List" },
    //   statuses: [{ id: "st1", name: "Todo", type: "OPEN" }], url: "https://app.example.com/w1/p1/list/l1" }
  it("create tools count against the create limit", ...)
    // create_project, create_list, create_status: consumeRateLimits keys include "mcp:write:u1" and "mcp:create:u1"
    // update_status, delete_status: keys exactly ["mcp:write:u1"]
  it("create_status defaults dashboardCategory from type", ...)   // type CLOSED -> createStatus called with dashboardCategory "COMPLETED"
  it("update_status needs at least one field", ...)               // { statusId: "st1" } -> isError; updateStatus not called
  it("update_status and delete_status map Status not found", ...) // text "Status not found. Use list_statuses to see valid ids."
  it("maps a duplicate name to a fixed message", ...)             // createList resolves { error: 'A space named "x" ...', code: "DUPLICATE_NAME" } -> "That name is already used here. Pick another name."
  it("maps the admin error", ...)                                 // "Only Admin and Owner can create Spaces" -> "Only workspace Owners and Admins can create projects."
  it("delete_status returns the deleted id", ...)                 // deleteStatus resolves { ok: true, workspaceId: "w1", listId: "l1", statusId: "st1" } -> { deleted: true, id: "st1", listId: "l1" }
  it("delete_status explains tasks in use", ...)                  // { error: "Reassign ...", code: "STATUS_IN_USE", taskCount: 3 } -> "3 task(s) still use this status. Move them to another status with set_task_status first."
  it("delete_status passes the hidden-tasks and last-closed messages", ...)  // each reaches the model unchanged
  it("list_statuses returns the list's statuses", ...)            // 2 statuses; text equals [{ id, name, type, color, dashboardCategory }] x2 (no orderIndex)
  it("list_statuses maps List not found", ...)                    // text "List not found"
});
```

- [ ] **Step 2: Run to see them fail.** Run in Docker: `pnpm vitest run lib/mcp/server.test.ts`. Expected: FAIL (tool count, unknown tools).

- [ ] **Step 3: Implement the six tools** in `lib/mcp/server.ts` with `define(...)`: `list_statuses` after `list_task_statuses`; the five writes after `update_task`. Add the `destructive` flag to `ToolDef` and the annotations builder. Map service results to the output shapes above.

- [ ] **Step 4: Run the tests.** Run in Docker: `pnpm vitest run lib/mcp/server.test.ts app/api/mcp/route.test.ts`. Expected: PASS.

- [ ] **Step 5: Update docs.**
  - `docs/mcp.md`: new section "## 12. Phase 6: projects, lists and statuses (decided 2026-12-05)" with the tool table above, the status-scoping note (Design decision 1), the permission levels (7), the delete safeguards (5), "create tools count against `mcp:create`" (6), and "Not built: `archive_status` — statuses have no archive state, so there is no web action to mirror." In section 5.1, change the Phase 5 sentence ("They are specified in §11.1 (20 tools in total).") to mention Phase 6 and "26 tools in total". Replace section 5.1's note "**Never exposed:** delete, archive, trash, bulk operations, settings. Members are read-only through `list_members`." with: "**Never exposed:** bulk operations, the Trash and settings. Delete and archive tools exist only where they enforce exactly the matching web action's permission and safeguards (today: `delete_status`, section 12). Members are read-only through `list_members`." In section 6 ("The no-destructive-tools rule limits the damage") write "The narrow set of write tools, with no bulk tools, limits the damage." In section 11.4's table extend the `mcp:create:<userId>` row to `create_task`, `create_subtask`, `create_project`, `create_list`, `create_status`.
  - `docs/mcp-user-guide.md`: add rows `list_statuses` (read), `create_project`, `create_list`, `create_status`, `update_status`, `delete_status` (write). In Limits write "30 of them creating tasks, projects, lists or statuses". Replace line 77 ("There are no delete, archive or bulk tools.") with: "Statuses belong to a list. Creating a project needs the Owner or Admin role; creating a list or creating, changing or deleting a status needs Full Access on the project. `delete_status` is the only delete tool: it is refused while any task (including archived or trashed ones) uses the status, and a list always keeps at least one done status. There are no archive or bulk tools."
  - `docs/permission-model.md` section 9: add "Project, list and status changes go through `lib/services/project-create-service.ts` and `lib/services/status-service.ts`, the same code as the web actions, so the levels and safeguards are identical."
  - `CLAUDE.md`, MCP "Actor + services" bullet: "New task, comment, attachment, project, list or status logic goes in a service".

- [ ] **Step 6: Full verification for PR A.** Run in Docker: `pnpm test && pnpm typecheck && pnpm lint:tokens`, then the build command (Global Constraints) with `pnpm build`, then `pnpm exec biome check lib/mcp/server.ts lib/mcp/server.test.ts`. Expected: all tests pass, no type errors, lint:tokens clean, build succeeds.

- [ ] **Step 7: Manual acceptance** (local instance: `pnpm db:local` + `pnpm dev`, Claude Code connected per `docs/mcp-user-guide.md`). With an Owner write token: `create_project` -> an open browser tab's sidebar shows the project without reload; `create_list` in it; `list_statuses` on the new list; `create_status` "QA" ACTIVE; `update_status` "Done" to OPEN is refused; `delete_status` on "QA" succeeds and the board updates live; create a task in "Review", archive it, then `delete_status` "Review" -> the archived-or-trashed message; the same delete from the web Manage Statuses dialog shows the same message as a toast. With a read token: each write returns "This token is read-only.". With a MEMBER token: `create_project` -> "Only workspace Owners and Admins can create projects.".

- [ ] **Step 8: Commit** (`feat(mcp): project, list and status tools`), push `feat/mcp-projects-lists-statuses`, open PR A against `main` (#53, #55) with the PR attribution line from the session's system reminder.

---

