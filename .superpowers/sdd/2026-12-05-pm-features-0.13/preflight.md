# Pre-flight scan: Kanbanica 0.13.0 plan, Tasks 1-9

Plan: `.superpowers/plans/2026-12-05-pm-features-0.13.md`. Read-only scan, run as `subagent-driven-development/references/preflight.md` describes. Base read with `git show 5495c3b:<path>` (feat/pm-agent-workflow = 0.11.0 + 0.12.0 Tasks 1-5). In-flight 0.12.0 work read from the worktrees of `wt-pm-task6`, `wt-pm-task7`, `wt-pm-task9` (files only, no git writes). Installed packages read from the `kanbanica_node_modules` Docker volume, mounted read-only.

Worktrees `wt-13-task1`, `wt-13-task4` and `wt-13-task5` already exist at 5495c3b and are locked, so Tasks 1, 4 and 5 look dispatched. Rulings below that name those tasks must reach those workers.

## 1. Counts

- High: 3 (F1-F3)
- Medium: 10 (F4-F13)
- Low: 7 (F14-F20)
- Ruled item: 1 (R1, attribution line)

## 2. Facts verified against the code

| # | Question | Result | Evidence |
|---|---|---|---|
| 1 | Does every status write log `status_changed` with `to` = status id? | No. `setTaskStatus` yes (`{ from, to, from_status_name, to_status_name }` plus `source`, and `agentId` lifted into the column). `bulkUpdateStatus` yes (same keys, web, no `source`). Sprint "mark all done" yes (`{ to, to_status_name, reason }`, no `from`, target is always CLOSED so never a waiting status). `moveTask` and `bulkMoveTasks` NO: they rewrite `task.status_id` (name match in the target list, else landing status) and log only `task_moved { fromListId, toListId }`. Trash restore writes no status at all: it clears `deleted_at` and bumps `updated_at`, and logs `task_restored`. Paths that set an initial status and log nothing: `createTask` / `createSubtask` with a `statusId`, `duplicateTask`, `duplicateList`, CSV import, onboarding sample. | `lib/services/task-service.ts:1196`; `app/actions/task.ts:1280`, `:883-910`, `:1657-1706`; `app/actions/sprint.ts:655-667`; `app/actions/trash.ts:172`; `lib/trash.ts` `restoreOnce` |
| 2 | Key name and meta type | Key is `to`, value is the status id (same reading in `agents-overview.ts` and `space-activity.ts`). `activity_log.meta` is `json`, not `jsonb`; `->>` works on `json`. The same join (`meta->>'to' = task.status_id`) already runs in `loadDone`, so the SQL form is proven. No expression index; the plan relies on `activity_log_task_id_idx` and a small candidate set. | `db/schema/collaboration.ts:57`; `lib/services/agents-overview.ts:445`; `app/actions/space-activity.ts:133` |
| 3 | `selectDistinctOn` in drizzle 0.45 | Exists (installed 0.45.4): `selectDistinctOn(on: (PgColumn or SQLWrapper)[], fields)`. The plan orders by `taskId, createdAt desc, id desc`, which starts with the DISTINCT ON column as Postgres requires. Inner join with an `sql` term in the ON clause, then two left joins: valid. Not used anywhere in the repo yet. The shared test db mock has no `selectDistinctOn` (F15). | `drizzle-orm/pg-core/db.d.ts:101`; `test/authz-mock.ts` `db` object |
| 4 | `resolveCommentContext` select today | `commentId, taskId, authorId, parentCommentId, isDeleted` from `comment`, then `resolveTaskContext(row.taskId, actor)`. The table already has `agentId` and `body` (json). Task 5 adds both to the same select. No other plan task and no 0.12.0 Task 6-10 touches `task-context.ts`, so no collision. Five web callers in `app/actions/comment.ts` (`:130 :223 :315 :375 :418`) would also load `body` (F18). | `lib/services/task-context.ts:129-160`; `db/schema/collaboration.ts:5-33` |
| 5 | `createBulkNotifications` signature | `createBulkNotifications<T>({ workspaceId, actorId, triggerType, entityType, tasks: BulkNotifyTaskInfo<T>[], buildMessage })`. No `actorAgentId`, no `includeActorUser`. It fans out one `createNotifications` call per recipient with the first task as `entityId`. Fine for the web-only `bulkUpdateStatus`; Task 2 must not pass an option it lacks. | `lib/notifications/create-bulk-notifications.ts` |
| 6 | `useRealtimeRefetch` | Exists: `useRealtimeRefetch(handler: (meta?: RefetchMeta) => void)`. `WorkspaceShell` is rendered inside `RealtimeProvider`, so the sidebar can use it. | `components/realtime/realtime-provider.tsx:368`; `app/(app)/[workspaceId]/layout.tsx:351-389` |
| 7 | Can `TaskRow` take a sub-line? | No. `TaskRow({ task: MyTask, taskNav })` is a local, non-exported function with no extra prop. The title cell already renders a second line (workspace > project > list). `Group.tasks` is `MyTask[]` and `TaskGroup` maps straight to `TaskRow`, so per-row waiting data has no path today (F16). | `components/my-tasks/my-tasks-view.tsx` |
| 8 | `HourglassMediumIcon` | Exported by `@phosphor-icons/react` 2.1.10 (`csr/HourglassMedium.d.ts`: `export { I as HourglassMediumIcon }`). The repo already imports `*Icon` names. | installed package |
| 9 | `docs/task-model.md` | Does not exist at base or in the main checkout. 0.12.0 Task 10 creates it, together with `docs/mcp.md` section 15 and the CLAUDE.md section "Card Type, Refs, Links and Status Roles" that 0.13.0 Task 8 edits (F10). | `git ls-tree 5495c3b`; `ls docs/` |
| 10 | Notification plumbing | `EMAIL_DEFAULT_ENABLED_TRIGGERS` has 7 entries; test title "exactly the 7" is at `types.test.ts:22`, so 7 to 8 is right. Settings page lists triggers from the preferences API plus `TRIGGER_LABELS`; Inbox filter route reads `EVENT_TRIGGERS` built from `EVENT_FILTERS`; `getNotificationTarget` already handles any `TASK` entity. No hidden hard-coded list. Migration `0014` backfill is a one-off and needs no change. | `lib/notifications/types.ts`; `app/api/me/notification-preferences/route.ts:18`; `lib/notifications/target.ts` |
| 11 | MCP tool count and rate limits | Base test is `toHaveLength(33)` at `server.test.ts:245`; `wt-pm-task6` renames it "tool count is N + 7 (33 in 0.11.0, 40 in 0.12.0)". 0.13.0 expects 43. Rate-limit rows are deleted when `window_start < now - 1 hour`, so an hourly window is never deleted before it ends (checked, clean); rejected calls still count toward every bucket in the call. | `lib/rate-limit-db.ts` |
| 12 | Empty `section.content` with mode replace | `markdownToTiptap("", "description")` returns an empty document (comment at `markdown-to-tiptap.ts:479`), so "clears the section" works without special-casing. Clean. | `lib/mcp/markdown-to-tiptap.ts:479-499` |

