### Task 5: `list_tasks` service

**Files:**
- Create: `lib/services/task-list-service.ts`, `lib/services/task-list-service.test.ts`

**Interfaces:**
- Consumes: Task 1 (cursor kinds `tasks_*`, `TaskType`, `StatusRole`, `task.type`, `task.externalRef`); `resolveListContext`, `resolveSpaceContext`, `authorizeWithGate`, `actorCanUseWorkspace`, `actorAccessibleSpaceIds`, `effectiveTaskSpaceId`, `notDeleted`, `actorAgentId`, `SESSION_UNAVAILABLE_ERROR`, 0.11.0 `taskAgentAssignee` and `loadAgentAssigneesByTask`.
- Produces:
  ```ts
  export const LIST_TASKS_SCOPE_ERROR = "Give exactly one of workspaceId, projectId or listId.";
  export const LIST_TASKS_POSITION_ERROR = "orderBy position needs listId.";
  export const LIST_TASKS_ASSIGNEE_ERROR = "Use assigneeId or unassigned, not both.";
  export const DEFAULT_LIST_TASKS_LIMIT = 50; export const MAX_LIST_TASKS_LIMIT = 200;
  export type ListTasksFilters = {
    workspaceId?: string; projectId?: string; listId?: string;
    statusIds?: string[]; statusTypes?: ("OPEN" | "ACTIVE" | "CLOSED")[]; statusRoles?: StatusRole[];
    types?: TaskType[]; parentTaskId?: string; includeSubtasks?: boolean;
    assigneeId?: string; unassigned?: boolean; agentAssigneeId?: string;
    tagNames?: string[]; externalRef?: string; updatedSince?: string;
    includeArchived?: boolean; orderBy?: "updated" | "created" | "position";
    limit?: number; cursor?: string;
  };
  export type TaskListItem = {
    id: string; seqNumber: number; title: string; type: TaskType;
    status: { id: string; name: string; type: "OPEN" | "ACTIVE" | "CLOSED"; role: StatusRole | null } | null;
    priority: string; dueDateStart: string | null; dueDateEnd: string | null;
    externalRef: string | null; parentTaskId: string | null;
    project: { id: string; name: string }; list: { id: string; name: string } | null; workspaceId: string;
    tags: string[]; assignees: { userId: string; name: string | null }[];
    agentAssignees: { id: string; name: string; working: boolean }[];
    archived: boolean; createdAt: string; updatedAt: string;
  };
  export function listTasks(actor: Actor, filters: ListTasksFilters): Promise<{ ok: true; tasks: TaskListItem[]; nextCursor: string | null } | TaskServiceError>;
  ```
