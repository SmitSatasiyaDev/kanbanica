# 0.9.0 final-review fix wave: report

Worktree: .claude/worktrees/agent-ae04bd949b72aae58, branch worktree-agent-ae04bd949b72aae58 (base 1f550ec).

Commits
- 0d39eb9 `fix(statuses): lock the list row so parallel status changes keep the rules` (item 1)
- 788e2ed `fix: final review follow-ups for 0.9.0` (items 2 to 8, plus the agent-memory note)

## Item 1: race lock

lib/services/status-service.ts
- New `lockList(tx, listId)`: `SELECT id FROM list WHERE id = ? FOR UPDATE`. Returns false when the list is gone.
- `createStatus`: validation of name and color stays before the transaction (pure, no lock). In the transaction: lock, duplicate-name check, max orderIndex read, insert. All on `tx`.
- `updateStatus`: the whole body moves into one transaction after the lock (name check, color, last-CLOSED check, update, re-select). It all runs inside so the order of error precedence is exactly as before.
- `deleteStatus`: lock added as the first statement of the existing transaction.
- `statusNameTaken` now takes the db handle as its first argument; `hasOtherClosedStatus` reuses the shared `StatusDb` type.
- If the lock finds no list row: `createStatus` returns "List not found", `updateStatus` and `deleteStatus` return "Status not found" (existing messages, no new ones).

lib/services/project-create-service.ts
- `createProject` now runs in one transaction that first locks the workspace row (`FOR UPDATE`, same row as the task and member gates), then the duplicate-name check, the project count (orderIndex), and the four inserts. A missing workspace row returns the existing "Workspace not found".
- Order change to note: the duplicate-name check used to run before the copy-source lookup. It now runs after it (inside the transaction), so an input that is both a duplicate name and a bad `copyStatusesFrom` returns the copy-source error first. Each error alone is unchanged. I did this to avoid a second unlocked pre-check and to avoid calling `statusSeedsFromProject` (which uses `db`) while holding a transaction connection.

Tests (written first, watched fail: 13 failures in status-service.test.ts and 8 in project-create-service.test.ts before the code change)
- Shared mock `test/authz-mock.ts`: the select chain gained `.for(mode)`, and every `db.select()` is recorded in `dbState.selectLog` as `{ table, lock, inTx }`; `db.transaction` sets `dbState.inTx` while its callback runs. This is the only change to shared test code, and it is additive.
- status-service.test.ts: `expectListLockedFirst()` asserts that only the context lookup runs before the transaction, that the first select in it is `from(list)` with lock "update", that nothing else locks, and that every later select is on the transaction. Used in: create (insert, duplicate), update (last CLOSED refused, allowed, rename duplicate, rename ok), delete (in use, last CLOSED, success). New tests for "list gone under the lock" in create, update and delete, and "checks a rename under the lock before writing it".
- project-create-service.test.ts: `expectWorkspaceLockedFirst(before)` does the same with `workspace`. Used in: duplicate name, default create, copy create (2 selects before the lock), MCP ADMIN create (1 before). New test for "workspace gone under the lock".

Existing tests changed, and why (only what the lock forces)
- status-service.test.ts: every test that runs through the transaction got one extra queued select row (`lockedList()` = `[{ id: "list-A" }]`) for the new lock select, because the mock hands out rows in call order and the lock select now comes right after the context lookup. Tests: createStatus "inserts one normalized status", "duplicate ignores case and spaces"; updateStatus "refuses to change the last CLOSED status", "allows it when another CLOSED status exists", "binds the update to the authorized list", "rejects a rename to another status's name"; deleteStatus "refuses while active tasks use it", "refuses when only archived or trashed tasks use it", "refuses to delete the last CLOSED status", "deletes the last OPEN status like the web does". I also added `expectListLockedFirst()` to several of them.
- project-create-service.test.ts: "duplicate project name", "OWNER creates project...", copy "inserts the copied statuses...", the three `keeps the defaults` cases, and "MCP ADMIN creates a project" got a `lockedWorkspace()` row (`[{ id: "ws-1" }]`). The select order also changed because the duplicate and count selects now come after the copy-source selects and the lock (copy test queue order: list, statuses, lock, duplicate, count). Assertions were not weakened.
- Unchanged and passing: all other tests in those files, `app/actions/*`, `lib/mcp/*`.
- `biome format --write` was run on status-service.test.ts (only my lines changed).

## Item 2: docs/mcp-user-guide.md
(a) the "every change shows in the activity feed" sentence now says task changes do, project/list/status changes write no activity entries and send no notifications, all changes update open boards live. (b) new capability bullet for creating projects, lists and statuses and editing statuses, saying a Read & write token can permanently delete a status, only when no task uses it. (c) the `copyStatusesFrom` sentence moved into the "Statuses belong to a list" paragraph.