## 3. Pair rows (tasks that share a file or an interface)

Pairs not listed share no file and no interface (checked against each task File list and Interfaces block): 1-3, 1-4, 1-5, 1-7, 2-4, 2-5, 3-4, 4-5, 4-7, 5-7, 6-7 (both only read Task 3).

| Pair | One produces, the other consumes | Finding |
|---|---|---|
| T1 and T2 | T1 produces `waiting_on_you` and `includeActorUser`; T2 passes both from `setTaskStatus`. | Contract agrees. `includeActorUser` is a second route to what `DIRECT_ADDRESS_TRIGGERS` already does for an agent owner on assignment and mention; no overlap because `waiting_on_you` is not in that set. T1 must land first (the order table says so). Clean. |
| T2 and T3 | T2 keeps writing `status_changed` rows; T3 reads `meta->>to` = current `status_id` as the only mover evidence. Both expose a status `role`. | The premise "every status path already writes the row" is false for `moveTask` and `bulkMoveTasks` (F2). `MyTask.status.role` and `WaitingTask.status.role` are the same type; fine. |
| T2 and T6 | T6 consumes `notify`, `statusRoles`, `MyTask.status.role`, `createTask` / `createSubtask` inputs. | `listAgentTasks` also builds `MyTask` and is not in T2 files (F3). T6 `list_agent_tasks` output stays unchanged. |
| T2 and T7 | T7 renders `MyTask` rows in `my-tasks-view.tsx`. | Extra optional-looking field is harmless to the view; no conflict. |
| T3 and T5 | Both use `lib/services/task-context.ts`: T3 imports `allowedWorkspaces`, T5 edits `resolveCommentContext` only. | Different functions; merge is clean. Clean. |
| T3 and T6 | T3 produces `listWaitingOnMe`, `WaitingTask.waiting`, cursor kind `waiting`; T6 maps them into `list_my_tasks`. | T3 lists the cursor shape but not the `CursorKind` union entry; implementer will see the type error. Low, covered by tests. |
| T3 and T7 | T3 produces `getWaitingOnMe`, `WaitingTask`, route `{ count }`; T7 consumes all three. | T7 must import `WaitingTask` as `import type` only (the module imports `db`). Interface gaps in F16. |
| T4 and T6 | T4 produces `updateTaskDescription`, `DescriptionEdit`, `DocNode` and three error strings; T6 converts Markdown and calls it. | Contract agrees. Empty `content` works (fact 12). Mentions and attachments lookups exist at base (`resolveProjectUsers`, `listDescriptionAttachments`). Clean. |
| T5 and T6 | T5 produces `commentMarkers`, `editComment`, two error constants, `resolveCommentContext` with `agentId` and `body`; T6 wraps them. | `commentAuthor` and `commentView` are module-level functions with no `actor` in scope (`server.ts:378`, `:401`); T6 must thread a viewer through the reply recursion (F19). |
| T6 and T8, T7 and T8, T4 and T8, T5 and T8 | T8 documents what T4-T7 produce. | T8 also depends on 0.12.0 Task 10 (F10), which the order table does not say. |
| T1-T8 and T9 | T9 releases the branch. | T9 also depends on 0.12.0 Task 11 (tag `v0.12.0`, version 0.12.0, rebase on `main`); the plan says so in Step 1. Clean. |