- Algorithm:
  1. Validation, before any query:
     - Exactly one scope id, else `LIST_TASKS_SCOPE_ERROR`.
     - `orderBy === "position"` without `listId` → `LIST_TASKS_POSITION_ERROR`.
     - `assigneeId` with `unassigned` → `LIST_TASKS_ASSIGNEE_ERROR`.
     - The cursor decodes with kind `tasks_${orderBy ?? "updated"}`, else `INVALID_CURSOR_ERROR`.
     - `agentAssigneeId === "me"` without `actorAgentId(actor)` → `SESSION_UNAVAILABLE_ERROR`.
  2. Scope:
     - `listId` → `authorizeWithGate(actor, await resolveListContext(listId), "view")`, denied → `"List not found"`. Condition `eq(task.listId, listId)`; space ids `[ctx.spaceId]`.
     - `projectId` → the same with `resolveSpaceContext`, denied → `"Project not found"`.
     - `workspaceId` → `actorCanUseWorkspace`, else `"Workspace not found"`; space ids `actorAccessibleSpaceIds(actor, workspaceId)`. Empty → `{ ok: true, tasks: [], nextCursor: null }` with no task query.
  3. Base conditions:
     - `eq(task.workspaceId, ws)`, `inArray(effectiveTaskSpaceId, spaceIds)`, `notDeleted()`.
     - Unless `includeArchived`: `eq(task.isArchived, false)` and `or(isNull(task.listId), eq(list.isArchived, false))`.
     - `parentTaskId` → `eq(task.parentTaskId, parentTaskId)`. Otherwise, unless `includeSubtasks` → `isNull(task.parentTaskId)`.
  4. Status:
     - `statusIds` → `inArray(task.statusId, statusIds)`.
     - Otherwise types = `statusTypes ?? ["OPEN", "ACTIVE"]` → `or(inArray(listStatus.type, types), types.includes("OPEN") ? isNull(task.statusId) : sql\`false\`)`.
     - `statusRoles` → `inArray(listStatus.role, statusRoles)`, combined with AND.
  5. Other filters:
     - `types` → `inArray(task.type, types)`.
     - `assigneeId` (`"me"` → `actor.userId`) → `inArray(task.id, select task_id from task_assignee where user_id = ?)`.
     - `unassigned` → `notExists(select 1 from task_assignee where task_id = task.id)`.
     - `agentAssigneeId` (`"me"` → `actorAgentId(actor)`) → the same subquery on `task_agent_assignee`.
     - `tagNames` → `inArray(task.id, select task_tag.task_id join tag where tag.workspace_id = ws and lower(tag.name) in lowered names)`.
     - `externalRef` → `eq(task.externalRef, ref)`.
     - `updatedSince` → `gte(task.updatedAt, new Date(updatedSince))`.
  6. Joins: `leftJoin(list, eq(task.listId, list.id))`, `leftJoin(listStatus, eq(task.statusId, listStatus.id))`, `innerJoin(space, eq(space.id, effectiveTaskSpaceId))`.
  7. Order and keyset:

     | orderBy | Order | Cursor kind | Keyset condition |
     |---|---|---|---|
     | `updated` | `updated_at desc, id desc` | `tasks_updated` | `(updated_at, id) < (u::timestamptz, id)` |
     | `created` | `created_at desc, id desc` | `tasks_created` | `(created_at, id) < (c::timestamptz, id)` |
     | `position` | `coalesce(list_status.order_index, 2147483647), task.order_index, task.id` asc | `tasks_position` | the tuple `>` `(s, o, id)` |

     Times go into the cursor as `::text`, like search. Fetch `limit + 1`.
  8. Batch loads for the page (none for an empty page): tags (names), assignees (join `user`), `loadAgentAssigneesByTask(ids)`. An agent is `working` when `working?.live === true`.
- No writes. No `refreshWorkspace`.

- [ ] **Step 1: Write the failing tests** (authz-mock pattern, `drizzle-orm` passthrough spies where the condition matters):
  - `"scope must be exactly one of workspaceId, projectId or listId"`.
  - `"position without listId is refused before any query"`.
  - `"assigneeId with unassigned is refused"`.
  - `"a cursor of another order kind is Invalid cursor"`.
  - `"a list the actor can't view reads List not found"`.
  - `"a named agent never sees ungranted projects"`: a workspace scope passes only granted ids to `inArray(effectiveTaskSpaceId, ...)`; an ungranted `listId` → "List not found".
  - `"no accessible projects: no task query"`.
  - `"defaults: top-level, OPEN and ACTIVE with statusless as OPEN, archived left out"`.
  - `"statusIds overrides the status-type default"`.
  - `"statusRoles filters by role"`.
  - `"types, tags, externalRef and updatedSince build their conditions"`.
  - `"assigneeId me is the token user; agentAssigneeId me is the session"`.
  - `"agentAssigneeId me without an agent identity is the no-session error"`.
  - `"pages with nextCursor in each order"`.
  - `"items carry tags, assignees and agentAssignees with working"`.
- [ ] **Step 2: Run to see them fail.** Run in Docker: `pnpm vitest run lib/services/task-list-service.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** to the interfaces above.
- [ ] **Step 4: Run.** Run in Docker: `pnpm vitest run lib/services && pnpm typecheck && pnpm test`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(tasks): list_tasks service with filters and keyset paging`.

**Acceptance:** one call lists a board, a project or a workspace with any mix of the filters, within the actor's access, page by page.

---

