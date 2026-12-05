**0.13.0 whole-branch review (545f64f..19dfda9), branch `feat/pm-agent-workflow`**

**Verdict: with fixes.** I found no Critical issues. The diff is clean: no debug code or stray TODOs, no db or migration files, and 43 `define(` calls. I read the code and ran nothing on the host, per your instructions.

Cross-task checks that held up:
- `notify:false`, `waiting_on_you` and `DIRECT_ADDRESS_TRIGGERS` don't clash. `includeActorUser` is the only path that keeps the actor.
- Every non-web `status_changed` write logs `to` through `setTaskStatus`, `bulkUpdateStatus` or the sprint mark-all-done. `moveTask` and `bulkMoveTasks` write only `task_moved`, which the queue SQL treats as ending agent attribution.
- The queue is scoped by `actorAccessibleSpaceIds` and `allowedWorkspaces`, so there is no cross-workspace leak. Movers are only read for candidate ids, and guests, grant caps and workspace restrictions are honored.
- `update_comment` returns "Comment not found" for an invisible comment, and "You can only edit your own comments" only appears after the access check, so existence doesn't leak.
- `edit_task_description` links only this task's inline attachments, and mentions go through `resolveProjectUsers`.
- Read-scope refusal, `needsSession` on `whoami` and the hourly create bucket all work as planned. The rate-limit table's 1 h retention doesn't delete the current hour window.
- `RealtimeProvider` wraps `WorkspaceShell`, so the sidebar's realtime hook actually fires.

## Important

**I-1. A failed web comment edit is silent.**
- File: `components/task/task-activity-feed.tsx:892-896` (`handleEdit`).
- It ignores `res.error`, then closes the editor and refreshes.
- This release makes editComment return "Comment not found" for a deleted comment (it used to edit the tombstone) and "Unauthorized". If a comment is deleted while someone is editing it, they see the editor close as if the save worked, and their text is gone.
- Fix: `const res = await editComment(...); if ("error" in res) { toast.error(res.error); return; }` before `setEditing(false)`. `toast` is already imported at line 38. This is F18.

**I-2. Both inline-image sweeps delete the DB row after a failed storage delete.**
- Files: `lib/services/task-description-service.ts:213-229` (new code) and `lib/services/comment-service.ts:~795-812` (moved from the web action).
- Both swallow the `storage.delete` error and then delete the `taskAttachment` rows anyway.
- That leaves a file in storage that nothing points at, which CLAUDE.md calls unrecoverable. `app/api/attachments/[id]/route.ts:65-75` is the strict pattern.
- The same swallow-and-delete shape exists in `updateTask` at `task-service.ts:2589`. It isn't in this diff, but the same fix applies.
- Fix: use `Promise.allSettled` and delete only the rows whose storage delete resolved. Log the failures. A kept row is retried by the next edit.
- Confirm in Docker that `storage.delete` of a missing key resolves, for both the fs and S3 adapters. If it throws, treat not-found as success, or rows will stick forever.
- In `task-description-service.ts` also put the post-commit cleanup in try/catch. A throw from `db.delete(taskAttachment)` after commit currently skips the activity row, mentions and refresh. It also returns the generic MCP error for a write that happened, and `edit_task_description` isn't idempotent, so a retried append duplicates the text.
- Update the test at `comment-service.test.ts:622` ("a failed storage delete does not block the edit"). The edit still succeeds, but the row stays.

## Minor

1. **Post-update notification selects aren't guarded.**
   - Files: `lib/services/task-service.ts:1213-1280` (`setTaskStatus`) and `app/actions/task.ts:~1264-1330` (`bulkUpdateStatus`).
   - If the watcher or assignee select throws after the status update, `revalidateTask` and `endWorkOnClose` are skipped and the caller sees an error although the status changed.
   - Fix: wrap the notification block in try/catch with `console.error`, as `endWorkOnClose` already is. The ledger covers only `setTaskStatus`; do the bulk path too.

2. **`edit_task_description` over-promises on concurrency.**
   - File: `lib/mcp/server.ts:~521`, where the description says "Edits made at the same time never overwrite each other."
   - A full `update_task` or a stale web editor can still overwrite an append. `docs/mcp.md` §16.5 says so; the model-facing text should too.
   - Fix: "Two edit_task_description calls made at the same time never overwrite each other. A full update_task or an open web editor can still replace the text."

3. **Two stale 0.12.0 comments remain.**
   - `docs/task-model.md:70` and `:221` are `<!-- CHECK AFTER TASKS 7-8 MERGE -->`.
   - Resolve them in the 0.12.0 wave before the tag.

4. **`waiting_on_you` suppresses `task_status_changed` by recipient, not by delivery.** A watcher who is also an assignee and turned `waiting_on_you` off gets neither notice for that move. The plan ruling accepts this; it's worth one line in `docs/agents.md`.

5. **Email volume.** `waiting_on_you` is email-on by default and `set_task_status` is uncapped beyond 60 writes per minute, so one token can email an assignee up to 60 times a minute. This is the same class as `task_assigned` today and is accepted by Ruling 6. I'm noting it, not asking for a change.

6. **The queue SQL has only an opt-in real-SQL test.**
   - The queue is decided in SQL; the mocked tests only read it, and `.github/workflows/ci.yml` never sets `WAITING_QUEUE_PG_TEST`.
   - Optional fix: in the CI `migrations` job, after `pnpm db:migrate`, run `WAITING_QUEUE_PG_TEST=1 pnpm vitest run lib/services/waiting-queue.pg.test.ts`. Its Postgres 17 service is already there.
   - Without CI wiring, the lead should run the pg test in Docker before merge.

## Final-wave triage

