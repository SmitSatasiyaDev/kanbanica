### Task 6: MCP tools

**Files:**
- Modify: `lib/mcp/server.ts`, `lib/mcp/server.test.ts`

**Interfaces:**
- Consumes: every Produces block of Tasks 1 to 5.
- Shared fields (module scope in `server.ts`):
  ```ts
  const typeField = z.enum(TASK_TYPES);
  const externalRefField = z.string().trim().min(1).max(200);
  const tagNameField = z.string().trim().min(1).max(50);
  const tagListField = z.array(tagNameField).max(20);
  ```
- `cardView` adds `type`, `externalRef` and `archived`. Every task item in `list_my_tasks` and `search_tasks` adds `type`; `search_tasks` items add `externalRef`. `list_task_statuses` and `list_statuses` items add `role`. `statusView` adds `role`. `update_status` returns `roleCleared`. The status arrays in `create_project` / `create_list` results add `role`.
- Changed tools (only the additions shown; existing params stay):
  - `create_task`:
    - New params:
      - `type: typeField.optional().describe("feature, bug, task, chore, spike or epic. Default task.")`
      - `externalRef: externalRefField.optional().describe("Your own stable key for this card, such as plan.md#T3 (1 to 200 characters). Unique per list: when a task in this list already has it, that task is returned with created: false and nothing is changed or notified.")`
      - `tags: tagListField.optional().describe("Tag names from list_tags. They must exist.")`
    - Tag names → `resolveTagIds(actor, where.workspaceId, tags, { createMissing: false })` before `createTask`.
    - Description gains: "Without statusId the task lands in the list's Todo-role status, else its first open status. Pass externalRef to make retries safe."
    - Result: `{ ...cardView(card), created }`.
  - `create_subtask`:
    - New params:
      - `statusId: z.string().optional().describe("A status of the parent's list (ids from list_task_statuses on the parent). Default: the list's Todo-role status, else its first open status.")`
      - `type: typeField.optional().describe("Any type except epic. Default task.")`
      - `externalRef: externalRefField.optional()` (same description as on `create_task`)
      - `tags: tagListField.optional()`
    - Description: replace "It starts in the parent's list with the list's first open status." with "It goes in the parent's list, in statusId or the list's landing status."
    - Result: `{ ...cardView(card), created }`.
  - `update_task`:
    - New params:
      - `type: typeField.optional()`
      - `externalRef: externalRefField.nullable().optional().describe("Set or change this task's external ref (unique per list); null clears it.")`
    - The "Nothing to update" check includes both.
  - `get_task`:
    - Adds `type`, `externalRef`, and `status.role`.
    - Adds `links: { blockedBy, blocks, relatesTo, duplicateOf, duplicates, hiddenCount }`. Each ref is `{ id, number, numberLabel, title, status: { name, type } | null, projectId }`; `duplicateOf` is one ref or null.
    - Adds `externalLinks: [{ id, kind, url, title, state, label }]`.
    - Description gains "type, external ref, links (blocks, relates to, duplicates) and external links (pull requests, branches, commits)".
  - `list_task_statuses` / `list_statuses`: description gains "role says what the status means (todo, in_progress, in_review, waiting_on_owner, blocked, done, cancelled, ...): use it to pick a status instead of matching names."
  - `create_status`: `role: z.enum(STATUS_ROLES).optional().describe("What the status means. It must fit the type: backlog, todo, on_hold need OPEN; in_progress, in_review, waiting_on_owner, blocked need ACTIVE; done, cancelled need CLOSED.")`.
  - `update_status`:
    - New param: `role: z.enum(STATUS_ROLES).nullable().optional().describe("Same rules as create_status; null clears it. Changing type clears a role that no longer fits (roleCleared: true).")`.
    - The "Pass at least one" message becomes `"Pass at least one of name, color, type, dashboardCategory or role."`.
  - `create_project`:
    - New param: `statusTemplate: z.enum(STATUS_TEMPLATE_IDS).optional().describe("default: Todo, In Progress, Review, Done. full_workflow: Plans, Todo, On Hold, In Progress, In Review, Waiting on You, Blocked, Done, Cancelled. Not together with copyStatusesFrom.")`.
    - Description: the "It starts with ... statuses" sentence becomes "Its first list gets the default statuses, the full_workflow template (statusTemplate) or another project's statuses (copyStatusesFrom)."
  - `create_list`:
    - New params:
      - `statusTemplate` (same as on `create_project`)
      - `copyStatusesFrom: z.string().optional().describe("A projectId in the same workspace: the new list gets the statuses of that project's first list.")`
  - `complete_task`: description becomes "Mark a task done by moving it to its list's first status with role done, or else the first completed status. ..." (rest unchanged).
