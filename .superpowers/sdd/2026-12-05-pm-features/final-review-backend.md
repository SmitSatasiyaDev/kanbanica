## Backend review: Kanbanica 0.12.0 at 03736b2

I read the backend diff, `git diff 417c01d 03736b2` over `db`, `lib`, `app/actions`, `app/api` and `scripts`. I did not run tests, since I'm barred from running pnpm or node on the host. The line numbers refer to the merged checkout at `~/Desktop/Projects/kanbanica/.claude/worktrees/agent-a781788112e6a2eb9`.

Verdict: with fixes. There are no Critical issues. The two Important findings and the two unapplied ledger items should land in the fix wave before release.

### Strengths
- **Migration 0046 is safe on a populated 0.11.0 database.**
  - `ADD COLUMN ... DEFAULT 'task' NOT NULL` is metadata-only.
  - The backfill `UPDATE`s only touch rows whose name and type match, so they can't violate the new CHECKs.
  - Journal `when` is monotonic, and the snapshot chain (`prevId`) and table delta are correct. I checked them by diffing 0045 and 0046.
  - The `lock_timeout` of 5s means a lock conflict rolls the whole migration back cleanly.
  - The `task` table is locked for the whole file, as the upgrade note says. The scans (CHECK, empty partial index) are cheap.
- **Idempotent create is race-safe.**
  - The ref pre-check runs before the task-limit gate, so a retry still works when the workspace is full.
  - A second check runs inside the transaction after the workspace lock, and a thrown sentinel rolls back so no task number is burned.
  - A unique violation maps to the same outcome.
- **Restore never fails on a ref.** The clash CTE also handles two restored tasks that share a ref, and each retry runs in a savepoint.
- **Access is consistent across the new services.**
  - Link, tag and `list_tasks` reads go through the `actor*` wrappers, so agent grants cap them.
  - Hidden link ends are counted and not named.
  - A target the actor can't see reads "Target task not found".
  - Read-scope tokens are refused on every new write tool.
- **Every new service error string is in `SAFE_ERRORS`.** The tool count is 40 (`define(` count matches 33+7), and I found no debug leftovers.
- **Web create paths are covered.** All six `insert(task)` sites and all five `insert(listStatus)` sites handle `type`, `externalRef` and `role`.

### Critical
None.

### Important

1. **Activity rows leak titles of tasks in projects the viewer can't open.**
   - **Where:** `lib/services/task-link-service.ts:452-459` (`link_added`: `target_title`, `target_number`) and `:556-563` (`link_removed`). `dependency_added` has the same pattern at `:296-303` and `:520-529`, which predates 0.12.0.
   - **Scenario:** Q has Edit on public project A and View on private project B. Q links an A task to a B task. Every A viewer, including people who can't open B, then reads "linked #45 `<B task title>` (relates to)" in the task's activity feed. The Links section correctly hides it and counts it in `hiddenCount`; the activity reader returns `meta` unfiltered. This contradicts plan Ruling 14.
   - **Fix:** write `target_title` and `target_number` only when `target.spaceId === ctx.spaceId`. Otherwise omit them, and `describeEvent` already falls back to "another task". Apply the same rule to the two `dependency_added` / `dependency_removed` writes in the service and to `app/actions/task-dependency.ts:117-120` and `:169`.
   - **Related note:** my memory note on activity-meta redaction already covers this pattern.

2. **A trashed duplicate original leaves its duplicate un-relinkable and invisible.**
   - **Where:** `linkCard`, `task-link-service.ts:352-411`. It reads `task_link` rows without checking whether the other end is in the Trash.
   - **Scenario:** B is marked `duplicate_of` A, then a person trashes A. `get_task(B)` hides the link because the read joins `notDeleted()`. Linking B to the real original now fails with "already marked as a duplicate… Unlink it first". `unlink_tasks` can't help unless the caller knows trashed A's id, which no read returns. B is stuck until A is restored or auto-purged after 30 days. The same trashed rows also count toward the 100-link cap and trigger the chain and has-duplicates refusals.
   - **Fix:** inside the locked transaction, join the other end's `task` row and treat rows whose other end has `deleted_at` set as absent for the duplicate, chain and cap checks. If the caller's own `duplicate_of` row points at a trashed task, delete it before inserting. Otherwise the partial unique index `task_link_one_duplicate_of` would still raise.

### Minor