## Item 3: docs/mcp.md section 5.2
`destructiveHint: false` for write tools except `delete_status` (true); `update_status` added to the idempotent list. Verified against lib/mcp/server.ts (`update_status` has `idempotent: true`, `delete_status` has `destructive: true`).

## Item 4: CLAUDE.md
"(today only `delete_status`; statuses have no archive state, so there is no `archive_status`)".

## Item 5: app/actions/space.ts
`{ ...data, workspaceId }`. Test "ignores a workspaceId smuggled into the form data" in app/actions/space-create.test.ts; it failed before (received "ws-other"), passes now.

## Item 6: statusSeedsFromProject
Precondition comment added (caller must have gated `workspaceId`, as createProject does).

## Item 7: docs/bugs solution docs
- last-closed-status solution: describes the transaction and list-row lock, and replaces "no entry point can leave a list without a closed status" with the reason the lock closes the parallel-request case.
- delete-status-crashes solution: mentions the lock, and replaces "the foreign key is never hit" with a statement that matches the code: counts and delete share one transaction and the lock, but a task moved onto the status from another list takes no list lock, so the FK remains the backstop for that case.

## Item 8: docs/mcp.md stale `list.ts:820` references
The file has no ~:1439 section (it is shorter); the two references are at line 235 (`complete_task` row) and line 427 (the evidence table). Both now point at `lib/services/status-service.ts` (guards plus list-row lock).

## Verification (Docker, node:26-bookworm-slim, pnpm 12.15.0)
- Final `pnpm test`: Test Files 149 passed (149), Tests 2087 passed (2087).
- `pnpm typecheck`: `tsc --noEmit`, no errors.
- `biome check` on the touched source files: only the existing `useImportsFirst` findings that the vi.mock-before-import test pattern already had (and a pre-existing format finding in test/authz-mock.ts, not in my lines). No findings in status-service.ts, project-create-service.ts, space.ts.
- Containers are `--rm`; none remain.

## Concerns
1. Stale type read (residual, narrow): `updateStatus` and `deleteStatus` still use `ctx.type`, read before the lock, to decide whether the last-CLOSED check applies. A three-way interleave (status S is OPEN when read; another request makes S CLOSED; a third deletes the only other CLOSED status; then the first deletes S) could still leave zero CLOSED. Closing it needs one more select under the lock to re-read the status type, which would change the select order of the update and delete paths. I kept to the fix list. Say if you want it.
2. The duplicate-name versus bad-copy-source precedence in `createProject` (see item 1).
3. I committed the agent-memory note with `git add -f` because the folder is git-ignored; drop that file from the commit if you do not want it in the PR.
4. Project map (.claude/memory/reference-project-map.md) does not exist in this worktree (Read failed: "File does not exist."). No map line to add.

## Addendum: concern 1 closed (commit a80e038 `fix(statuses): re-read the status under the list lock`)

Change (lib/services/status-service.ts)
- New `currentStatusType(tx, statusId, listId)`: selects the status row's `type`, bound to `id` and the authorized `listId`, on `tx`. Returns null when the status is gone.
- `updateStatus` and `deleteStatus` call it right after `lockList`. Null returns the existing "Status not found". The last-CLOSED check now uses this fresh type (`currentType === "CLOSED"`), not `ctx.type` from the pre-lock lookup. `ctx.type` is no longer used for any decision.
- The select is a separate statement after the lock, so under READ COMMITTED it sees changes committed by requests that held the lock before this one.

Tests (lib/services/status-service.test.ts), written first; 10 failed before the code change
- Would fail if the type came from the pre-lock read: for both update and delete, "uses the type read under the lock: refuses when it turned CLOSED after the first read" (context says OPEN, fresh row says CLOSED, no other CLOSED: refused) and "...skips the check when it is no longer CLOSED" (context says CLOSED, fresh row says OPEN: allowed with no other-CLOSED query).
- New: "answers Status not found when the status is gone under the lock" for update and delete.
- Existing tests changed (forced by the extra select): every update and delete test that runs inside the transaction got a `currentStatus(type)` row after `lockedList()` in its select queue: updateStatus "refuses to change the last CLOSED status", "allows it when another CLOSED status exists", "binds the update to the authorized list", "rejects a rename to another status's name", "checks a rename under the lock before writing it" (select count 4 to 5); deleteStatus "refuses while active tasks use it", "refuses when only archived or trashed tasks use it", "refuses to delete the last CLOSED status", "deletes the last OPEN status like the web does". No assertion was weakened. The "list is gone under the lock" tests are unchanged.

Docs: the last-closed solution doc now says the status's own type is re-read after the lock.

Verification (Docker): `vitest run lib/services/status-service.test.ts` 38 passed; full `pnpm test` 149 files, 2093 tests passed; `pnpm typecheck` clean. No containers remain.
