### Task 3: Agent assignment (self-assign, auto-assign on create, remove, task detail data)

**Files:**
- Create: `lib/services/agent-assignment-service.ts`, `lib/services/agent-assignment-service.test.ts`
- Create: `app/actions/agent-assignee.ts`, `app/actions/agent-assignee.test.ts`
- Modify: `lib/services/task-service.ts` (`createTask`, `createSubtask`, `loadTaskDetail`), `lib/services/task-service-write.test.ts`, `lib/services/task-service.test.ts`
- Modify: `lib/services/cursor.ts` (cursor kind `agent_tasks`, the `my_tasks` shape)
- Modify: `lib/mcp/server.ts`, `lib/mcp/server.test.ts`

**Interfaces:**
- Consumes: Task 1 (`taskAgentAssignee`, `actorAgentId`, `isWorkLive`), Task 2 (`actor.session`, `SESSION_UNAVAILABLE_ERROR`), `resolveTaskContext`, `actorSpacePermission`, `actorAccessibleSpaceIds`, `allowedWorkspaces`, `withActorSource`, `MyTask`.
- Produces (`lib/services/agent-assignment-service.ts`):
  ```ts
  export type AgentAssigneeView = {
    agentId: string; name: string; kind: "agent" | "session"; via: string | null;
    ownerUserId: string; ownerName: string | null; label: string | null; ended: boolean;
    working: { since: Date; lastSeenAt: Date; note: string | null; live: boolean } | null;
  };
  export function assignSelf(actor: Actor, taskId: string, opts?: { unassign?: boolean }): Promise<{ ok: true; changed: boolean; agentAssignees: AgentAssigneeView[] } | TaskServiceError>;
  export function insertSelfAssignment(tx: DbOrTx, actor: Actor, taskId: string, workspaceId: string, now: Date): Promise<void>; // no-op without actorAgentId
  export function removeAgentAssignee(actor: Actor, taskId: string, agentId: string): Promise<{ ok: true; changed: boolean } | TaskServiceError>; // web
  export function loadAgentAssigneesByTask(taskIds: string[], now?: Date): Promise<Map<string, AgentAssigneeView[]>>;
  export function listAgentTasks(actor: Actor, opts: { includeCompleted?: boolean; limit?: number; cursor?: string }): Promise<{ ok: true; tasks: (MyTask & { working: boolean })[]; nextCursor: string | null } | TaskServiceError>;
  ```
  - `assignSelf`:
    1. Read-only → `READ_ONLY_ERROR`. No `actorAgentId(actor)` → `SESSION_UNAVAILABLE_ERROR`.
    2. `resolveTaskContext` → else `"Task not found"`. `actorSpacePermission` ≥ edit → else `"Forbidden"`.
    3. Insert `onConflictDoNothing().returning()` (`assignedByUserId: actor.userId`), or delete `.returning()`. `changed` = a row was affected.
    4. When changed, log `agent_assignee_added` / `agent_assignee_removed` with `withActorSource(actor, {})`, where the actor stamp *is* the assignee.
    5. Refresh `[...taskRevalidatePaths(ctx), \`/${ws}/agents\`]` with `{ taskId }`.
  - `insertSelfAssignment`: inside the creating transaction, after the task insert: insert `{ id, taskId, agentId: actorAgentId(actor), workspaceId, assignedByUserId: actor.userId, createdAt: now, updatedAt: now }` `onConflictDoNothing()`.
  - `removeAgentAssignee` (web): `resolveTaskContext` → `actorSpacePermission` ≥ edit → delete the row; when deleted, log `agent_assignee_removed` with meta `{ targetAgentId: agentId, agent_name }` (no `agentId` key), then refresh.
  - `loadAgentAssigneesByTask`: no query for `[]`. Otherwise one select joining `agent`, `parent_agent` alias and the owner `user`. `ended` = session `endedAt` set, or `isSessionIdle`. `working` is non-null when `workingSince` is set, with `live = !ended && isWorkLive(...)`. Order: live working, then working, then by `createdAt`.
  - `listAgentTasks`: the identity is `actorAgentId(actor)` (else `SESSION_UNAVAILABLE_ERROR`). Tasks come from `task_agent_assignee` for that id, limited to `actorAccessibleSpaceIds` across `allowedWorkspaces(actor)`, with the filters, order, paging (cursor kind `agent_tasks`, default 50, max 200) and `MyTask` shape of `listMyTasks`, plus `working`.
