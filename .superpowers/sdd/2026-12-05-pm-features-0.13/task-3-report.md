# Task 3 report: waiting queue read model

Branch `wt-13-task3`, from `feat/pm-agent-workflow`. No migration.

## Pre-code checks against the real code

1. **Every status write logs `status_changed` with `meta.to`?** Partly.
   - `setTaskStatus` (`lib/services/task-service.ts`), `bulkUpdateStatus` (`app/actions/task.ts`) and the sprint "mark all done" (`app/actions/sprint.ts`) all log `status_changed` with `to` = the new status id.
   - `moveTask` and `bulkMoveTasks` rewrite `task.status_id` but log only `task_moved`. `createTask`, `duplicateTask`, `duplicateList`, CSV import and Trash restore log no status row.
   - Effect: a task that landed in a waiting status by one of those paths has no mover, so `since` = `task.updated_at`, and it is in the queue only of its human assignees. This is what the brief and Ruling 5 already say for `moveTask`; the same holds for the create paths.
2. **`activity_log.meta`**: `json`, not `jsonb` (`db/schema/collaboration.ts`). `->>` works on `json`; the movers query ran on a real Postgres 16 (below).
3. **`selectDistinctOn`**: exists in drizzle-orm 0.45.4 (`pg-core/db.d.ts`). No `row_number()` fallback was needed.

Nothing in the brief failed to hold.

## Exports

```ts
// lib/services/cursor.ts
// CursorKind gains "waiting"; cursorShapes.waiting = z.object({ w: z.string().regex(/^\d{1,16}$/u), id: idString })

// lib/services/waiting-queue.ts
export type WaitingMover = { type: "human" | "agent"; id: string; name: string };
export type WaitingTask = { /* exactly as in the brief */ };
export function listWaitingOnMe(actor: Actor, opts: { workspaceId?: string; limit?: number | null; cursor?: string }):
  Promise<{ ok: true; tasks: WaitingTask[]; nextCursor: string | null } | TaskServiceError>;
export function countWaitingOnMe(actor: Actor, opts?: { workspaceId?: string }): Promise<number>;

// app/actions/my-tasks.ts
export async function getWaitingOnMe(): Promise<{ tasks: WaitingTask[] } | { error: string }>; // limit null
export type { WaitingMover, WaitingTask }; // re-exported, like MyTask

// app/api/me/waiting-on-me/route.ts
// GET -> 401 { error: "Unauthorized" } without a session; else { count } across all the user's workspaces
```

Notes for Task 6 (MCP) and Task 7 (UI):
- `listWaitingOnMe` defaults to 50 per page, max 200; `limit: null` returns everything and `nextCursor` is `null`.
- Cursor errors return `{ error: INVALID_CURSOR_ERROR }` (`"Invalid cursor"`), already in the MCP `SAFE_ERRORS` for other list tools.
- A personal-token MCP move (no session, `source: "mcp"`) is returned with `movedBy: { type: "human", id: <owner>, name: <owner name> }` per brief step 9; only a row with `agent_id` is `type: "agent"`.
- `WaitingTask.waiting.since` is ISO with millisecond precision.
- The movers query takes one bound parameter per candidate id. Candidates are only tasks in a waiting-role status.

## Files

- Created: `lib/services/waiting-queue.ts`, `lib/services/waiting-queue.test.ts`, `app/api/me/waiting-on-me/route.ts`, `app/api/me/waiting-on-me/route.test.ts`.
- Modified: `lib/services/cursor.ts`, `lib/services/cursor.test.ts`, `app/actions/my-tasks.ts`.
- Not touched: `lib/services/task-service.ts`, `test/authz-mock.ts`.

## Tests

- `waiting-queue.test.ts`: 22 tests, covering every name in the brief plus the deleted agent / deleted user labels, another person's agent, an assignee whose task someone else moved, `limit: null`, tags for the page only, token workspace restriction, no candidates (no movers query), the candidate WHERE rendered (role, not deleted, not archived, list not archived, project ids), and the movers query rendered (`DISTINCT ON task_id`, join on `meta->>'to' = task.status_id`, `status_changed`, order `task_id, created_at desc, id desc`).
- The shared `test/authz-mock.ts` db has no `selectDistinctOn` (preflight F15). The test carries a local db mock whose `select` and `selectDistinctOn` share one queue. Left the shared mock alone: it is outside this task's files.
- Red first: the cursor test failed on `shape.safeParse` of an unknown kind; the other two files failed on the missing module. A mutation check (dropping `mover.userId === actor.userId`) failed the "agent of someone else" test.
- `cursor.test.ts`: `"waiting cursors round-trip and reject non-digit w"`. `route.test.ts`: the two tests in the brief.

## Verification

- Real Postgres 16 (private Docker network, `pnpm db:migrate:prod`, throwaway vitest file with the real `@/lib/db`, then deleted): 11 tasks seeded. Result matched exactly:
  - latest move into the current status wins (an older agent move, a later move to another status and a non-status event are ignored);
  - the owner's own manual latest move excludes the task;
  - another person's agent, trashed, archived, archived-list and wrong-status tasks are excluded;
  - a personal-token MCP move and a deleted agent are included, with `Deleted agent` as the name;
  - equal waits break by task id;
  - offset-free paging over three pages, the cursor decodes to `{ w: <epoch ms>, id }`;
  - a named agent with a grant sees the same set, with no grant sees none;
  - the other person sees only their own agent's task;
  - count equals the list length.
- `pnpm typecheck`: clean. `pnpm lint:tokens`: clean.
- `pnpm test` (full, in Docker): 196 files, 3349 tests, all passed.
- Biome on touched files: no new finding kinds. Remaining ones match the repo baseline (`useImportsFirst` after `vi.mock` in tests, the existing regex rules in `cursor.ts`, `useImportType` on the existing line 6 of `my-tasks.ts`).
- Preflight: `preflight.md` (read at 73 lines) names F2, F5, F15 and F17 against Task 3 but the finding texts were not in the file yet. Applied from the facts and the per-task row: the movers query joins `task` without `notDeleted()` (the ids already come from candidates that exclude trashed tasks; a code comment says so), the local `selectDistinctOn` mock (F15), the `CursorKind` union entry, and a moved task (no row with `to` = its status) reading `updated_at` as `since`. Re-check F5 and F17 when the finding texts land.
- Known drift, by design (F2): a task moved to a list by `moveTask` and later moved back lands in its old status again, so an old `status_changed` row with the same `to` matches and `since` can be stale. The read model has no way to tell; Ruling 1's stored column is the escape.

## Cleanup

Test container, scratch Postgres, its network and the per-worktree `node_modules` volume were removed (see the end of the session). The run used a per-worktree volume instead of `kanbanica_node_modules` so it could not race another task's `pnpm install`.
