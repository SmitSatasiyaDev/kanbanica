# Pre-flight scan: 0.12.0 PM features plan

Plan: `.superpowers/plans/2026-12-05-pm-features.md` (Tasks 1-11, plus the 0.13.0 / 0.14.0 outlines where 0.12.0 could box them in).
Method: `anthology-superpowers` subagent-driven-development, `references/preflight.md`. Read-only review; this file is the only thing written.
Checked against:
- 0.10.0 final fix wave, branch `worktree-agent-a241075f64465abdb`, tip `df1ba45` (plus uncommitted edits in the worktree: `lib/services/status-service.ts` lockList archived check, `docs/mcp.md`). Status service read in full.
- 0.11.0, branch `feat/agents-view-and-sessions`, tip `0fc2a4b` (Tasks 1-7 merged, Task 4 merged as `0fc2a4b`; Tasks 8 and 9 in flight; final wave pending). Migration `0045_agents_view_and_sessions` present. `lib/services/agent-assignment-service.ts`, `db/schema/agent.ts`, `lib/mcp/server.ts` read.
- `CLAUDE.md` binding rules.

Verified facts that drive several findings:
- `feat/agents-view-and-sessions` does NOT contain the 0.10.0 final wave. Merge base of the two branches is `ec04b8e`; `git branch --contains df1ba45` lists only `feat/agents-as-authors` and the 0.10.0 worktree. The 0.12.0 base ("tip of `feat/agents-view-and-sessions`") therefore has the old `status-service.ts` (no `reorderStatuses`, no `position`, no `defaultPosition`, `lockList` returns a boolean) and 26 + 6 = 32 MCP tools. Once 0.10.0 is merged in, the count is 33 and 0.12.0 ends at 40.
- Newest migration on the 0.11.0 branch is `0045_agents_view_and_sessions.sql` (journal idx 45) and it opens with `SET LOCAL lock_timeout = '5s'`. The 0.10.0 branch has no migration after 0044. So 0046 is correct.
- `task_agent_assignee`, `loadAgentAssigneesByTask` (returns `AgentAssigneeView` with `agentId`, `working.live`), `actorAgentId` (session first), `insertSelfAssignment`, `listAgentTasks` (cursor kind `agent_tasks`) all exist as the plan describes. `SESSION_UNAVAILABLE_ERROR` currently lives in `lib/agent-sessions.ts` (server-only); the 0.11.0 ledger lists a final-wave item to move it to `lib/agent-limits.ts`.

---

## 1. Findings, by severity

Totals: 2 High, 11 Medium, 14 Low (27).

Each finding: where, failure scenario, recommended ruling, cost if the ruling is wrong.

### High

**F1. `update_status` "Pass at least one" message drops `position` (Task 6; conflicts with 0.10.0).**
- Plan text (Task 6, `update_status`): the message "becomes `Pass at least one of name, color, type, dashboardCategory or role.`". The 0.10.0 branch has `"Pass at least one of name, color, type, dashboardCategory or position."` (`lib/mcp/server.ts:1680`) and the guard at lines 1672-1678 tests `position === undefined`.
- Failure: an implementer following the plan verbatim rewrites the guard and message without `position`. A position-only `update_status` call then returns "Pass at least one..." and the 0.10.0 `position` feature regresses. The 0.10.0 server test asserting the old message fails and gets "fixed" the wrong way.
- Ruling: change the plan's exact copy to `"Pass at least one of name, color, type, dashboardCategory, position or role."` and say the guard checks all six fields (`name`, `color`, `type`, `dashboardCategory`, `position`, `role`). Add a test: "update_status with only position still works".
- Cost if wrong: a shipped regression of a feature the owner asked for in 0.10.0; one-line fix, but the owner's agents would see the error first.

**F2. Ruling 7 (landing status) is only implemented server-side; the web client and CSV import pick "first OPEN" on their own (Tasks 3, 7, 9).**
- Where: `list-view.tsx:2325-2328` (`defaultOpenStatusId = statuses.find(type === "OPEN")` feeds every quick-add), `board-view.tsx:667` and `:738` (reopen target is first OPEN), `components/task/create-task-modal.tsx:116-117` (`defaultStatusId ?? initialStatuses[0]`), `lib/import-export/validate-row.ts:105-109` `resolveDefaultStatus` (first OPEN, used when the Status cell is blank), Sprint create paths. All send an explicit `statusId`, so `landingStatusId` is never reached.
- Failure: in a Full workflow list, "Plans" (first OPEN) wins on every web quick-add, modal create and CSV import. Task 9's own manual check ("a quick-created task lands in Todo") fails, and Ruling 7 ("applies to ... the web create paths") is not true.
- Ruling: add a pure, client-safe `pickLandingStatus(statuses: { id; type; role; orderIndex }[])` and `pickDoneStatus` to `lib/status-templates.ts` (Task 1). Use them in `landingStatusId` tests as the reference behavior, and in Task 7 (create-task-modal, list-view `defaultOpenStatusId`, board-view reopen target), Task 3 (`validate-row.ts` `resolveDefaultStatus`) and the Sprint create path. Roles must reach those components: see F8. Reopen targets may stay "first OPEN" if the owner prefers; state which.
- Cost if wrong: every UI-created task lands in the idea stage on the owner's own board; users move each card by hand. No data damage.

### Medium