### 3b. Collisions with the 0.12.0 work still landing

| Pair | Shared file or interface | Finding |
|---|---|---|
| 0.13 T6 and 0.12 T6 (`wt-pm-task6`) | `lib/mcp/server.ts`, `lib/mcp/server.test.ts`: `list_my_tasks`, `get_task`, `create_task`, `create_subtask`, `update_task` descriptions and shapes, tool-count test, create-limit tests. | Sequenced by Ruling 13 (T6 starts after 0.12 T6 merges), so no concurrent edit. Text-level conflicts remain (F8). The worktree already has 35 `define(` calls against 33 at base and adds `type` to `list_my_tasks` items without touching its description. |
| 0.13 T7 and 0.12 T9 (`wt-pm-task9`) | `components/workspace/workspace-shell.tsx`. 0.12 T9 passes `copySources` to `CreateListModal` and adds a `copySources` `useMemo` (worktree lines 249, 433, 441). 0.13 T7 adds an SWR hook near the notifications SWR (base lines 231-236) and edits the nav array (about 595-625). | Hunks are about 15 lines apart: likely a textual conflict at the SWR hook (F9). |
| 0.13 T7 and 0.12 T7, T8 (`wt-pm-task7`) | None. That worktree changes `task-list-row.tsx`, `list-view.tsx`, `board-view.tsx`, `task-detail-*.tsx`, new type components. It does not touch `my-tasks-view.tsx` or `workspace-shell.tsx`. | Clean. |
| 0.13 T8 and 0.12 T10 | `docs/task-model.md` (create vs modify), `docs/mcp.md` section 15 vs 16, CLAUDE.md "Card Type..." section, `docs/permission-model.md`. | F10. |
| 0.13 T9 and 0.12 T11 | `package.json`, `CHANGELOG.md`, `README.md` block. | Sequential by design. Clean. |
| 0.13 T2-T5 and 0.12 T6-T10 | None: T2 edits `task-service.ts` and `app/actions/task.ts`; T3 new files; T4 new files; T5 `author.ts`, `comment-service.ts`, `task-context.ts`, `comment.ts`. 0.12 T6-T10 edit MCP, UI and docs only. | Clean. |

## 4. Per-task rows (does each task agree with itself and the Global Constraints)

| Task | Tests vs code | Files created vs touched later | Global Constraints | Result |
|---|---|---|---|---|
| T1 Notification plumbing | Tests match the code: rename 7 to 8, defaults test, two `includeActorUser` tests. | `filters.ts` has no test file, fine. No file created. | `createNotifications` stays the single entry; no migration. | Clean. |
| T2 Task service writes | Tests match, with one gap: Ruling 6 names a session actor title (`<session> (agent for <owner>)` via `actorDisplayName`), but only named-agent and no-session titles are tested (F17 note). Select-order promises hold: `role` joins existing selects, the assignee select is conditional and comes after the watchers select. | `MyTask.status.role` becomes required, but `lib/services/agent-assignment-service.ts` (builds `MyTask & { working }`, lines 681 and 794-802) and its fixtures are not in the Files list (F3). | `notDeleted()` n/a (reads `task_assignee`). Web select order unchanged. | F3, F1 copy. |
| T3 Waiting queue | Tests match the algorithm. Gaps: no test for the cursor union entry, none for the stale-`since` drift, none for a moved task (F2). Test mocking of `selectDistinctOn` unspecified (F15). | Creates `waiting-queue.ts`, route, tests. T7 and T6 consume them; nothing later edits them. | `notDeleted()` stated for candidates; the movers query joins `task` without it (harmless, say so). Access through `actorAccessibleSpaceIds`: OK. | F2, F5, F15, F17. |
| T4 Description sections | Tests match the service order and the lock test fits `dbState.selectLog` (lock, inTx). Gap: no test that the locked select ANDs `notDeleted()`. | Creates module, service, tests; edits `activity-descriptions.ts`. Nothing later edits them but T6 imports. | Locked select does not say `notDeleted()` (F7). `withActorSource` stated. `refreshWorkspace` stated. | F7, F20. |
| T5 Comment markers and `editComment` | Tests match. `task-context.test.ts` and `author.test.ts` already exist (the "create if missing" is moot). Web `editComment` has no existing test, so "web select order unchanged" has nothing to break; the new `comment-edit.test.ts` pins it. | Moves logic from `app/actions/comment.ts` to the service; wrapper keeps the signature. | `actorCanAccessSpace` used. `refreshWorkspace` via `revalidateTask`. No activity row for an agent edit (F19). | F18, F19. |
| T6 MCP tools | Tests match the table. Two existing exact assertions break when a third bucket is added: `server.test.ts:1867` (`toHaveBeenCalledWith` two checks) and `:2405` (`lastKeys` equals two keys). Plan only lists a new hourly-bucket test. | Edits only `server.ts` and its test; collides with 0.12 T6 (F8). | `SAFE_ERRORS` and `define` flags covered. `whoami` lacks `needsSession` (F14). Hourly cap semantics (F11). | F8, F11, F14, F19. |
| T7 My Tasks section and sidebar | One pure helper test only; view and badge have no automated test. | Creates `lib/my-tasks-waiting.ts`; edits `my-tasks-view.tsx` and `workspace-shell.tsx` (F9). | Primitives and tokens: OK (`text-warning`, existing table markup, `AgentBadge`). `aria-label` replaces the link name (F13). | F9, F12, F13, F16. |
| T8 Docs | No tests; `pnpm docs:check` only checks the README tag block (it has no tool-count coupling). | Modifies `docs/task-model.md`, which exists only after 0.12 T10 (F10). | Lead applies CLAUDE.md block; its target section also exists only after 0.12 T10. | F10. |
| T9 Release | Steps agree with `docs/releasing.md` flow and the project map. No migration assertion present. | Edits `package.json`, `CHANGELOG.md`, README block. | Depends on 0.12 T11. | Clean. |