| Item | Call | Reason and fix |
|---|---|---|
| T1 rename `addressesOwner` to `keepActor` | Fix now | `create-notification.ts:91-95` now also covers `includeActorUser`, so the name is misleading. Rename it and fix the comment. |
| T1 test: muted actor dropped with `includeActorUser` | Fix now | Add to `create-notification.test.ts`. |
| T5 minor 1: refuse a non-doc body when `keepImages` | Already done | `COMMENT_TEXT_ERROR` in `server.ts:99, 426-432`. No change. |
| T5 orphan sweep, storage first | Fix now | Covered by I-2. |
| T5 share the mention-notification block | Fix now | Extract one helper used by `createCommentInner` and `editComment`. The edit path builds its title and push text the same way. |
| T5 pin the taskId scope on inline-image linking | Fix now | `comment-service.ts` links with `eq(taskAttachment.taskId, taskId)`; assert it in the "links new inline images" test (line 603). |
| T2 wrap the `setTaskStatus` notification block | Fix now | Covered by Minor 1. |
| T2 drop redundant `statusRole` casts | Fix now | `task-service.ts:400` and `agent-assignment-service.ts:804`. `listStatus.role` is already typed `StatusRole`, and `waiting-queue.ts:344` uses it without a cast. |
| T2 bulk test through the real `createBulkNotifications` self-filter | Fix now | Add it to `task-bulk-waiting.test.ts`. The self-filter runs inside `createNotifications`. |
| T2 verify `waiting_on_you` defaults | No change needed | Not in `OPT_IN_TRIGGERS`, so in-app and push are on. It is in `EMAIL_DEFAULT_ENABLED_TRIGGERS` and not in `SOUND_DEFAULT_ENABLED_TRIGGERS`. `types.test.ts` pins it. |
| T3 pg test also requires `DATABASE_URL` | Fix now | `waiting-queue.pg.test.ts:~31` should be `enabled = process.env.WAITING_QUEUE_PG_TEST === "1" && Boolean(process.env.DATABASE_URL)`. Without it, `lib/env.ts` falls back to the dev database default and the test would write to it. |
| T3 stale "Known drift (F2)" bullet in `task-3-report.md` | Fix now | Ledger-file edit; the drift was fixed in 1c80bbb. |
| T4 log the raw trimmed matched heading | Fix now | `description-sections.ts:177` uses `normalizeHeading`, which strips leading `#`, so "#1 Plan" logs as "1 Plan". Use `headingText(node).replace(/\s+/gu, " ").trim()` and update the test. |
| T6 stale "Manual check not run" bullet | Fix now | Ledger-file edit; the real-stack check passed. |
| T7 focus ring on the group header | Already done | `my-tasks-view.tsx:515`, commit 518c49e. |
| T7 one-line the "Clear search" condition | Fix now | `my-tasks-view.tsx:~822-826` is multi-line and Biome will reformat it. CI lint is `continue-on-error`, but the plan requires clean touched files. |
| F18 toast on `editComment` error | Fix now | I-1. |
| F17 session-title test for `waiting_on_you` | Already done | `task-service-write.test.ts:2216`. |

## Release readiness

- **No migration.** Confirmed: nothing under `db/` changed.
- **Tool count.** 43, in `server.test.ts:352`, `docs/mcp.md` and the route test.
- **Version and changelog.** `package.json` on this branch is still 0.11.0 and `CHANGELOG.md` has no 0.12 or 0.13 entry. Rebase onto `main` after v0.12.0 ships, then do the Task 9 steps.
- **Task 8 blocks.** The CLAUDE.md and CHANGELOG blocks in `task-8-report.md`, including the fix-round replacements, are accurate against the code. Apply them in the order that report gives. The "Card Type, Refs, Links and Status Roles" section comes from the 0.12.0 block, so it must exist first.
- **Task 8 report: add one line.** The CLAUDE.md "My Tasks (global)" bullet should also say that tasks in the Waiting group leave the other groups.
- **Docker checks for the lead**, after the fix wave:
  - `pnpm typecheck && pnpm test && pnpm lint:tokens && pnpm docs:check`.
  - `pnpm exec biome check` on the touched files.
  - The pg test against a scratch Postgres 17 after `pnpm db:migrate`: `WAITING_QUEUE_PG_TEST=1 DATABASE_URL=... pnpm vitest run lib/services/waiting-queue.pg.test.ts`.
  - `pnpm build`.

## Declined to judge

These were set aside because they follow a plan ruling or are existing behavior. The executor should rule on each.
- Email-on default for `waiting_on_you` (Ruling 6).
- A stale web editor overwriting an agent's append, which is existing `updateTask` last-writer-wins and is documented.
- A personal token with no session editing its person's web comments (Rulings 3 and 4, documented).
- Rejected calls counting toward the 300/hour create cap, and the cap limiting bulk planning (Ruling 12, F11).
- The fixed-window burst at the hour boundary.
- No `destructiveHint` on `edit_task_description`, which matches `update_task`.
- Re-notifying by removing and re-adding a mention across two edits, the same pattern as `updateTask`.
- Cards created directly in a waiting status not being queued (F17, documented).
- The sidebar count's per-poll query cost: about 3 queries per workspace per 30 s, plus one per coalesced realtime burst on top of the `router.refresh()` that burst already triggers. That's acceptable. A dedicated `count(*)` would be cheaper, but the candidate set is small.

**Ready to merge: With fixes.** Fix I-1 and I-2, apply the fix-now items above, then re-run the Docker checks.

Skills used: none matched.

Memory: saved `.claude/agent-memory/anthology-reviewer/project-waiting-queue-sql-only-pg-tested.md` (git-ignored here; commit it with `git add -f` if you want it kept). No background commands are running.