**F3. Base branch and ordering gates are incomplete (Ruling 20, Task 1, Task 6, Tasks 7-8).**
- Facts: see "Verified facts". `feat/agents-view-and-sessions` lacks the 0.10.0 final wave; 0.11.0 Task 8 (UI chips in list rows, board cards, detail panel) and its final wave are still open, in the same files as 0.12.0 Tasks 7 and 8.
- Failure: Task 1 and Task 2 are written against the 0.10.0 `status-service.ts`; branching from the 0.11.0 tip hands them the old file, and the first merge is a large conflict. Tasks 7-8 started early collide with 0.11.0 Task 8 in `task-list-row.tsx`, `list-view.tsx`, `board-view.tsx`, `task-detail-panel.tsx`, `task-detail-page.tsx`.
- Ruling: (a) Ruling 20 gains: "Base = `feat/agents-view-and-sessions` after `worktree-agent-a241075f64465abdb` is merged into it (ledger already says so)." (b) Tasks 1-6 may start once that merge is done; Tasks 7-9 wait for 0.11.0 Task 8 and its final wave. (c) Tool count is read from the merged base: 33 now, so 40 after 0.12.0. (d) `SESSION_UNAVAILABLE_ERROR`: import it from wherever the merged base exports it (`grep` first; the final wave moves it to `lib/agent-limits.ts`).
- Cost if wrong: avoidable merge conflicts and a rebase of Task 2 on top of a rewritten service. No data risk.

**F4. Adding a required `type` to `MyTask` breaks the 0.11.0 `listAgentTasks` (Task 3, Task 6).**
- Where: `lib/services/agent-assignment-service.ts:750` builds `MyTask & { working }` as an object literal. Task 3 makes `MyTask.type` required, so `pnpm typecheck` fails in a file no task owns. `list_agent_tasks` (MCP) is also missing from Ruling 16's list of outputs that carry `type`.
- Ruling: add `lib/services/agent-assignment-service.ts` (+ test) to Task 3's files; select `task.type` in `listAgentTasks`; add `type` to the `list_agent_tasks` items in Task 6 and to Ruling 16's list.
- Cost if wrong: a failed typecheck at Task 3 review (cheap), or an agent whose `list_agent_tasks` shows no type (minor).

**F5. The "ref stays unique through moves" invariant has holes (Task 3, Ruling 11).**
- (a) `bulkUpdateStatus` (`app/actions/task.ts:1185-1186`) sets `listId: statusRow.listId`. The Sprint view calls it with a status of another list (`components/sprint/sprint-list-view.tsx:872`), so it changes `task.list_id`. A ref clash surfaces as a raw 23505. The plan's own CLAUDE.md block says "Every path that changes `task.list_id` ... must keep this", yet Task 3 lists only `moveTask` and `bulkMoveTasks`.
- (b) `bulkMoveTasks` pre-check "excluding the moved tasks" misses two moved tasks from different lists with the same ref going to one target list: the second update hits the unique index. The per-task `update(task)` calls (`task.ts:1544`) are not in a transaction, so the batch is partly moved ("refuses the whole batch" is only true for the pre-check).
- (c) `moveTask` has a check-then-update race that also ends in a raw 23505.
- (d) `create_subtask` with a ref held by a task that is not a subtask of the same parent silently returns that other task.
- Ruling: (a) in `bulkUpdateStatus`, when a moved task has a ref and the status's list differs from the task's, run the same target-list check and refuse the call with `EXTERNAL_REF_TAKEN_ERROR`. (b) Detect duplicate refs within the moved set and refuse; run the moves in one transaction and map 23505 to the same error. (c) Map 23505 in `moveTask` through `isExternalRefConflict`. (d) For `createSubtask`, a ref hit whose `parentTaskId` differs from the requested parent returns `EXTERNAL_REF_TAKEN_ERROR` instead of `created: false`. Implement `isExternalRefConflict` by walking `.cause` as `lib/agents.ts` `isNameConflict` does (drizzle wraps driver errors). Add the tests.
- Cost if wrong: users see a generic server error on a Sprint drag or a bulk move; a half-moved batch. The index still protects the data.

**F6. `list_tasks` defaults hide the task being looked up (Task 5, Task 6, Ruling 15).**
- Step 4: `statusRoles` is ANDed with the default type filter (OPEN, ACTIVE). `statusRoles: ["done"]` or `["cancelled"]` without `statusTypes` therefore returns nothing. The tool description also promises "find duplicates by externalRef", but the defaults (top-level only, OPEN/ACTIVE only, no archived) exclude closed tasks and subtasks, which is exactly where a duplicate ref lives after a retry.
- Ruling: when `statusRoles` is given, skip the default type filter (types derive from roles). When `externalRef` is given, default `includeSubtasks` to true and the status filter to all types (still no archived unless asked). Update the tool description and add two tests.
- Cost if wrong: agents conclude "no such task" and create duplicates; the idempotent `create_task` ref check still catches the exact-ref case.

**F7. Onboarding creates statuses with no roles (Task 1, Task 2).**
- `app/actions/onboarding.ts:27-56` defines its own `DEFAULT_STATUSES` (own colors, `orderIndex` 0..3) and inserts them at `:236-241`. Neither Task 1 nor Task 2 touches it, so every newly onboarded workspace gets a first project with `role = null` statuses, and Task 1's acceptance ("new lists' statuses carry roles") is false for this path. The migration backfill covers only existing rows.
- Ruling: add `app/actions/onboarding.ts` to Task 2 and add the `role` field to its seed array (keep its colors; roles todo, in_progress, in_review, done). Add one assertion to an onboarding test, or to `space-create.test.ts`'s sibling if no onboarding test exists.
- Cost if wrong: new workspaces behave like "no roles" lists (same as today), but every later role consumer (waiting queue, mark_duplicate) has to cope with unlabeled boards until an admin edits them.