## 5. Findings

Each finding: severity, tasks, failure scenario, recommended ruling, cost if the ruling is wrong.

### High

#### F1 (High; T2, T6, T8, T9): Ruling 11 reverses the spec on what `notify: false` silences

- Scenario: the spec (outline D6 in the 0.12.0 plan, which this plan names as its spec) says `notify: false` skips only the `task_created` fan-out and "explicit assignees (`task_assigned`) and description mentions are still notified, because they name people on purpose". Ruling 11 silences all three. Both texts cannot ship. Separately, the `create_task` description keeps "assigneeIds ... they are notified" while the new `notify` text says nobody is notified; an agent reading both gets a contradiction.
- Recommended ruling: keep Ruling 11 option (b) and record it in the ledger as a deliberate change to D6. Reason: `task_created` is opt-in and `createSubtask` never sends it, so D6 as written makes the flag a near no-op, and D6 itself names "cover assignees with one more condition" as the likely correction. Fix the copy: change the `create_task` / `create_subtask` description fragment to "assigneeIds (... they are notified unless notify is false)" and say in the `notify` describe that mentions and assignees are included. Add the changelog line under Changed so owners see it.
- Cost if wrong: if the owner wanted assignees told, tasks agents create with `notify: false` assign people with no push or email, and the missed notices cannot be replayed; they still see the task in My Tasks. Reversing is one condition.

#### F2 (High; T3, T8, CLAUDE.md block): list moves change the status without a `to` row, so the owner queue silently loses the card; the stated invariant is false

- Scenario: an agent acting for Rohit moves card X (assigned to nobody) to "Waiting on You": row `to = S1`, agent set, X is in Rohit queue. A teammate then drags X to another list on the web (`moveTask`, or `bulkMoveTasks`). The task gets the same-named status of the new list (`S2`, also role `waiting_on_owner`) and only `task_moved` is logged. Task 3 joins on `meta->>to = task.status_id`: `S1 != S2`, no mover, X is not assigned, so it leaves the queue and the badge with no notice. Ruling 1 says "every status path already writes `activity_log`"; the CLAUDE.md block says "Every status write must keep logging `status_changed` with `to`". Both are false for `moveTask`, `bulkMoveTasks`, create, duplicate and import. Ruling 5 only mentions the `since` fallback after `moveTask`, not the attribution loss.
- Recommended ruling: do not add `status_changed` rows to moves. Completion counts read those rows (`workspace-overview.ts:426`, `space-activity.ts:133`, `agents-overview.ts` `loadDone`), so a move of a done card would count as a new completion. Instead: (1) state in Ruling 5 that a list move ends agent attribution (card stays for human assignees); (2) reword the CLAUDE.md line to "`setTaskStatus` and `bulkUpdateStatus` log `status_changed` with `to`; a list move writes none, so it ends the agent-moved queue entry"; (3) add Task 3 test "a task moved to another list leaves the agent queue unless assigned".
- Cost if wrong: waiting cards disappear after list moves; the real fix then is Ruling 1 option (a) (stored column), as migration 0048, plus a backfill.

#### F3 (High; T2): `MyTask.status.role` is required but `listAgentTasks` builds `MyTask` and is not in Task 2 files

- Scenario: `lib/services/agent-assignment-service.ts:681` types its result as `(MyTask & { working: boolean })[]` and builds `status: { id, name, color, type }` at `:794-802`. Adding a required `role` to `MyTask` fails `pnpm typecheck` there (and in its test fixtures). Task 2 Step 4 runs typecheck, so the task cannot pass as scoped; the worker has to edit a file it does not own.
- Recommended ruling: add `lib/services/agent-assignment-service.ts` and `agent-assignment-service.test.ts` to Task 2 Files; select `listStatus.role` in `listAgentTasks` and map `role`. `list_agent_tasks` output in `server.ts` stays as is (T6 does not need to show it). No in-flight work edits that file (the 0.11.0 worktrees are merged).
- Cost if wrong: Task 2 returns red or with an unreviewed scope change; fix is a second dispatch.

