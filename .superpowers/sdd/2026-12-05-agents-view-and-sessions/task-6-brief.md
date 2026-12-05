### Task 6: Read models (Agents overview, `via` in app readers)

**Files:**
- Create: `lib/services/agents-overview.ts`, `lib/services/agents-overview.test.ts`
- Modify: `app/actions/task.ts` (`getTaskActivity`), `app/actions/space-activity.ts`, `app/actions/workspace-overview.ts` (recent activity), `app/api/me/notifications/route.ts`
- Modify: `app/actions/task-activity-agent.test.ts`

**Interfaces:**
- Consumes: Task 1 tables and limits; `getAccessibleSpaceIds`; `notDeleted`, `effectiveTaskSpaceId`.
- Produces (`lib/services/agents-overview.ts`, server-only):
  ```ts
  export type OverviewTask = { taskId: string; seqNumber: number; title: string; spaceId: string; spaceName: string; status: { name: string; color: string; type: string } | null; priority: string; dueDateEnd: string | null };
  export type OverviewAgentRef = { agentId: string; name: string; session: boolean; via: string | null; label: string | null; ended: boolean };
  export type OverviewWorking = OverviewTask & OverviewAgentRef & { ownerUserId: string; since: string; lastSeenAt: string; note: string | null };
  export type OverviewAssigned = OverviewTask & { ownerUserId: string; agents: OverviewAgentRef[]; workingNow: boolean };
  export type OverviewDone = OverviewTask & OverviewAgentRef & { ownerUserId: string; doneAt: string };
  export type OverviewOwner = { userId: string; name: string | null; image: string | null; isMe: boolean };
  export type AgentsOverview = { owners: OverviewOwner[]; working: OverviewWorking[]; assigned: OverviewAssigned[]; done: OverviewDone[] };
  export function getAgentsOverview(viewerUserId: string, workspaceId: string, now?: Date): Promise<AgentsOverview>;
  ```
  - `spaceIds = getAccessibleSpaceIds(viewerUserId, workspaceId)`. When it is empty, run no task query and return empty lists.
  - Every task query: `task.workspaceId = ws`, `effectiveTaskSpaceId` in `spaceIds`, `notDeleted()`, `task.isArchived = false`, and the task's status not CLOSED (except Done).
  - Working: `task_agent_assignee` rows with `workingSince` not null and `lastSeenAt >= now - WORK_LIVE_MS`, joined to `agent` with session `endedAt` null. `ownerUserId` = `agent.ownerUserId`. Ordered by `since desc`, cap 200.
  - Assigned: open tasks with at least one assignee row, `agents` = all of them (`ended` per `endedAt` or `isSessionIdle`). `ownerUserId` = the owner of the first non-ended agent, else the first agent. `workingNow` = any live working row. Ordered by the latest assignment, cap 200.
  - Done: Ruling 16 (`event_type = 'status_changed'`, `agent_id` not null, `created_at >= now - 7 days`, `meta->>'to' = task.status_id`, current status CLOSED, the latest row per task). `ownerUserId` = `activity_log.user_id`. Cap 100.
  - Owners: the distinct owner ids from the three lists, with name and image (one select), the viewer first (`isMe`), then by name.
- App readers: each existing `agent` left join gains `.leftJoin(parentAgent, eq(agent.parentAgentId, parentAgent.id))` with `parentAgent = alias(agent, "parent_agent")`. Payloads add `agentVia: string | null` (task activity; `TaskActivityEntry`) or `actorAgentVia: string | null` (space activity, overview, `/api/me/notifications`), computed with `authorDisplay(...).via`. No new select.

- [ ] **Step 1: Write the failing tests.**
  - `agents-overview.test.ts`:
    - `"returns only tasks in projects the viewer can access"` (`getAccessibleSpaceIds` called with the viewer; the `inArray` spy gets exactly those ids).
    - `"no accessible projects: no task queries"`.
    - `"working leaves out ended sessions and work older than 30 minutes"`.
    - `"assigned keeps ended sessions, marked ended"`.
    - `"done keeps only agent status changes in the last 7 days whose target is the current closed status"`.
    - `"groups: the viewer's own owner entry comes first with isMe"`.
    - `"via names the named agent for its sessions"`.
  - `task-activity-agent.test.ts`: `"session rows carry agentVia when started on an agent token"`, `"personal-token sessions have agentVia null"`.
- [ ] **Step 2: Run to see them fail.** Run in Docker: `pnpm vitest run lib/services/agents-overview.test.ts app/actions/task-activity-agent.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** to the interfaces above.
- [ ] **Step 4: Run.** Run in Docker: `pnpm vitest run lib app && pnpm typecheck && pnpm test`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(agents): agents overview and session names in feeds`.

**Acceptance:** one call returns everything the Agents page shows, only from projects the viewer can open, and every feed payload names a session's named agent.

---