**F8. Roles never reach the client (Task 2, Task 9).**
- The role Select (Task 9) needs `role` in: `getListStatuses` (`app/actions/list.ts`, explicit return type, no role), `app/(app)/.../list/[listId]/settings/statuses/page.tsx` (explicit column select), `ListStatusesSettings`'s `Status` interface, `ManageStatusesDialog` (uses `getListStatuses`), the list page loader's statuses (needed for F2), the Sprint view statuses. Task 2 owns `list.ts` but names only four functions; Task 9 owns components only.
- Ruling: Task 2 adds `role` to `getListStatuses`' type and the statuses settings page select; Task 9 adds it to `Status`/`ListStatusesSettingsProps` and the loaders it consumes. List these files explicitly.
- Cost if wrong: Task 9 compiles but shows "None" for every row, and saving a type change appears to clear roles that were never loaded.

**F9. Migration 0046 lock behavior is understated (Ruling 19, Task 1 step 3).**
- Ruling 19 says "a short write lock on `task` while three indexes build". The migration runner applies all pending migrations in one transaction (reference note `migration-lock-model`). Drizzle-kit normally emits `ALTER TABLE "task" ADD CONSTRAINT "task_type_check" CHECK (...)` (full-table validation, ACCESS EXCLUSIVE) ahead of the `CREATE INDEX` statements (0.11.0 Task 1 hand-reordered 0045 for the same reason, commit `a8dc0b6`). That lock is held through the three non-concurrent index builds and the whole run, including 0045 when a 0.10.0 database jumps to 0.12.0. 0045's `SET LOCAL lock_timeout = '5s'` also applies to 0046 in that run, which fails fast if the old app holds a conflicting lock.
- Ruling: hand-order 0046 so the three `CREATE INDEX` statements on `task` run first, then the `ADD COLUMN` / `ADD CONSTRAINT` statements, then the new tables, then the four (see F10: more) backfill updates. Add a migration-test assertion that every `CREATE INDEX ... "task"` precedes `ALTER TABLE "task"`. State lock duration as "whole-file time" in Ruling 19 and add to the changelog upgrade note: run with the app stopped, or accept a fail-fast error and retry.
- Cost if wrong: a 5 s lock-timeout failure on a busy instance (safe, retry) or a longer write stall on a large task table.

**F10. Backfill scope and Ruling 10's claim are wrong for the owner's own boards (Task 1, Ruling 10).**
- Ruling 10: "Behavior only changes where the role differs from first OPEN / first CLOSED, which can't happen for these four names in default order." It can: a list with any OPEN status ahead of "Todo" (for example "Plans" or "Backlog") now lands new tasks in Todo; a list with an earlier CLOSED status ahead of "Done" now completes into Done. That is the intended fix, but it contradicts Ruling 7's "Lists without roles behave exactly as today" for lists that did get a backfilled role.
- The owner's production board already has the nine template names (ledger: Plans, Todo, On Hold, In Progress, In Review, Waiting on You, Blocked, Done, Cancelled). The four-name backfill gives it only `todo`, `in_progress`, `done`; `backlog`, `on_hold`, `in_review`, `waiting_on_owner`, `blocked`, `cancelled` stay null, so 0.13.0's waiting queue and 0.14.0's `mark_duplicate` ("This list has no Cancelled status") do nothing on that board until someone sets roles by hand.
- Ruling: extend the backfill to the template's names by exact name and type (case-sensitive): Plans/OPEN to backlog, On Hold/OPEN to on_hold, In Review/ACTIVE to in_review, Waiting on You/ACTIVE to waiting_on_owner, Blocked/ACTIVE to blocked, Cancelled/CLOSED to cancelled, plus the existing four (ten updates). Update the migration test ("exactly ten"). Rewrite Ruling 10's last sentence to say the landing and completion status can change on boards where an unrelated status precedes the role, and add a line to the changelog upgrade notes.
- Cost if wrong: a wrongly assigned role on a board that reused a template name for another purpose; one dropdown change in list settings.

**F11. Link indicators ignore Trash and project visibility (Task 4 `loadLinkSummaries`, Task 8).**
- Ruling 14 hides unreadable link targets on `get_task` and the detail view, but `loadLinkSummaries` (three grouped selects) has no `notDeleted()` and no access filter. Counts include trashed tasks and tasks in projects the viewer can't open, and `duplicateOfNumber` ("Duplicate of #N") reveals the number of a task in a private project. CLAUDE.md requires `notDeleted()` on every task read.
- Ruling: join `task` on the other end with `notDeleted()` and restrict to the viewer's accessible space ids (the List page already has `getAccessibleSpaceIds` for the viewer); when the original is hidden, show "Duplicate" without the number. Add the two tests.
- Cost if wrong: a stale count, plus a small existence leak (a task number) for private projects.

**F12. External links: no canonical URL and no `external_id` (Ruling 12, boxes in 0.14.0 E13).**
- `url = new URL(raw).toString()` keeps query, fragment and trailing slash, so `.../pull/7`, `.../pull/7/`, `.../pull/7/files` and `.../pull/7#issuecomment-1` become four rows (the upsert key is `(task_id, url)`). 0.14.0 then adds `external_id` "nullable" and upserts webhooks by `external_id`: every manually added PR link has `external_id = null`, so the first webhook creates a duplicate. 0.14.0 would need a data backfill the outline does not mention.
- Ruling: (a) `parseExternalUrl` canonicalizes recognized GitHub/GitLab pull request, commit and branch URLs (drop query, fragment, trailing slash and `/files`, `/commits`, `/checks` suffixes). (b) Add `external_id text null` to `task_external_link` now, set from the parse (`owner/repo#12`, `owner/repo@sha`, `owner/repo:branch`, `group/proj!7`), with a non-unique index (`workspace_id`, `provider`, `external_id`). 0.14.0 keeps its logic and no backfill is needed. Update Ruling 12's last line.
- Cost if wrong: duplicate PR rows once webhooks ship, or a 0.14.0 migration that re-parses every URL.