### Medium

#### F4 (Medium; T2, T3, T4, T5, T6): the plan changes four spec rulings; each needs a ledger entry

- Deltas against the outline in the 0.12.0 plan: D3 (a person own manual move no longer counts; spec: "they moved it there, or one of their agents did"), D4 (separate tool `edit_task_description`, count N + 3 instead of N + 2, nothing added to `update_task`), D5 (error text without the final period), D1 (`session.parentAgentId` added), and D6 (F1). The plan says its Rulings replace D1-D6, but the review loop checks code against the spec first, so a reviewer who reads D3 will flag Task 3 as wrong.
- Recommended ruling: accept D1, D3, D4, D5 as the plan has them, and write one ledger line each. Reasons: D3 stops a person who parks a card for a third party from queueing it on themselves (assignees still see it); D4 keeps `update_task` idempotent; D5 matches the existing web string; D1 is additive. Task 3 and Review Focus 3 stay as written.
- Cost if wrong: D3 loosened later is one condition in Task 3 step 7; D4 is additive; D5 and D1 are copy or additive.

#### F5 (Medium; T3, T7): the waiting candidate set is every task in a waiting status, not the actor tasks

- Scenario: step 4 selects all tasks in `waiting_on_owner` statuses across every accessible project; steps 6-7 then filter to the actor in JavaScript. A workspace with a few thousand cards in "Waiting on You" makes every `/api/me/waiting-on-me` call (sidebar poll every 30 s, plus one call per debounced `data_changed` per open browser) read all of them and the mover rows for all of them. The sidebar is on every page, so this cost is global.
- Recommended ruling: push the filter into the candidate SQL. Keep a task when `EXISTS (task_assignee for the actor)` or when the latest `status_changed` row whose `to` equals `status_id` (correlated subquery, `order by created_at desc, id desc limit 1`) has `user_id = actor.userId` and (`agent_id is not null` or `meta->>'source' = 'mcp'`). Then the movers select, `since` and `movedBy` run on the narrowed set. Count uses the same SQL without tags and movers.
- Cost if wrong: slow global polling at scale. The alternative (leave it) is correct for small teams; the fix later is a query rewrite behind the same service interface.

#### F6 (Medium; all parallel tasks): one shared `kanbanica_node_modules` volume for six parallel installs

- Scenario: Global Constraints mount `-v kanbanica_node_modules:/w/node_modules` and run `pnpm install --frozen-lockfile`. Tasks 1, 2, 3, 4, 5 and 7 run in parallel, so six containers install into one volume at once. Earlier 0.12.0 workers used one volume each (`kanbanica-pm6-node-modules`, `kanbanica-pm7_pm7_node_modules`, `kanbanica-pm9-node-modules` exist). Concurrent installs corrupt `node_modules` and produce false red runs.
- Recommended ruling: one volume per task, `-v kanbanica-13t<N>-node-modules:/w/node_modules`; put that in each dispatch brief.
- Cost if wrong: flaky install and test failures that look like code defects and burn review cycles.

#### F7 (Medium; T4, already dispatched): the locked `task` read in `updateTaskDescription` has no `notDeleted()`

- Scenario: the service resolves the task, then in the transaction runs `select description, title from task where id = ? for update`. Between the two a teammate trashes the task. The select still finds the row, the append commits, an activity row and mention notifications go out for a task now in the Trash. CLAUDE.md: "Every read of `task` must AND in `notDeleted()`".
- Recommended ruling: add `notDeleted()` to that select (missing row reads "Task not found") and a test "a task trashed after resolve is refused". Send to the `wt-13-task4` worker.
- Cost if wrong: edits and notifications on trashed tasks; Trash restore then returns text the owner thought was gone.

#### F8 (Medium; T6 vs 0.12.0 T6): text-level collisions on `lib/mcp/server.ts` and `server.test.ts`

- Sequencing is right (T6 starts after 0.12 T6 merges). Remaining risks: (1) the plan calls its descriptions "exact", but `list_my_tasks` at base ends "When nextCursor is not null, call again with cursor set to it to get the next page." and the plan replaces the whole text; 0.12.0 F20 also rewrites create_task and create_list sentences. A verbatim paste can drop 0.12 wording. (2) The 0.12 tool-count test is named "tool count is N + 7 (33 in 0.11.0, 40 in 0.12.0)"; T6 adds a second count test instead of editing it. (3) Two exact assertions break when `mcp:create-hour` joins `writeBlocked`: `server.test.ts:1867` and `:2405` (`lastKeys`). (4) `commentView` is module-level (F19). (5) The test mock list needs `listWaitingOnMe`, `updateTaskDescription`, `editComment` and `resolveCommentContext`.
- Recommended ruling: brief T6 as "edit the merged 0.12 text, do not paste": keep `type` and 0.12 sentences, append the 0.13 clauses; update the one count test to 43 and keep the "33 / 40" history in its name; update the two exact rate-limit assertions; cut the T6 branch from the tip after 0.12 T6 merges.
- Cost if wrong: a silent loss of 0.12 tool wording, caught only by a reviewer reading diffs.

