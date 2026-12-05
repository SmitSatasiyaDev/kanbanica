### Task 4: Authorship writes and reads in services + MCP author output

**Files:**
- Modify: `lib/notifications/create-notification.ts`, `lib/notifications/create-notification.test.ts`
- Modify: `lib/services/comment-service.ts`, `lib/services/task-service.ts`, `lib/services/attachment-service.ts`, `lib/mcp/server.ts`
- Tests: `lib/services/comment-service.test.ts`, `lib/services/task-service-write.test.ts`, `lib/services/task-service.test.ts`, `lib/services/attachment-service.test.ts`, `lib/mcp/server.test.ts`

**Interfaces:**
- Consumes: `actorAgentId`, `actorDisplayName`, `withActorSource` (Task 1); `normalizeAgentFields`, `DELETED_AGENT_LABEL` (Task 1); `agent` table.
- Produces:
  - `CreateNotificationParams.actorAgentId?: string`; the insert writes `actorAgentId: actorAgentId ?? null`. Self filter and everything else unchanged.
  - Every `createNotifications({...})` call in `comment-service.ts`, `task-service.ts`, `attachment-service.ts` passes `actorAgentId: actorAgentId(actor)`.
  - `comment-service.createComment` inserts `agentId: actorAgentId(actor)`.
  - `task-service.createTask` / `createSubtask` insert `reporterAgentId: actorAgentId(actor)`.
  - `CommentWithReplies` gains `agentId: string | null; agentName: string | null; agentImage: string | null`. `commentColumns` adds `agentId: comment.agentId, agentName: agent.name, agentImage: agent.image`; both comment queries add `.leftJoin(agent, eq(comment.agentId, agent.id))` (a join, not an extra select). `assembleComments` runs `normalizeAgentFields`.
  - `loadTaskDetail` result gains `reporterAgent: { id: string; name: string; image: string | null } | null`. One extra select of `agent` only when the task's `reporterAgentId` is non-null; a missing row gives `{ id, name: "Deleted agent", image: null }`.
  - MCP `commentView` author per Design decision 16.
- Audit: every `writeActivityLog(` in `lib/services` that can run for a non-web actor passes its meta through `withActorSource(actor, ...)` (today the one exception pattern is `updateTask`'s description branch, which already does). Fix any call that doesn't.

- [ ] **Step 1: Write the failing tests.**
  - `create-notification.test.ts`: `"stores actor_agent_id when given"`; `"stores null actor_agent_id for human actors"`; `"still drops the owner from recipients for agent actions"`.
  - `comment-service.test.ts`: `"an agent comment stores agentId with the owner as author"` (recorded insert `objectContaining({ authorId: "owner1", agentId: "ag1" })`); `"agent comment notifications carry actorAgentId and the (agent) title"` (title starts with `"Release Bot (agent)"`); `"comment_added activity meta carries agentId for agents"`; `"maps a missing agent to Deleted agent"` (row `agentId: "ag9", agentName: null` -> `agentName: "Deleted agent"`, `agentImage: null`); `"web comments have null agent fields"`.
  - `task-service-write.test.ts`: `"createTask by an agent stores reporterAgentId and stamps task_created"`; `"assignTask by an agent notifies with actorAgentId"`; `"setTaskStatus by an agent stamps status_changed"`.
  - `task-service.test.ts`: `"loadTaskDetail returns reporterAgent for agent-created tasks"`; `"loadTaskDetail makes no agent query when reporterAgentId is null"`.
  - `attachment-service.test.ts`: `"agent upload notifies with actorAgentId"`.
  - `server.test.ts`: `"get_task marks comment authors human or agent"` (human `{ type: "human", id: "u1", name: "Dana" }`; agent `{ type: "agent", id: "ag1", name: "Release Bot", onBehalfOf: { id: "u1", name: "Dana" } }`).
- [ ] **Step 2: Run to see them fail.** Run in Docker: `pnpm vitest run lib/services lib/notifications lib/mcp/server.test.ts`. Expected: new tests FAIL.
- [ ] **Step 3: Implement** to the interfaces above; then run `grep -n "writeActivityLog(" lib/services/*.ts` and confirm the audit rule for each hit.
- [ ] **Step 4: Run.** Run in Docker: `pnpm vitest run lib/services lib/notifications lib/mcp && pnpm typecheck && pnpm test`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(agents): stamp agent authorship on comments, tasks, activity and notifications`.

**Acceptance:** every MCP write by an agent leaves `agent_id` on its comment, activity row(s), notifications and created task; human writes leave it null; MCP comment output marks the author type.

---