1. **CSV auto-mapping on "Type" headers.** `lib/import-export/column-mapping.ts:72` now maps `type` and `issue type` automatically. `validate-row.ts` makes a non-matching value an error. A Jira-style CSV ("Issue Type": Story, Sub-task) turns every row invalid until the user unmaps the column; before 0.12.0 that column was ignored. Fix: make an unknown type a warning and default to `task`, keeping the epic-on-subtask rule as an error. Alternatively, drop the `issue type` alias.
2. **Landing change on existing boards.** The backfill gives role `todo` to any OPEN status named "Todo". A board with an OPEN status ahead of it (for example "Backlog" then "Todo") now lands new web tasks in Todo, where before they landed in Backlog. This is ruled behavior, but `docs/task-model.md` ("While those four statuses keep their default order…") doesn't say it. Fix: add one sentence to the upgrade note saying that clearing the role in status settings restores the old landing.
3. **Restore parameter count.** `lib/trash.ts` binds the id list four times in the clash CTE, so a selection over about 16k ids hits Postgres's 65535-parameter limit. The old `inArray` limit was about 65k. Fix: chunk the ids in `restoreDeletedTasks`, or use one `= ANY(...)` bind.
4. **Unrelated reformat.** `app/actions/list.ts:265` reflowed `db.select().from(list)...` onto one line. It isn't traceable to this change; revert it.
5. **Crafted web call throws instead of returning an error.** `lib/services/task-service.ts:1559` and `:2342` call `.trim()` on a non-string `externalRef`, so a crafted web call gets an unhandled TypeError (a 500, no data leak). Fix: guard with `typeof raw === "string"` and return `EXTERNAL_REF_INVALID_ERROR`.
6. **Copied default statuses in onboarding.** `app/actions/onboarding.ts:30-62` duplicates `DEFAULT_STATUSES`. Importing it from `lib/status-templates` would stop it drifting, though the colors differ today, so this only needs a ruling.

### Triage of backend "Final-wave:" items

| Ledger item | Verdict |
|---|---|
| T1: `externalId` lowercase | Done in `parseExternalUrl`. No change. |
| T1: migration test finds 0046 by suffix | Done (`pm-card-model-migration.test.ts:13`). No change. |
| T1: `firstByRank` tie-break matches SQL | Done: `COLLATE "C"` in `status-landing.ts`, plain `<` in `pickLandingStatus`. No change. |
| T1: Ruling 19 text "three indexes" stale | Plan-text only. Docs already say there are no workspace-wide indexes. Fix the sentence in the plan file; no code. |
| T1: upgrade note (task locked for the whole file) | Done in `docs/task-model.md:284`. Add the Minor 2 sentence. |
| T3: `restoreDeletedTasks` wraps a second ref conflict in `{error}` | **Not applied. Must fix.** `restoreTasks` rethrows after its retry, and `app/actions/trash.ts:164-170` has no catch, so the user gets an unhandled error. Fix: wrap the transaction, and on `isExternalRefConflict(error)` return `{ error: "Some tasks changed while restoring. Try again." }`. Add a test, then resolve the docs CHECK marker about the restore retry. |
| T5: workspace scope with `includeArchived` includes archived projects | Done (`task-list-service.ts:234-242`). No change. |
| T5: tag lowercase and trim | Done (`:314`). No change. |
| T5: `cursor.ts` real-date validation | Done (`isRealInstant`). No change. |
| T5/T6: `z.iso.datetime` for `updatedSince`, `SAFE_ERRORS` for `LIST_TASKS_*` and "Invalid cursor" | Done. No change. |
| T7: `getActiveSprintView` status type gains `listId` and `role` | Server side done (`app/actions/sprint.ts` selects both). Check the `Status` interface in the UI half. |
| T8: split `hiddenCount` into hidden links vs blockers | Done (`hiddenLinkCount`). No change. |
| T9: sidebar `spaceListMap` gets the id tie-break via `firstListOrder` | **Not applied. Must fix.** `app/(app)/[workspaceId]/layout.tsx:199` and `:229` still order by `orderIndex, createdAt`. Replace both with `.orderBy(...firstListOrder())` so the label matches what `statusSeedsFromProject` copies. |
| T7 UI items (`setSaving` in `finally`, pinned header, Sprint modal statuses) and T10 docs items | Not in my scope; the UI/docs reviewer owns them. |

### Declined to judge
- Query-plan behavior of `list_tasks` at workspace scope on very large instances. The lead already ruled this (F23).
- Real-Postgres behavior of the restore CTE and the advisory locks. The ledger says T3 verified it on PG16, and I didn't re-run it.
- UI, docs and CHANGELOG/version bump (`package.json` still reads 0.11.0, which is expected before T11).
- Merge conflicts with the 0.13/0.14 branches over `server.ts` and the migration numbering.
- Test quality: the web tests are mocked-select suites, and I read them only as far as the claims above.

### Skills used
None matched.

### Worth remembering
- I updated my memory note `project-activity-meta-readers-unfiltered.md` with the 0.12.0 occurrences.
- I updated my memory note `feedback-no-defer-review-rule.md`: ledger lines marked as scheduled can be unapplied, so check each against the merged code.

### Files
- `~/Desktop/Projects/kanbanica/.claude/worktrees/agent-a781788112e6a2eb9/lib/services/task-link-service.ts`
- `~/Desktop/Projects/kanbanica/.claude/worktrees/agent-a781788112e6a2eb9/app/actions/trash.ts`
- `~/Desktop/Projects/kanbanica/.claude/worktrees/agent-a781788112e6a2eb9/app/(app)/[workspaceId]/layout.tsx`
- `~/Desktop/Projects/kanbanica/.claude/worktrees/agent-a781788112e6a2eb9/lib/import-export/column-mapping.ts`
- `~/Desktop/Projects/kanbanica/.claude/worktrees/agent-a781788112e6a2eb9/lib/trash.ts`
- `~/Desktop/Projects/kanbanica/.claude/worktrees/agent-a781788112e6a2eb9/app/actions/task-dependency.ts`