#### F9 (Medium; T7 vs 0.12.0 T9): `components/workspace/workspace-shell.tsx` edited by both

- Scenario: `wt-pm-task9` already adds a `copySources` `useMemo` (worktree line 249) and passes it to `CreateSpaceModal` and `CreateListModal` (lines 433, 441). Task 7 adds an SWR hook right after the notifications SWR (base lines 231-236) and edits the nav array. The hooks sit about 15 lines apart, so the merge likely conflicts at the hook; the nav-array hunk is far away and merges.
- Recommended ruling: T7 builds the helper and `my-tasks-view.tsx` first and edits `workspace-shell.tsx` last, rebased on the 0.12 T9 merge; or place the new hook below the `copySources` block. Ruling 13 already lets T7 start before 0.12 T9 lands, so say this in the T7 brief.
- Cost if wrong: a manual conflict resolution; typecheck catches a dropped hunk.

#### F10 (Medium; T8): hidden dependency on 0.12.0 Task 10, and two docs it leaves stale

- `docs/task-model.md` does not exist yet (0.12 T10 creates it), nor docs/mcp.md section 15, nor the CLAUDE.md "Card Type, Refs, Links and Status Roles" section that the T8 block inserts into. The order table lists T8 as depending on 6 and 7 only.
- T8 does not update `docs/mcp.md` section 11.4 (the rate-limit table: add `mcp:create-hour:<userId>`, 300 per hour) nor the "Rate limits" paragraph near line 591 ("count against `mcp:create` (30 a minute)"). CLAUDE.md "### My Tasks (global)" is not extended for the Waiting section and badge.
- Recommended ruling: add "0.12.0 Task 10" to T8 dependencies; add the section 11.4 row and a one-line CLAUDE.md "My Tasks (global)" addition to T8 content (lead applies the CLAUDE.md lines).
- Cost if wrong: T8 invents files or documents a count that is off; `pnpm docs:check` does not catch it.

#### F11 (Medium; T6, T8): hourly create cap counts rejected calls and is tight for bulk planning

- `consumeRateLimits` increments every bucket in the call, even when another bucket refuses, and rejected calls count. A client that retries after a per-minute refusal spends hourly budget without creating anything. Then 300 creates per hour (spec D6 value) stalls a legitimate plan import: an epic with 100 cards and 4 subtasks each is 500 creates, and the refusal can say "try again in" up to 3600 seconds. The cap also covers `create_project`, `create_list` and `create_status`.
- Recommended ruling: keep 300 (the spec fixes it), and write both facts (rejected calls count; the cap covers all five create tools) into `docs/mcp.md` section 11.4 and the user guide so agents batch and back off. Make `CREATE_LIMIT_PER_HOUR` a named constant (the plan does) so changing it is one line.
- Cost if wrong: bulk work stalls for up to an hour; relaxing is a constant change.

#### F12 (Medium; T7): refetch flashes the skeleton and drops group state; the view never refreshes for other workspaces

- `fetchTasks` sets `loading = true` and the table is replaced by the skeleton (`my-tasks-view.tsx`, `loading` branch). Wiring it to `useRealtimeRefetch` shows the skeleton on every mutation anyone makes in the open workspace and unmounts `TaskGroup`, so collapsed groups reopen. Realtime events are per current workspace while My Tasks is cross-workspace; only the sidebar badge polls every 30 s, so the manual check "the section shows it within 30 s (or live)" holds only for the current workspace.
- Recommended ruling: refetch silently (set `loading` only for the first load, keep previous data on later loads, key `TaskGroup` by group key so collapse state survives), and reword the manual check: "live for the open workspace; other workspaces after reload or a visit".
- Cost if wrong: visible flicker and lost UI state on every change; cheap to fix after.

#### F13 (Medium; T7): `aria-label` on the sidebar link removes its name

- The plan puts `aria-label` and `title` `"{n} waiting on you"` on the whole `<Link>`. `aria-label` replaces the accessible name, so a screen reader announces "3 waiting on you" instead of "My Tasks" (WCAG 2.5.3, label in name).
- Recommended ruling: keep the visible "My Tasks" in the name. Put `title="{n} waiting on you"` on the badge and add an `sr-only` text `"{n} waiting on you"` inside the link, or set `aria-label="My Tasks, {n} waiting on you"`. The exact copy `"{n} waiting on you"` stays.
- Cost if wrong: assistive-technology users lose the main nav label; a one-line fix.

### Low

#### F14 (Low; T6): `whoami` should be `needsSession: true`