**F13. Status service integration details missed (Task 2 against the 0.10.0 service).**
- `validStatusValues` (0.10.0 enum guard, `status-service.ts:162-172`) knows only type and category. A role outside `STATUS_ROLES` from a crafted web call then gets a misleading "need a CLOSED status" message from `roleFitsType`, or reaches the CHECK. Review Focus 4 promises never a database CHECK error.
- `currentStatusType` (`:179-190`) returns a bare `StatusType`; the plan extends it to `{ type, role }`. Existing 0.10.0 fixtures queue `[{ type }]`, so `role` is `undefined`; code must treat `undefined` as null (not as "has a role that doesn't fit").
- `statusColumns`, `statusView` (`server.ts:298`) and the `reorder_statuses` result mapper (`server.ts:1716-1724`, picks `id, name, type, color, dashboardCategory` by hand) all need `role`. Task 6 names `statusView`, `list_statuses`, `list_task_statuses` but not `reorder_statuses`.
- Ruling: add `role` to `validStatusValues` (return `INVALID_STATUS_VALUE_ERROR`), read `role ?? null` under the lock, add `role` to `statusColumns` and to the `reorder_statuses` output, and add a test for each. Verified no conflict on placement: a role is bound to the type by CHECK, so role never changes the type-group placement (`defaultPosition`) or `position`, and `landingStatusId` / `doneStatusId` order by `order_index`, so interleaved boards (possible through `reorder_statuses` and `position`) resolve correctly.
- Cost if wrong: confusing or generic errors for out-of-range roles; an MCP client of `reorder_statuses` sees no roles.

### Low

**F14. Task 3 file list misses the Trash action and its test (Task 3).**
- `restoreTasks` changes its return type from `string[]` to `{ restored, clearedRefs }`. The one caller is `app/actions/trash.ts:165`; `app/actions/trash.test.ts:31` mocks `restoreTasks` to return an array. Neither file is in Task 3's list or in the "Task 3 owns" file set. The restore SQL is written with `ANY($ids)`; drizzle's `sql` template with a postgres-js array parameter does not bind as an array, so use `inArray` or `sql.join`. `docs/trash.md` (the Trash spec named in CLAUDE.md) is not in Task 10.
- Ruling: add `app/actions/trash.ts`, `app/actions/trash.test.ts` to Task 3, `docs/trash.md` to Task 10; note the array binding.
- Cost if wrong: typecheck and test failures caught at review.

**F15. `bulkMoveTasks` fallback is in memory, not a select (Task 3).**
- `app/actions/task.ts:1493-1494` computes `firstOpen` from the already-fetched `targetStatuses`. The plan says to "replace the first OPEN fallback with `landingStatusId`", which adds a select and shifts the queue that `task-bulk-scope.test.ts` ("must pass unchanged") feeds.
- Ruling: use the pure `pickLandingStatus` (F2) on the fetched rows, adding `role` to that existing select's columns; no new select. Keep `landingStatusId` for `moveTask`, where it replaces one or two selects with one.
- Cost if wrong: a failing "unchanged" test; trivial.

**F16. `loadTaskDetail` links: unconditional selects and duplicate blocker queries (Task 4).**
- Global Constraints require new selects to "run only when new input is present" for web actors; `loadTaskLinks` always runs, and it re-selects blockers and blocked tasks that `loadTaskDetail` already loads (`task-service.ts:690-731`).
- Ruling: state the exception in Global Constraints (Task 4's own test already pins "after all existing selects"), and build `links.blockedBy` / `links.blocks` from the rows already loaded (filter by the viewer's accessible ids in memory). Saves two queries per detail load.
- Cost if wrong: two extra queries per task open; two code paths that must agree.

**F17. Link refresh does not reach the other task's open view (Global Constraints, Task 4).**
- "A link refreshes both tasks' paths" but `refreshWorkspace(ws, paths, { taskId })` carries one task id; the realtime client ignores changes whose `taskId` differs from the open task (`components/realtime/realtime-provider.tsx`), so the second task's open detail stays stale.
- Ruling: for a link write, call `refreshWorkspace` once per task (paths deduped), or omit the meta.
- Cost if wrong: another user's open panel shows a missing link until reload.

**F18. `relates_to` normalization lives only in app code, and two tasks implement it (Tasks 1, 2, 4).**
- `task_link_unique` stops identical rows, not mirrored ones. `duplicateList` (Task 2) and `linkTasks` (Task 4) each normalize; one slip stores `(B,A)` next to `(A,B)`.
- Ruling: add `normalizeRelatedPair(a, b)` to `lib/task-links.ts` (Task 1) and use it in both; add `CHECK (kind <> 'relates_to' OR task_id < target_task_id)` (ids are cuid, lowercase alphanumeric, so JS and Postgres string order agree; add `COLLATE "C"` to be exact).
- Cost if wrong: duplicate related rows in the UI.

