### Task 3: Waiting queue read model

**Files:**
- Create: `lib/services/waiting-queue.ts`, `lib/services/waiting-queue.test.ts`
- Modify: `lib/services/cursor.ts` (kind `waiting`), `lib/services/cursor.test.ts`
- Modify: `app/actions/my-tasks.ts` (add `getWaitingOnMe`)
- Create: `app/api/me/waiting-on-me/route.ts`, `app/api/me/waiting-on-me/route.test.ts`

**Interfaces (Produces):**
```ts
// cursor.ts
waiting: z.object({ w: z.string().regex(/^\d{1,16}$/), id: idString }) // epoch ms, task id

// waiting-queue.ts
export type WaitingMover = { type: "human" | "agent"; id: string; name: string };
export type WaitingTask = {
  id: string; seqNumber: number; title: string; type: TaskType;
  priority: "NONE" | "LOW" | "MEDIUM" | "HIGH" | "URGENT";
  dueDateStart: string | null; dueDateEnd: string | null;
  status: { id: string; name: string; color: string; type: "OPEN" | "ACTIVE" | "CLOSED"; role: StatusRole | null };
  list: { id: string; name: string };
  space: { id: string; name: string; color: string | null; logoEmoji: string | null };
  workspace: { id: string; name: string };
  tags: { id: string; name: string; color: string }[];
  waiting: { since: string /* ISO */; assignedToMe: boolean; movedBy: WaitingMover | null };
};
export function listWaitingOnMe(actor: Actor, opts: { workspaceId?: string; limit?: number | null; cursor?: string }):
  Promise<{ ok: true; tasks: WaitingTask[]; nextCursor: string | null } | TaskServiceError>;
export function countWaitingOnMe(actor: Actor, opts?: { workspaceId?: string }): Promise<number>;

// app/actions/my-tasks.ts
export async function getWaitingOnMe(): Promise<{ tasks: WaitingTask[] } | { error: string }>; // limit null

// route: GET → 401 { error: "Unauthorized" } without a session; else { count }
```

**Algorithm** (the shared core; count stops at step 7):
1. Decode `cursor` with kind `waiting`; failure → `INVALID_CURSOR_ERROR`.
2. `allowedWorkspaces(actor, opts.workspaceId)`. None → empty result.
3. Union of `actorAccessibleSpaceIds` per workspace. Empty → empty result, with no task query.
4. Candidates: one select.
   - Joins and filters: inner joins `listStatus` (`role = 'waiting_on_owner'`), `list` (not archived), `space` (`list.spaceId`, in the ids), `workspace`; plus `notDeleted()` and `task.isArchived = false`.
   - Fields: the `WaitingTask` row fields, `assignedToMe: sql<boolean>` EXISTS on `task_assignee` for `actor.userId`, and `updatedMs: sql<string>` `floor(extract(epoch from task.updated_at)*1000)::bigint::text`.
5. None → empty result.
6. Movers: one `db.selectDistinctOn([activityLog.taskId], …)`.
   - Source: `activityLog` inner join `task` on `task.id = activity_log.task_id and activity_log.meta->>'to' = task.status_id`; left join `user` on `activityLog.userId`; left join `agent` on `activityLog.agentId`.
   - Filter: `taskId in candidates and eventType = 'status_changed'`.
   - Order: `taskId, createdAt desc, id desc`.
   - Fields: `userId`, `agentId`, `source` (`meta->>'source'`), `createdMs` (same epoch-ms text), `userName`, `agentName`.
7. Keep a candidate when `assignedToMe || (mover && mover.userId === actor.userId && (mover.agentId || mover.source === "mcp"))`.
8. `sinceMs = mover?.createdMs ?? updatedMs`. Sort by (`Number(sinceMs)`, id) ascending. Drop rows not after the cursor. Take `limit + 1` (no slicing for `limit: null`).
9. `movedBy`:
   - Agent row: `{ type: "agent", id: agentId, name: agentName ?? DELETED_AGENT_LABEL }`.
   - Human row: `{ type: "human", id: userId, name: userName ?? DELETED_USER_LABEL }`.
   - No row: null.
10. Tags for the page only (one select; none for an empty page).

- [ ] **Step 1: Write the failing tests.**
  - `waiting-queue.test.ts`:
    - `"assigned human sees a task in a waiting_on_owner status"`
    - `"an agent's move puts the task in its owner's queue"`
    - `"a person's own manual move doesn't"`
    - `"an MCP move without a session counts as the owner's agent"`
    - `"the latest move into the current status decides the mover"`
    - `"a task without a move row uses updatedAt as since"`
    - `"orders oldest wait first and pages with a waiting cursor"`
    - `"a my_tasks cursor is Invalid cursor"`
    - `"a named agent only sees granted projects"`
    - `"no accessible projects: no task query"`
    - `"countWaitingOnMe counts the same set"`
  - `cursor.test.ts`: `"waiting cursors round-trip and reject non-digit w"`.
  - `route.test.ts`:
    - `"401 without a session"`
    - `"returns the count for the web actor"`
- [ ] **Step 2: Run to see them fail.** Run in Docker: `pnpm vitest run lib/services/waiting-queue.test.ts lib/services/cursor.test.ts app/api/me/waiting-on-me`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run.** Run in Docker: `pnpm vitest run lib/services app && pnpm typecheck && pnpm test`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(tasks): waiting on owner queue`.

**Acceptance:** one read model answers "what waits on me" for MCP, the page and the badge.

---