- `define` already refuses session-dependent reads with `SESSION_ATTACH_ERROR` when a verified connection id could not get a session (`list_agent_tasks` uses `needsSession: true`, `server.ts:743`). Without it, `whoami` answers `session: null` in exactly that failure and the agent concludes it has no session, then comments under the token own identity or reports wrong `isMe` expectations.
- Ruling: set `needsSession: true` on `whoami`; add one test. Cost if wrong: a misleading identity answer in a rare failure.

#### F15 (Low; T3): the shared db mock cannot run `selectDistinctOn`

- `test/authz-mock.ts` `db` has `select, insert, update, delete, execute, transaction`; its select chain has no `selectDistinctOn`. The Task 3 tests that feed the movers select through the queue throw "selectDistinctOn is not a function". The plan does not list `test/authz-mock.ts` in any task file ownership, and Tasks 2-5 run in parallel.
- Ruling: Task 3 owns an additive change to `test/authz-mock.ts` (a `selectDistinctOn` that returns the same chain and logs a select call), or its test file declares a local db mock. Prefer the additive shared change and list the file under Task 3. Cost if wrong: a task-local rework of the test setup.

#### F16 (Low; T7): interface gaps the plan does not close

- `TaskRow` has no sub-line prop and `Group` carries only `MyTask[]` (fact 7). The plan says "each row is `TaskRow` with a muted sub-line" but not how waiting data reaches the row, nor whether the sub-line replaces or sits under the existing workspace > project > list breadcrumb.
- `splitWaitingFirst<T>(waiting: T[], tasks: T[])` forces one `T`; with `WaitingTask[]` and `MyTask[]` TypeScript picks `MyTask` and the `waiting` field is lost on the way out.
- `taskNav` is built from `groups`, so the waiting group must be inside `groups` for Prev/Next; the empty state and the header count (`tasks.length`) must use the union of waiting and assigned tasks ("distinct total").
- Ruling: add an optional `subLine?: React.ReactNode` to `TaskRow`, keep the breadcrumb, and put the sub-line under it; give `Group` an optional `renderSubLine?: (task) => ReactNode`; sign the helper `splitWaitingFirst<W extends { id: string }, T extends { id: string }>(waiting: W[], tasks: T[]): { waiting: W[]; rest: T[] }`; waiting group goes into `groups`. Cost if wrong: local rework inside one file.

#### F17 (Low; T2, T3): queue edge cases to write down

- A card created straight into a waiting status (`create_task` with a `statusId`), a duplicate, a CSV import and a status role edit (`update_status`) produce no `status_changed` row and no `waiting_on_you` notice. An agent-created waiting card reaches the owner only as an assignee.
- `since` falls back to `task.updated_at`, which any edit, assignee or tag change, or Trash restore bumps. "Waiting since" then reads too recent for rows without a mover, and the (since, id) cursor can skip or repeat a row between pages.
- T2 tests do not cover a session actor title (`<session> (agent for <owner>) is waiting on you: ...`).
- Ruling: accept all, document them in Ruling 5 and `docs/agents.md` ("an agent that creates a card directly in Waiting on You is not queued; move it with `set_task_status`"), and add the session-title test. Cost if wrong: an agent-created waiting card is invisible to a non-assignee owner; the fix is the stored column (Ruling 1 option a).

#### F18 (Low; T5): web edit result is ignored; `body` is loaded for four other callers

- `components/task/task-activity-feed.tsx:893` calls `await editComment(...)` and drops the result, so the new "Comment not found" for a deleted comment, or any service error, is silent. Out of T5 file list.
- `resolveCommentContext` now also reads the `body` json for `deleteComment`, `resolveComment`, `unresolveComment` and the reaction actions (`comment.ts:223 :315 :375 :418`), which never need it.
- Ruling: accept the extra column (a new select would break the "web select order unchanged" promise); add a one-line toast on `res.error` at the call site in a follow-up. Cost if wrong: a few extra kilobytes per comment action.

#### F19 (Low; T5, T6): MCP viewer plumbing and audit trail

- `commentAuthor(c)` and `commentView(c)` are module functions with no `actor` (`server.ts:378`, `:401`); `commentView` recurses into replies. T6 must pass a `viewer` argument through both and every caller (`get_task`). Plan text "spreads `commentMarkers(...)` ... actor.userId" reads as if `actor` were in scope.
- An agent edit leaves no activity row and no previous text (no snapshot); `comment_edited` exists in `ActivityEventType` but is never written. Ruling 4 chooses no row on purpose. Accept; note in `docs/agents.md` that the web "edited" mark is the only trace. Cost if wrong: no audit of agent edits; adding a `comment_edited` row with `withActorSource` is one call.

#### F20 (Low; T4): details the service text leaves open

- The web editor stores `description` as a JSON string, MCP writes an object. `asDoc` handles both, but "identical result writes nothing" must compare the parsed stored doc to the merged doc, not the raw column value.
- The service rejects only an empty heading key; the 200-character bound lives in the MCP zod schema, while `SECTION_HEADING_ERROR` says "1 to 200". Enforce the bound in the service too.
- A "created" section on a document that is one empty paragraph should replace that paragraph like whole-document append; the plan states it for append only.
- `updateTask` (full replace) takes no row lock, so it still wins over a concurrent append; the web editor can also save a stale copy. The lock protects `edit_task_description` calls from each other only.
- Ruling: state these four points in the T4 brief (and the CLAUDE.md block says "merge under the lock", not "all description writes are locked"). Cost if wrong: surprising no-op or lost text in rare races.