**F19. Parallelism and test-harness notes (Order table).**
- Tasks 3 and 4 both edit `lib/services/task-service.ts` and `task-service.test.ts` while the table says they run in parallel; the plan relies on "rebase on Task 3". Task 4 moves `wouldCreateCycle` out of `app/actions/task-dependency.ts` into the large `task-link-service` module; `task-dependency-scope.test.ts` ("must pass unchanged") then loads a much bigger import graph. Task 2 creates `list-duplicate.test.ts` although 0.10.0 already has `app/actions/list-duplicate-limit.test.ts` with a queue-based harness for `duplicateList`.
- Ruling: run Task 4 after Task 3 (or after its `task-service.ts` hunk merges); put `wouldCreateCycle` in a tiny `lib/task-dependency-cycle.ts`; extend `list-duplicate-limit.test.ts`'s harness instead of a second one.
- Cost if wrong: merge conflicts and a flaky scope test.

**F20. Stale tool text and weak annotation coverage (Task 6).**
- `create_task` description says "default is the list's first open status" (current text, `server.ts` create_task); Task 6 only appends. `create_list` says "It starts with the statuses Todo, In Progress, Review and Done"; only `create_project`'s sentence is replaced. The new tools have no annotation test (readOnly / idempotent), though the base test is "tool count is N, with the right annotations".
- Ruling: replace, not append, those sentences; extend the annotation list for the seven new tools; state the expected count (40 after F3).
- Cost if wrong: contradictory tool help; agents pick the wrong status by name.

**F21. Deleting rows over MCP vs the CLAUDE.md rule (Task 6, Task 10).**
- `unlink_tasks` and `remove_external_link` delete rows. CLAUDE.md: "Delete and archive tools are allowed (today only `delete_status` ...) when they enforce exactly the same permission and safeguards as the matching web action." The block in Task 10 does not update that sentence.
- Ruling: keep both non-destructive (reversible, like unassign) and Edit-gated, same as the web actions; add them to the CLAUDE.md MCP rule text and `docs/mcp.md`.
- Cost if wrong: a reviewer blocks the release on a docs mismatch.

**F22. Docs gaps (Task 10).**
- Missing: `docs/trash.md` (restore clears a clashing ref), `docs/import-export.md` (Type and External Ref columns, Type mapping), `docs/agents.md` (agent assignee filter on `list_tasks`). The 0.11.0 ledger ruled that the docs-writer applies the multi-line CLAUDE.md block because the lead does not make multi-line edits; Task 10 says the lead applies it.
- Ruling: add the three docs; reuse the 0.11.0 ruling for CLAUDE.md.
- Cost if wrong: stale specs; a stuck handoff for the CLAUDE.md block.

**F23. Two new task indexes cost more than they save (Ruling 19).**
- `task_workspace_updated_idx (workspace_id, updated_at, id)` indexes a column written on every task update, so no task update can be HOT any more (write amplification on the hottest table). `task_workspace_type_idx` has low selectivity and no query in the plan needs it alone.
- Ruling: drop both for 0.12.0. `list_tasks` workspace scope uses `task_workspace_id_idx` plus a sort at self-hosted sizes; revisit with numbers. Update Task 1's interface list, the migration test and Ruling 19 (it then adds one partial unique index).
- Cost if wrong: a slower workspace-wide `list_tasks` on very large instances; add the index in a later migration.

**F24. UI nits (Tasks 7, 8).**
- The repo imports Phosphor icons with the `Icon` suffix (`LinkIcon`, `TrashIcon`); Task 7's list (`CheckSquare`, `Sparkle`, `Bug`, `Wrench`, `Flask`, `Lightning`) and Task 8's `GitPullRequest` lack it while `XIcon` and `LinkSimpleIcon` have it. `components/ui/badge.tsx` renders a borderless, transparent, `rounded-none` text badge by default, so "state Badge `badge-success`" will not look like the plan's pills without extra classes.
- Ruling: name the icons with the `Icon` suffix; build the state pill as `Badge variant="outline"` plus daisyUI color classes, or a small span like `ExternalRefChip`.
- Cost if wrong: a rework at UI review.

**F25. Epic with subtasks in 0.12.0 vs `epic_id` in 0.14.0 (Ruling 3, E16).**
- 0.12.0 allows subtasks under an `epic` parent. 0.14.0 defines epic membership by `task.epic_id`, so those subtasks are not members, `epicProgress` ignores them, and the "Remove its tasks from the epic first" guard does not see them.
- Ruling: leave behavior as is; say in `docs/task-model.md` that epic membership arrives in 0.14.0 and subtasks of an epic are not converted.
- Cost if wrong: a user who modeled an epic with subtasks sees an empty epic after 0.14.0.