- New tools:
  - `list_tasks` (read):
    - Description: "List the tasks of one list (listId), one project (projectId) or a whole workspace (workspaceId); give exactly one. Filters combine with AND: statusIds, statusTypes (default OPEN and ACTIVE), statusRoles, types, parentTaskId (its subtasks) or includeSubtasks, assigneeId (a userId or "me"), unassigned, agentAssigneeId (an agent id or "me" for this session), tags (any of the names), externalRef (exact), updatedSince, includeArchived. orderBy is updated (default, newest first), created, or position (board order, needs listId). Returns { items, nextCursor }; pass nextCursor back as cursor. Use it to see a board, find duplicates by externalRef, or find tasks waiting on someone."
    - Shape:
      ```ts
      {
        workspaceId: z.string().optional(),
        projectId: z.string().optional(),
        listId: z.string().optional(),
        statusIds: z.array(z.string()).max(50).optional(),
        statusTypes: z.array(z.enum(STATUS_TYPES)).max(3).optional().describe("Default OPEN and ACTIVE (tasks without a status count as OPEN). Ignored with statusIds."),
        statusRoles: z.array(z.enum(STATUS_ROLES)).max(9).optional(),
        types: z.array(typeField).max(6).optional(),
        parentTaskId: z.string().optional().describe("Only the subtasks of this task."),
        includeSubtasks: z.boolean().optional().describe("Default false: top-level tasks only."),
        assigneeId: z.string().optional().describe('A userId from list_members, or "me".'),
        unassigned: z.boolean().optional(),
        agentAssigneeId: z.string().optional().describe('An agent id from get_task agentAssignees, or "me" for this agent session.'),
        tags: tagListField.optional().describe("Tag names; a task matches when it has any of them."),
        externalRef: externalRefField.optional().describe("Exact match."),
        updatedSince: z.iso.datetime({ offset: true }).optional().describe("Only tasks changed at or after this time, e.g. 2026-12-01T00:00:00Z."),
        includeArchived: z.boolean().optional().describe("Default false."),
        orderBy: z.enum(["updated", "created", "position"]).optional(),
        limit: z.number().int().min(1).max(200).optional().describe("Default 50, max 200."),
        cursor: cursorField,
      }
      ```
    - Result `{ items, nextCursor }`. Item: `{ id, number, numberLabel, title, type, status: { id, name, type, role } | null, priority, startDate, dueDate, externalRef, parentTaskId, project: { id, name }, list: { id, name } | null, workspace: { id }, tags, assignees: [{ userId, name }], agentAssignees: [{ id, name, working }], archived, createdAt, updatedAt, url }`.
  - `list_tags` (read):
    - Description: "List a workspace's tags as { items: [{ id, name, color }], nextCursor }, by name. query keeps names containing the text. Tags are shared by the whole workspace."
    - Shape: `{ workspaceId: z.string(), query: z.string().max(50).optional(), limit: z.number().int().min(1).max(200).optional().describe("Default 100, max 200."), cursor: cursorField }`.
  - `set_task_tags` (write, idempotent):
    - Description: "Add and remove tags on a task by name (case-insensitive). Unknown names in add are refused unless createMissing is true, which creates them for the whole workspace (named agents can't create tags). Needs Edit permission. Returns the task's tags."
    - Shape: `{ taskId: z.string(), add: tagListField.optional(), remove: tagListField.optional(), createMissing: z.boolean().optional().describe("Default false.") }`.
    - Neither `add` nor `remove` → `errorResult("Pass add or remove.")`.
    - Result `{ tags: string[], changed }`.
  - `link_tasks` (write, idempotent):
    - Description: "Link two tasks in the same workspace. type: blocks (taskId blocks the target), blocked_by (taskId waits for the target), relates_to, or duplicate_of (taskId duplicates the target; a task duplicates at most one task, and the target can't itself be a duplicate). Needs Edit on taskId's project (and on the target's for blocks) and View on the target. Linking twice changes nothing. Returns the task's links."
    - Shape: `{ taskId: z.string(), targetTaskId: z.string(), type: z.enum(LINK_TYPES) }`.
    - Result `{ changed, links }` (links as in `get_task`, via `loadTaskLinks`).
  - `unlink_tasks` (write, idempotent):
    - Description: "Remove a link made with link_tasks. Same type meanings and permissions. Removing a link that isn't there changes nothing."
    - Shape: same as `link_tasks`.
    - Result `{ changed, links }`.
  - `add_external_link` (write, idempotent):
    - Description: "Attach a pull request, branch, commit or other http(s) URL to a task. kind is detected from GitHub and GitLab URLs when omitted. state (open, draft, merged, closed) is only for pull requests. Adding the same URL again updates its title and state. Max 50 per task. Needs Edit permission."
    - Shape: `{ taskId: z.string(), url: z.string().min(1).max(2000), kind: z.enum(EXTERNAL_LINK_KINDS).optional(), title: z.string().trim().max(200).optional(), state: z.enum(PR_STATES).optional() }`.
    - Result `{ created, link: { id, kind, url, title, state, label } }`.
  - `remove_external_link` (write, idempotent):
    - Description: "Remove an external link from a task, by linkId (from get_task) or by url. Needs Edit permission."
    - Shape: `{ taskId: z.string(), linkId: z.string().optional(), url: z.string().max(2000).optional() }`.
    - Not exactly one of the two → `errorResult("Pass linkId or url.")`.
    - Result `{ removed }`.