## 6. Ruled item

#### R1: commit attribution (Global Constraints, last bullet)

- The plan says "Commits end with the session attribution line". The owner overrides this: commits carry no attribution line (no `Co-Authored-By`). Ruling: strike the sentence in every dispatch brief and tell reviewers to reject a commit that carries one. Cost if wrong: none to the code; a commit amend if one slips in.

## 7. CLAUDE.md binding rules, rule by rule

| Rule | Where the plan touches it | Result |
|---|---|---|
| Services take an `Actor`; tools and actions only call services | T2-T5 services; T3 web action and route are thin; T6 tools call services | Clean. |
| Access only through `actor*` wrappers and `authorizeWithGate` | T3 `actorAccessibleSpaceIds`, T4 `actorRequireEditAccess`, T5 `actorCanAccessSpace`; locations from `resolveTaskContext` / `resolveCommentContext` | Clean. |
| Every `task` read ANDs `notDeleted()` | T3 candidates yes; T3 movers join `task` on ids already filtered (say so); T4 locked select no (F7) | F7. |
| Every mutation calls `refreshWorkspace` | T2 existing `revalidateTask`; T4 explicit; T5 `revalidateTask`; T3 is a read | Clean. |
| Non-web `writeActivityLog` uses `withActorSource` | T4 stated; T2 existing; T5 writes no row | Clean (F19 note). |
| `createNotifications` is the single entry | T1 option inside it; T2 uses it and `createBulkNotifications` | Clean. `createBulkNotifications` has no `includeActorUser`; web-only so not needed. |
| Notification defaults only through the `*DefaultFor()` helpers; no migration for a new trigger | T1 edits `types.ts`; text column | Clean. |
| Title copy says "Project", never "Space" | T2 titles name no space | Clean. |
| UI: `components/ui/` primitives, daisyUI tokens, `rounded-xl` surfaces, `lint:tokens` | T7 reuses the existing table, `AgentBadge`, `text-warning` | Clean apart from F13 (a11y). |
| API routes: session first, 401, `{ error }` | T3 route 401 with `{ error: "Unauthorized" }` | Clean. |
| Task capacity and member gates | No task or seat added by 0.13.0 | n/a. |
| Real-time: sidebar and view refresh on `data_changed` | T7 uses `useRealtimeRefetch` | F12. |
| Bug docs pair | No bug fix in scope; the web comment-edit change is a behavior change, listed under Changed in T9 | Clean. |

## 8. Checked and clean

- Trigger plumbing (T1): count 7 to 8, labels, Inbox filter, preferences API, click target.
- `createTask` / `createSubtask` notification call sites match Ruling 11 (task_assigned, task_created via `spaceRecipientUserIds`, mention_description; `createSubtask` sends no `task_created`).
- Web select-order promise for T2 (`role` added to existing selects; conditional selects after the watcher select) and T5 (web `editComment` has no existing test; mention diff needs no new select because the old body now rides on `resolveCommentContext`).
- `drizzle-orm` 0.45.4 `selectDistinctOn`; `HourglassMediumIcon`; `useRealtimeRefetch`; `activity_log.meta` is `json`; hourly rate-limit rows are not cleaned early.
- `markdownToTiptap("")` in description mode gives an empty doc (section clear works).
- Pair T6 with T7: parallel-safe; T7 and 0.12.0 T7/T8: no shared file.
- Release flow in T9 matches `docs/releasing.md` (version bump, `## [X.Y.Z]` heading, `pnpm docs:sync`, CI then `release.yml`).

## 9. Rulings to record in the ledger

| Finding | Ruling |
|---|---|
| F1 | Keep Ruling 11 (b); fix create tool copy; add changelog line; record as change to D6. |
| F2 | No rows on list moves; document attribution loss; reword CLAUDE.md invariant; add test. |
| F3 | Add `agent-assignment-service.ts` (+ test) to Task 2. |
| F4 | Accept D1, D3, D4, D5 deltas; one ledger line each. |
| F5 | Filter to the actor in SQL (assignee EXISTS or latest-mover subquery). |
| F6 | One node_modules volume per task. |
| F7 | `notDeleted()` on the locked select; test; tell the Task 4 worker. |
| F8 | Brief T6 as edit-the-merged-text; update count and two exact assertions. |
| F9 | T7 edits `workspace-shell.tsx` last, after rebasing on 0.12 T9. |
| F10 | T8 depends on 0.12 T10; add section 11.4 row and CLAUDE.md My Tasks line. |
| F11 | Keep 300 per hour; document that rejected calls count. |
| F12 | Silent refetch; keep group state; reword manual check. |
| F13 | Keep "My Tasks" in the link name; badge carries the count text. |
| F14-F20 | As written in each finding. |
| R1 | No attribution lines in commits. |