**F26. Several specified tests cannot fail for the stated reason (Task 3, Task 1).**
- "without statusId a new task lands on the todo role, not Plans: the landing select is ordered by role first" and `status-landing.test.ts` "landing orders todo role first" run against a mocked `db.select`; a spy cannot observe SQL ordering, so the test passes with the wrong `ORDER BY`.
- Ruling: assert the generated SQL text (render the query with drizzle's `toSQL()` or the dialect) for both helpers, and cover the pure `pickLandingStatus` / `pickDoneStatus` with real fixtures (F2). The CI migration job already has a real Postgres: one optional integration check there is cheap.
- Cost if wrong: a mis-ordered `ORDER BY` ships green.

**F27. `lib/status-templates.ts` is meant to be pure but its types come from the service (Task 1).**
- `StatusType` is `(typeof STATUS_TYPES)[number]` and `DashboardCategory` derives from `DASHBOARD_CATEGORIES`, both defined in `status-service.ts` next to the db imports. Moving only the type aliases leaves a circular `import type`.
- Ruling: move `STATUS_TYPES`, `DASHBOARD_CATEGORIES` and `DASHBOARD_CATEGORY_BY_TYPE` into `lib/status-templates.ts` and re-export from `status-service.ts` (server.ts imports `STATUS_TYPES` from there).
- Cost if wrong: client bundles pull in server code through a type cycle, or a lint failure.

---

## 2. Pair table: tasks that share a file or an interface

Legend: P = produces, C = consumes. "Order" is what the plan's table says; "Verdict" is this scan.

| # | Tasks | Shared file or interface | P / C | Verdict |
|---|-------|--------------------------|-------|---------|
| 1 | 1 / 2 | `lib/services/status-service.ts`, `status-service.test.ts`, `project-create-service.test.ts` (fixtures gain `role`); `StatusSeed`, `DEFAULT_STATUSES`, `statusRowsFor` | T1 moves types and seeds, writes `role`; T2 builds `createStatus` / `updateStatus` role logic on them | Sequential (2 after 1). F13 and F27: role validation, `currentStatusType` shape, type-constant move. |
| 2 | 1 / 3 | `landingStatusId`, `doneStatusId`, `normalizeExternalRef`, `TaskType`, events, `task.type` / `external_ref` | T1 produces; T3 consumes | Consistent. F2: the client needs a pure twin. F26: test cannot observe `ORDER BY`. |
| 3 | 1 / 4 | `task_link`, `task_external_link`, `lib/task-links.ts`, cursor kind `tags`, events | T1 produces; T4 consumes | Consistent. F12 (`external_id`, canonical URL) and F18 (normalize helper, CHECK) change T1. |
| 4 | 1 / 5 | cursor kinds `tasks_*`, `task_workspace_updated_idx`, `TaskType`, `StatusRole` | T1 produces; T5 consumes | Consistent; F23 drops the index. Keyset shapes checked (`sortInt` covers the `2147483647` coalesce). |
| 5 | 1 / 6 | `STATUS_ROLES`, `TASK_TYPES`, `STATUS_TEMPLATE_IDS`, `LINK_TYPES`, `EXTERNAL_LINK_KINDS`, `PR_STATES` | T1 produces; T6 builds zod enums | Consistent. |
| 6 | 1 / 0.11.0 | `db/schema/task.ts`, `db/schema/list.ts`, migration number | T1 adds 0046 | 0045 is the last migration on `feat/agents-view-and-sessions`; 0.10.0 branch has none after 0044. Number is right. F9: order and locks. |
| 7 | 2 / 3 | `StatusView.role` vs `listTaskStatuses` role; `duplicateList` (T2) vs `duplicateTask` (T3) both copy `type` and null the ref | independent code, same semantics | No file overlap (`list.ts`, `space.ts` vs `task.ts`). OK. |
| 8 | 2 / 4 | `task_link` copy in `duplicateList`; relates-pair normalization | T2 re-implements what T4 owns | F18: one shared helper. |
| 9 | 2 / 6 | `createStatus`/`updateStatus`/`createProject`/`createList` signatures; `roleCleared`; `statusTemplate`; `copyStatusesFrom` on `create_list` | T2 produces; T6 maps | Signatures agree. F1 (message), F13 (`reorder_statuses`, `statusView`), F20 (stale sentences). |
| 10 | 2 / 9 | `createList` / `createSpace` / `createListStatus` / `updateListStatus` web actions; `roleCleared` | T2 produces; T9 consumes | Consistent. F8: the role must be loaded for the settings UI. |
| 11 | 2 / 0.10.0 | `status-service.ts` (placement, locks, `position`, `reorderStatuses`, `dashboardCategory` recompute) | T2 edits what 0.10.0 rewrote | Verified: no placement conflict (role is bound to type; templates carry their own `orderIndex` 1000-9000 in OPEN, ACTIVE, CLOSED order, matching the `renumber` scheme; roles ride in the same `updates` object and under the same `FOR NO KEY UPDATE` lock; `dashboardCategory` recompute and `roleCleared` are computed from the same under-lock `currentType`). `statusSeedsFromProject` must select and copy `role`. See F13. |
| 12 | 3 / 4 | `lib/services/task-service.ts` and `task-service.test.ts`; `TaskContext.externalRef`; tail of `loadTaskDetail` | both edit; T4 consumes `TaskContext` | F19: run 4 after 3. The plan's file-set carve-out is sound but fragile. |
| 13 | 3 / 5 | `task.type`, `task.externalRef` columns; `SearchTaskResult`, `MyTask`, `TaskCard` vs `TaskListItem` | separate shapes | No overlap. |
| 14 | 3 / 6 | `CreateResult.created`, `UpdateTaskPatch`, `findTaskIdByRef`; `resolveTagIds` (T4) used by `create_task` | T3, T4 produce; T6 consumes | Consistent. F5(d): subtask parent mismatch. |
| 15 | 3 / 7 | web `createTask` / `updateTask` data types; detail payload's `task.type` | T3 produces; T7 consumes | Consistent; F2 for default status. |
| 16 | 3 / 0.11.0 | `createTask` / `createSubtask` (self-assignment, `refreshPaths`), `listAgentTasks` `MyTask` literal, `app/actions/task.ts` | T3 edits code 0.11.0 changed | Plan handles self-assignment correctly (`created: false` writes nothing). F4: `MyTask.type` breaks `listAgentTasks`. |
| 17 | 3 / trash | `lib/trash.ts` `restoreTasks` return type; `app/actions/trash.ts`, `trash.test.ts` | T3 changes, file set omits the callers | F14. |
| 18 | 4 / 6 | `listTags`, `setTaskTags`, `linkTasks`, `addExternalLink`, `loadTaskLinks` to MCP tools; `links` shape in `get_task` | T4 produces; T6 maps (`id`, `number`, `numberLabel`) | Consistent. |
| 19 | 4 / 8 | `TaskLinksView`, `ExternalLinkView`, `LinkSummary`, five web actions | T4 produces; T8 consumes | Consistent; F11 (summary visibility). |
| 20 | 4 / 0.11.0 | `loadTaskDetail` tail after `loadAgentAssigneesByTask` | T4 appends after the 0.11.0 load | Verified at `task-service.ts:~870`: the 0.11.0 load is the last statement before `return`; T4 appends after it. OK. |
| 21 | 5 / 6 | `ListTasksFilters` to the tool shape (`tags` maps to `tagNames`, `agentAssignees[].agentId` maps to `id`) | T5 produces; T6 maps | Names differ but T6 states the mapping. F6: default filters. |
| 22 | 5 / 0.11.0 | `taskAgentAssignee`, `loadAgentAssigneesByTask`, `actorAgentId`, `SESSION_UNAVAILABLE_ERROR` | T5 consumes | All exist with the shapes assumed (`working.live`). F3(d): import path of the error constant moves. |
| 23 | 6 / 0.10.0 | `lib/mcp/server.ts`: `create_status`, `update_status`, `statusView`, `positionField`, `reorder_statuses`, message text | T6 edits what 0.10.0 changed | F1, F13, F20. `role` and `position` coexist in the zod shapes without conflict. |
| 24 | 6 / 0.11.0 | `lib/mcp/server.ts`: `assignSelfField`, `list_agent_tasks`, `define` hooks (`markSessionWrite`, `touchWork`) | T6 adds tools | New write tools pass through `define`, so session marking and work touch apply. `link_tasks` names `taskId` and `targetTaskId`; `touchWork` keys on `taskId` only: correct. |
| 25 | 7 / 8 | `list-view.tsx`, `board-view.tsx`, `task-list-row.tsx`, `lib/filters/task-filter.ts`, detail panel and page, list page loader | both edit | Sequential as stated. |
| 26 | 7, 8 / 0.11.0 T8 | same UI files (agent assignee chips, feed labels) | 0.11.0 T8 still in flight | F3: gate Tasks 7-9 behind it. |
| 27 | 7 / 9 | `create-task-modal.tsx` (T7 Type select) vs `ManageStatusesDialog` (T9 surface) | no common file | OK. |
| 28 | 8 / 9 | none | n/a | OK. |
| 29 | 6 / 10 | tool list, counts, error strings | T10 documents T6 | Consistent after F20/F21 text changes. |
| 30 | 11 / all | version, changelog, upgrade notes | n/a | Upgrade note must carry F9 and F10 text. |

---

## 3. Per-task self-consistency (tests vs code, files created vs later touched, Global Constraints)

| Task | Tests agree with the code it specifies? | Files created vs files later touched | Global Constraints / CLAUDE.md | Result |
|------|------------------------------------------|---------------------------------------|---------------------------------|--------|
| 1 | Migration test names match the SQL it asks for (`task_list_external_ref_unique` WHERE text matches drizzle's style seen in 0045). "Exactly four" updates is wrong once F10 lands. `status-landing.test.ts` ordering assertions cannot fail on `ORDER BY` (F26). `check()` is not yet used in `db/schema` (only hand-written CHECK in 0019); drizzle-kit 0.31 supports it, and Step 3 reads the SQL, so low risk. | Creates `lib/status-landing.ts` (server), consumed by Tasks 3 and 4 only; the client needs a pure twin (F2). Moves types out of `status-service.ts` (F27). | Names exactly as Global Constraints. `created_at`/`updated_at` present on both new tables. | F2, F9, F10, F12, F18, F23, F26, F27. |
| 2 | Tests match the interface. `list-scope.test.ts` and `space-scope.test.ts` exist. "list-duplicate.test.ts (create if missing)" duplicates `list-duplicate-limit.test.ts` (F19). | `onboarding.ts` and `getListStatuses` not listed (F7, F8). | `createList` copy path calls `statusSeedsFromProject` after authorization (matches its precondition). Actor access only through wrappers: yes. `refreshWorkspace`: unchanged. | F7, F8, F13, F19. |
| 3 | Test list matches the interface. "a ref found inside the transaction rolls back" matches the sentinel design (checked: READ COMMITTED gives the second lookup a fresh snapshot after the workspace lock, so the in-transaction check closes the race). Mock-based landing-order test is weak (F26). | `agent-assignment-service.ts`, `app/actions/trash.ts`, `trash.test.ts` missing (F4, F14). `validate-row.ts` default status (F2). | `notDeleted()` on every ref lookup: stated. `requireTaskCapacity` first in the transaction: unchanged. `withActorSource` on `type_changed` / `external_ref_changed`: stated. Web select order: stated; `bulkMoveTasks` contradicts it (F15). Ref uniqueness across `list_id` changes: incomplete (F5). | F2, F4, F5, F14, F15, F26. |
| 4 | Tests match. "an invisible target reads Target task not found" matches `addDependency`'s order (visibility before workspace). `loadLinkSummaries` tests omit visibility and Trash (F11). | `app/actions/task-link.ts` ("use server") exports only async functions: OK. `wouldCreateCycle` move (F19). | Edit/View through `actor*` wrappers: yes. `withActorSource`: yes; meta keys do not use `agentId`. `refreshWorkspace` meta (F17). `notDeleted()` stated for `loadTaskLinks`, missing for summaries (F11). Agents can't create tags: matches 0.10.0's "Agents can't create projects" pattern. | F11, F16, F17, F18, F19. |
| 5 | Tests match the algorithm. No tests for `includeArchived`, `parentTaskId`, or `projectId` scope. | Single new file: no overlap. | `notDeleted()`, `effectiveTaskSpaceId`, named-agent grants through `actorAccessibleSpaceIds` and `authorizeWithGate`: yes. Archived project in list/project scope is viewable while workspace scope excludes archived projects: minor inconsistency, state it. | F6. |
| 6 | Count test uses "N + 7" (right method). "every new service message is in SAFE_ERRORS" loops Global Constraints: matches. | `server.ts` only; consistent with the file set. | Error text only from `SAFE_ERRORS` or fixed strings: yes. No bulk tools: yes (`set_task_tags` is one task). | F1, F13, F20, F21. |
| 7 | `task-filter.test.ts` cases match. Manual check "Filter by Bug + Spike" fine. | Loader `page.tsx` and `create-task-modal.tsx` listed; default status paths not (F2). | Tokens, primitives, `rounded-xl` / `rounded-md`, no `window.confirm`: stated. `text-2xs` token exists (`globals.css:146`). | F2, F24. |
| 8 | Filter tests match. | Same files as Task 7; `loadLinkSummaries` call listed. | Undo toast through `toastWithUndo`: yes. Hidden-project text exact. | F11, F24. |
| 9 | No automated tests; manual check "a quick-created task lands in Todo" fails today (F2). | Callers for `copySources` listed; `getListStatuses`, statuses page, `Status` interface not (F8). | Primitives only, copy says "project": yes. | F2, F8. |
| 10 | n/a | Three docs missing (F22). | CLAUDE.md applied by the lead: conflicts with the 0.11.0 ruling (F22). MCP delete sentence (F21). | F21, F22. |
| 11 | n/a | Version, changelog, README block. | Upgrade note must include the lock-order and backfill text (F9, F10). | F9, F10. |
| 0.13.0 outline | D1-D6 do not touch 0.12.0 schema. D3 relies on `waiting_on_owner` roles: only exist on lists made from the template or edited by hand, which F10 improves for the owner's board. D2 uses `actorAgentId` as 0.11.0 defined it. D4's "exactly one of" rule lives in `update_task`, which 0.12.0 extends without conflict. | none | none | No boxing in beyond F10. |
| 0.14.0 outline | E13 needs `external_id` on rows made in 0.12.0 (F12). E11 `mark_duplicate` needs a `cancelled` role (F10). E15 `minScope` must classify the seven new tools (suggest: reads = read; `set_task_tags`, `link_tasks`, `unlink_tasks`, `add_external_link`, `remove_external_link` = tasks; role on status tools = write). E14 reuses the 0.12.0 type CHECK. E16 `epic_id` (F25). Migration `0047` follows 0046. | none | none | F10, F12, F25. |

---

## 4. Checks the task named, answered directly

0.10.0 final wave
- Role placement vs type-group placement: no conflict. Role is bound to type, so it cannot move a status between groups. `defaultPosition` and `position` are unchanged; the landing and done resolvers order by `order_index`, so a board reordered through `reorder_statuses` into a non-grouped order still resolves.
- Template write order: the templates write their own `orderIndex` values in OPEN, ACTIVE, CLOSED order, 1000 step, the same scheme `renumber` uses. They are inserted in the new list's own transaction, never under `lockList`, so they need no lock. Copy paths (`statusSeedsFromProject`) renumber the same way and must carry `role` (plan says so).
- `role` beside `position` on `create_status` / `update_status`: both can be passed; no interaction. The "at least one field" message must list both (F1).
- Locks: `lockList` is `FOR NO KEY UPDATE`, list row only, and now returns `{ archived } | null`. The plan's role reads and writes sit after it, in the same transaction. Fine.
- `dashboardCategory` recompute on a type change: unchanged; `roleCleared` is computed from the same under-lock `currentType`. Fine.
- Tool counts: 0.10.0 branch has 27 tools; 0.11.0 has 32 without `reorder_statuses`; merged, 33; 0.12.0, 40. The plan's "read the base test and add 7" method is right. The 0.10.0 test lists tool names explicitly; the 0.11.0 test checks a count: expect a merge conflict in `server.test.ts` when the two combine (not a 0.12.0 problem, but the implementer must not "resolve" it by deleting the name list).

0.11.0
- `list_tasks.agentAssigneeId` and `me`: consistent with `actorAgentId` (session first, then named agent) and `taskAgentAssignee` columns. `working` uses `AgentAssigneeView.working.live`; map `agentId` to `id` in the tool output.
- Migration 0046: correct as long as no other migration lands first.
- `task-service.ts` and `server.ts` edits: `createTask` / `createSubtask` keep `insertSelfAssignment` after the task insert and inside the transaction; the plan's sentinel throw after `requireTaskCapacity` precedes it, so a returned existing task adds no assignment. `server.ts` gains tools beside `assignSelfField` and keeps `define`'s session marking.
- Not yet built on 0.11.0: Task 8 UI and the final wave (see F3). Nothing in 0.12.0's data shapes depends on them, except UI files and the `SESSION_UNAVAILABLE_ERROR` location.

CLAUDE.md
- Services take an `Actor`; access only through `actor*` wrappers; `notDeleted()` on task reads (gap: F11); `requireTaskCapacity` (no new creating path; `bulkImportTasks` keeps its gate); `refreshWorkspace` on every mutation (meta gap: F17); `withActorSource` on non-web logs (stated everywhere); primitives and tokens (F24 nits); Trash invariants for refs (F5, F14); "Space" never in copy (checked: none).

## 5. Rulings requested before dispatching Task 1

Apply F1, F2, F3 (plan text), then F5 to F10 and F12, F13 into the affected tasks' text; the Low findings can ride in the implementer briefs. If the lead disagrees with F10 (extended backfill) or F23 (drop the two indexes), those two change Task 1's migration test and nothing else.