- `createTask` / `createSubtask`: `CreateTaskInput` / `CreateSubtaskInput` gain `assignSelf?: boolean` (default `true`). When `actorAgentId(actor)` and `assignSelf !== false`, call `insertSelfAssignment` in the same transaction, after the task insert. Web actors: no change.
- `loadTaskDetail` gains `agentAssignees: AgentAssigneeView[]` from `loadAgentAssigneesByTask([taskId])` **after every existing select**. `reporterAgent` gains `via: string | null` through a `parent_agent` alias join on its existing select.
- Web action `app/actions/agent-assignee.ts`: `removeAgentAssigneeAction(taskId: string, agentId: string): Promise<{ ok: true } | { error: string }>` (session → `webActor`).
- MCP:
  - `assign_agent` `{ taskId, unassign? }`, write, idempotent. Description: "Assign this agent session to a task, or remove it with unassign: true. People see it as the agent on the task. Needs Edit permission. To assign a person use assign_task."
  - `list_agent_tasks` `{ includeCompleted?, limit?, cursor? }`, read. Description: "List the tasks assigned to this agent session (or to this named agent when the client keeps no session), with the list_my_tasks fields plus working. Use it to pick up where you left off."
  - `create_task` and `create_subtask` gain `assignSelf?: z.boolean()` ("Assign the new task to this agent session. Default true.").
  - `get_task` adds `agentAssignees: [{ id, name, session, via, owner: { id, name }, label, ended, working: { since, note } | null }]`, with `working` set for live work only.
  - Tool count: 30.

- [ ] **Step 1: Write the failing tests.**
  - `agent-assignment-service.test.ts` (authz-mock pattern):
    - `"assignSelf assigns the session and logs agent_assignee_added stamped with it"`.
    - `"assigning twice changes nothing and logs once"`.
    - `"unassign deletes and logs agent_assignee_removed"`.
    - `"a personal token without a session gets the no-session message"`.
    - `"a named agent token without a session assigns the named agent"`.
    - `"a view-only owner gets Forbidden"`.
    - `"removing an agent keeps the target out of the actor stamp"`: web meta `{ targetAgentId: "s1", agent_name: "Claude Code laptop · 3fa2" }`, no `agentId` key.
    - `"loadAgentAssigneesByTask makes no query for an empty list"`.
    - `"marks ended and idle sessions ended and their work not live"`.
    - `"listAgentTasks returns only tasks in projects the token reaches"`.
    - `"refresh paths include /ws-1/agents"`.
  - `task-service-write.test.ts`:
    - `"createTask by a session assigns the task to it in the same transaction"`.
    - `"assignSelf false skips it"`.
    - `"createSubtask by a named agent assigns the agent"`.
    - `"a web createTask records no agent assignee write"`.
  - `task-service.test.ts`: `"loadTaskDetail returns agentAssignees from a select after all existing ones"`, `"reporterAgent carries via for a session of a named agent"`.
  - `agent-assignee.test.ts`: `"unauthorized without a session"`, `"passes the web actor"`.
  - `server.test.ts`:
    - `"tool count is 30"`.
    - `"assign_agent returns agent assignees"`.
    - `"list_agent_tasks pages with nextCursor"`.
    - `"create_task passes assignSelf through"`.
    - `"get_task lists agentAssignees with live working only"`.
- [ ] **Step 2: Run to see them fail.** Run in Docker: `pnpm vitest run lib/services/agent-assignment-service.test.ts lib/services/task-service-write.test.ts lib/services/task-service.test.ts app/actions/agent-assignee.test.ts lib/mcp/server.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** to the interfaces above.
- [ ] **Step 4: Run.** Run in Docker: `pnpm vitest run lib app/actions && pnpm typecheck && pnpm test`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(agents): agents assign themselves to their tasks`.

**Acceptance:** a task an agent session creates is assigned to it. An agent can assign itself or step off. People see agent assignees in task data and can remove one.

---