- `SAFE_ERRORS` gains each error string of Global Constraints, mapped to itself, plus `"Tag not found"` → `"One or more tags don't exist. Use list_tags, or pass createMissing: true."` (the existing `createTask` message).
- Flags: no new tool is `creates` or `destructive`. Tool count = base N + 7.

- [ ] **Step 1: Write the failing tests** (`server.test.ts`, services mocked):
  - `"tool count is N + 7"` (N read from the base test).
  - `"every new write tool is refused for read-only tokens"`.
  - `"create_task passes type, externalRef and resolved tag ids, and returns created"`.
  - `"create_task with a repeated ref returns created false"`.
  - `"create_subtask passes statusId and type"`.
  - `"update_task with only type or externalRef is not 'Nothing to update'"`.
  - `"get_task returns type, externalRef, status role, links with hiddenCount and externalLinks"`.
  - `"list_tasks maps every filter to the service and shapes items"`.
  - `"list_tasks maps the scope error"`.
  - `"list_tags pages"`.
  - `"set_task_tags without add or remove is refused"`.
  - `"link_tasks and unlink_tasks return changed and links"`.
  - `"add_external_link returns created and the label"`.
  - `"remove_external_link needs exactly one of linkId or url"`.
  - `"create_project and create_list pass statusTemplate; create_list passes copyStatusesFrom"`.
  - `"create_status and update_status pass role; update_status returns roleCleared"`.
  - `"list_statuses and list_task_statuses return role"`.
  - `"search_tasks and list_my_tasks items carry type"`.
  - `"every new service message is in SAFE_ERRORS"` (loop over the Global Constraints list).
- [ ] **Step 2: Run to see them fail.** Run in Docker: `pnpm vitest run lib/mcp/server.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** to the interfaces above.
- [ ] **Step 4: Run.** Run in Docker: `pnpm vitest run lib/mcp && pnpm typecheck && pnpm test`. Expected: PASS.
- [ ] **Step 5: Manual check:** connect Claude Code to a local instance (`pnpm db:local` + `pnpm dev`) with a personal token.
  - `create_project` with `full_workflow` → nine statuses with roles.
  - `create_task` twice with `externalRef: "plan#T1"` → one task; the second call returns `created: false`.
  - `create_subtask` with the In Review status id.
  - `link_tasks` blocks / relates_to / duplicate_of.
  - `add_external_link` with a GitHub PR URL.
  - `list_tasks` by list with `types: ["bug"]`, by workspace with `externalRef`, and with `orderBy: "position"`.
  - `complete_task` → Done, not Cancelled.
- [ ] **Step 6: Commit** `feat(mcp): card type, refs, links, tags, list_tasks and status templates`.

**Acceptance:** every 0.12.0 feature (1, 2, 3, 4, 7, 8) is usable over MCP with the parameters above, verbatim.

---

