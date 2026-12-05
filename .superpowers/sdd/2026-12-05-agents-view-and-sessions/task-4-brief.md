### Task 4: Working now (start/stop work, heartbeat, close hook)

**Files:**
- Modify: `lib/services/agent-assignment-service.ts`, `lib/services/agent-assignment-service.test.ts`
- Modify: `lib/services/task-service.ts` (`setTaskStatus`), `lib/services/task-service-write.test.ts`
- Modify: `lib/mcp/server.ts`, `lib/mcp/server.test.ts`

**Interfaces:**
- Consumes: Task 3 (the service file and `AgentAssigneeView`), Task 1 limits.
- Produces (added to `agent-assignment-service.ts`):
  ```ts
  export const WORK_LIMIT_ERROR = "This agent is already working on 10 tasks. Call stop_work on one first.";
  export const WORK_NOTE_TOO_LONG_ERROR = "Keep the note under 280 characters.";
  export function startWork(actor: Actor, taskId: string, note?: string, now?: Date): Promise<{ ok: true; resumed: boolean } | TaskServiceError>;
  export function stopWork(actor: Actor, taskId: string): Promise<{ ok: true; stopped: boolean } | TaskServiceError>;
  export function touchWork(actor: Actor, taskId: string, now?: Date): void;
  export function endWorkOnClose(actor: Actor, taskId: string): Promise<void>;
  ```
  - `startWork`:
    - The `assignSelf` checks (read-only, identity, task, Edit). Note trimmed, over 280 → `WORK_NOTE_TOO_LONG_ERROR`, empty → null.
    - A row that is already live: update `lastSeenAt`, plus `note` when given. `resumed: true`, no log.
    - Otherwise count this identity's rows with live working; 10 or more → `WORK_LIMIT_ERROR`.
    - Upsert on (`task_id`, `agent_id`): set `workingSince = now`, `lastSeenAt = now`, `note`. This also assigns when there was no row.
    - Log `agent_work_started` with `withActorSource(actor, { note })` and refresh as in `assignSelf`.
  - `stopWork`: the same checks except Edit (View is enough to step off). Set `workingSince = null`, `note = null` where `workingSince` is not null. When a row changed, log `agent_work_stopped` with `withActorSource(actor, { reason: "stopped" })` and refresh. `stopped: false` otherwise.
  - `touchWork`: no query when `actorAgentId(actor)` is undefined. Otherwise a fire-and-forget update of `lastSeenAt = now` where `agentId`, `taskId`, `workingSince` is not null and `last_seen_at < now - WORK_TOUCH_THROTTLE_MS`. Errors are logged, never thrown.
  - `endWorkOnClose`: a no-op without `actorAgentId`. Otherwise clear the working state on this identity's row for the task; when one changed, log `agent_work_stopped` with `{ reason: "completed" }`.
- `setTaskStatus`: after the existing notification block, `if (newStatus.type === "CLOSED") await endWorkOnClose(actor, taskId);` (no write for web actors).
- MCP:
  - `start_work` `{ taskId, note?: z.string().max(280) }`, write, idempotent. Description: "Say you are working on a task now. It assigns the task to this agent session and shows it as Working now on the task and the Agents page. Call it when you start, and again with a new note when your focus changes. Any call that names this task keeps it alive; after 30 minutes without one it stops showing. Call stop_work when you stop; complete_task ends it too."
  - `stop_work` `{ taskId }`, write, idempotent. Description: "Say you stopped working on a task. You stay assigned; use assign_agent with unassign: true to step off."
  - In `define`: after a successful call (`!result.isError`) whose args hold a string `taskId`, call `touchWork(actor, args.taskId)`.
  - Tool count: 32.

- [ ] **Step 1: Write the failing tests.**
  - `agent-assignment-service.test.ts`:
    - `"startWork assigns and marks working, logging agent_work_started"`.
    - `"starting again while live only refreshes lastSeenAt and the note"`.
    - `"starting after 30 idle minutes logs again"`.
    - `"the 11th live task is refused"`.
    - `"a note over 280 characters is refused"`.
    - `"a view-only owner can't start work"`.
    - `"stopWork keeps the assignment and logs; a second stop returns stopped false"`.
    - `"touchWork runs no query without an agent identity and throttles in the WHERE"`.
    - `"endWorkOnClose clears working with reason completed"`.
  - `task-service-write.test.ts`: `"a session moving a task to a CLOSED status ends its work"`, `"a web actor closing a task makes no task_agent_assignee write"`.
  - `server.test.ts`:
    - `"tool count is 32"`.
    - `"a successful call naming a taskId touches work; a failed call does not"`.
    - `"start_work and stop_work return their results"`.
- [ ] **Step 2: Run to see them fail.** Run in Docker: `pnpm vitest run lib/services/agent-assignment-service.test.ts lib/services/task-service-write.test.ts lib/mcp/server.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** to the interfaces above.
- [ ] **Step 4: Run.** Run in Docker: `pnpm vitest run lib && pnpm typecheck && pnpm test`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(agents): working-now state with a heartbeat`.

**Acceptance:** a session's work appears as live the moment it starts, stays live while it makes calls about the task, and stops showing after 30 quiet minutes, on stop, on completion or when the session ends.

---

