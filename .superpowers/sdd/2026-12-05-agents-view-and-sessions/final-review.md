# Final review: 0.11.0 "Agents view and sessions"

Range: `ce91d4e..87348c4` (origin/main 0.10.0 to branch HEAD). Read-only review by anthology-reviewer, one reviewer, done in passes (seams first, then data safety, then docs). Inputs: the code-only diff, the plan (Rulings 1-23, Global Constraints, Review Focus), the ledger (`progress.md`) and the task reports. Tests were not re-run (lead reports 2839 passing, typecheck and lint:tokens clean).

## Summary

| Severity | Count |
|---|---|
| Critical | 0 |
| Important | 2 |
| Minor | 16 |

Verdict: ready after one fix wave. No finding blocks the design; every fix below is local.

## Strengths

- Connection ids are signed per token (`lib/agent-sessions.ts:56-97`): HMAC over `tokenId:uuid`, 132-bit tag, `timingSafeEqual`, strict shape checks, and the lookup also matches `token_id`. A forged, foreign or replayed id gets no session and creates no row. DELETE uses a lookup, never an insert (`app/api/mcp/route.ts:211-222`).
- Fail-closed writes are wired in one place, in the documented order: read scope, then `agentRefusal`, then session attach, then the write limiter (`lib/mcp/server.ts:607-626`). The limiter itself fails closed, so a limiter outage can not let a write run unattributed either.
- The purge has two independent guards: `first_write_at` is stamped before any write tool runs (`lib/mcp/server.ts:620-624`), and the delete refuses any session that any of the five history columns still names (`lib/agent-session-sweep.ts:78-106`). I found no other column that stores an agent id (checked every schema file).
- Parallel first calls of one connection converge on one row through the partial unique index plus `onConflictDoNothing` and re-select (`lib/agent-sessions.ts:322-351`).
- Every named-agent query in `lib/agents.ts` carries `eq(agent.kind, "agent")`, and the 0.10.0 token paths (issue, revoke, image) were guarded by the merger. `resolveApiToken` still refuses a token whose agent row is gone.
- The Agents page limits every section to `getAccessibleSpaceIds(viewer, workspace)` plus `task.workspace_id` and `task_agent_assignee.workspace_id`, with `notDeleted()`, archived task and archived list filters. Guests and non-members are turned away by `requireAgentsPage`.
- Every new `writeActivityLog` call goes through `withActorSource`, and the person-removes-agent path stores the target as `targetAgentId` (Ruling 19).
- Migration 0045 builds the five partial indexes first, sets `lock_timeout`, keeps the `agent` DDL metadata-only, and DEPLOYMENT.md states the whole-file lock window honestly.

## Findings

### Important

**I1. Session names stand alone in notification titles, emails and push, and any token holder picks them.**
- Where: `lib/services/actor.ts:71-79` (`actorDisplayName`), used for stored notification titles at `lib/services/comment-service.ts:487`, `lib/services/task-service.ts:1170`, `:1337`, `:1739`, `:1969`, `:2184`, `lib/services/attachment-service.ts:225`.
- Failure: in 0.10.0 only admins named agents. In 0.11.0 any member with a write token can call `start_session({ name: "Alice Smith" })`. Watchers then get an email and push titled `Alice Smith (agent) completed "Pay invoice"`. The in-app rows show "for <owner>", but the title (the only thing in email, push and the digest) does not. The same gap hits honest use: a comment through a personal token used to be titled with the person, and now reads `Claude Code laptop · 3fa2 (agent) commented`, so the recipient can not tell whose agent it was. Ruling 6 accepted the in-app change; it did not cover titles that leave the app.
- Fix: for a session, return the session name followed by "(agent for <actor.name, else actor.email>)". Keep named agents as they are, or apply the same suffix for consistency. Update `lib/services/actor.test.ts` ("actorDisplayName uses the session name") and the notification line in `docs/agents.md`.

**I2. The heartbeat revives a lapsed claim silently and lets an agent exceed the 10-claim cap.**
- Where: `lib/services/agent-assignment-service.ts:463-492` (`touchWork`), called for every successful tool call that names a `taskId` (`lib/mcp/server.ts:633-638`).
- Failure: the update matches any row with `working_since` set and `last_seen_at` older than 60 s, including a claim that lapsed hours ago. A session that went quiet on task A, then reads it with `get_task`, puts A back under "Working now" with the old `working_since` ("working for 5 hours"), with no `agent_work_started` row and no `refreshWorkspace`, so open pages do not update. `startWork` counts only live claims (lines 351-363), so an agent can start 10 new claims while its lapsed ones wait, then revive the old ones by reading them: more than 10 live claims. The docs promise the opposite: "After 30 minutes without such a call, the task stops showing" (`docs/agents.md:210`, `docs/mcp.md:667`). This is also the T9 ledger item.
- Fix: add `gte(taskAgentAssignee.lastSeenAt, new Date(now.getTime() - WORK_LIVE_MS))` to the `touchWork` WHERE, so the heartbeat only extends a live claim. A lapsed claim then needs `start_work`, which counts, logs and refreshes. Add a test "touchWork does not revive a lapsed claim", and add one sentence to both docs: "A lapsed claim comes back only through start_work."

### Minor

**M1. Closing hook can fail after the status commit, and then skips the refresh.**
- Where: `lib/services/task-service.ts:1193-1197`.
- Failure: `endWorkOnClose` is awaited after the status update, activity row and notifications. If its update throws, the tool returns the generic error although the task is closed, and `revalidateTask(ctx)` never runs, so other clients keep the old status until something else refreshes.
- Fix: wrap the call in try/catch that logs "[agent-work] close hook failed", so `revalidateTask` always runs. Add the missing test "a session closing an already-closed task (changed: false) clears its claim" to `lib/services/task-service-write.test.ts` (ledger T4).

**M2. `start_session` end-and-restart: no refresh, and a parallel call fails with the generic error.**
- Where: `lib/agent-sessions.ts:419-460`.
- Failure: the restart path clears the old session working state (`endSessionRows`) but, unlike `endConnectionSession` (lines 475-482), refreshes nothing, so task panels and the Agents page keep showing the old claim as live. Two parallel `start_session` calls on one connection both try a plain insert; the loser hits the partial unique index and the model sees "Something went wrong".
- Fix: return the workspace ids from the transaction and call `refreshWorkspace` for each with the Agents path, as `endConnectionSession` does. Use `.onConflictDoNothing().returning(...)` on the insert and, when nothing comes back, re-select the active session with `selectActiveSession` and return it (`renamed: false`). Ledger T2 and T9 items.

**M3. The 10-claim limit is racy and counts the wrong claims; the live-row update has no `working_since` guard.**
- Where: `lib/services/agent-assignment-service.ts:319-399`.
- Failure: the count and the upsert are separate statements with no lock, so parallel `start_work` calls can pass 10. The count also includes claims on tasks a person closed or trashed (their `working_since` stays set), which blocks new work for up to 30 minutes. The resumed-path update (lines 333-345) does not require `working_since is not null`, so a `stop_work` racing it leaves `resumed: true` reported for a stopped claim.
- Fix: run the select, count and upsert in `db.transaction` and take `pg_advisory_xact_lock(hashtext(agentId))` first. Join the count to `task` and `list_status` and count only open, non-deleted tasks. Add `isNotNull(taskAgentAssignee.workingSince)` to the resumed update and fall through to a fresh start when it matches nothing. Ledger T4 items.

**M4. The task panel drops "via <named agent>" for the reporter.**
- Where: `components/task/task-detail-panel.tsx:697-703`.
- Failure: `loadTaskDetail` sends `reporterAgent.via`, but the panel builds the reporter with `authorDisplay` and never applies it, so a task created by a session of a named agent reads "for <owner>" without "via <agent>". Comments and the feed show it.
- Fix: wrap the result: `withVia(authorDisplay({ ... }), reporterAgent?.via)` (import `withVia` from `@/lib/author`). Ledger merge item.

**M5. Text cleaning has gaps: zero-width characters, work notes, token names.**
- Where: `lib/agent-sessions.ts:116-144` (`cleanText`), lines 105-112 (`defaultSessionName`), `lib/services/agent-assignment-service.ts:301` (`startWork` note).
- Failure: U+200B, U+2060 and U+FEFF survive, so a name with a hidden zero-width space looks like another session name. The work note, shown on the task panel, the Agents page and in `get_task`, is only trimmed, so it can carry bidi overrides and control characters. The default name is built from the raw token or agent name.
- Fix: add 0x200B, 0x2060 and 0xFEFF to `BIDI_MARK_CODE_POINTS` (keep U+200D for emoji). Export `cleanText` (or move it to `lib/agent-limits.ts`) and apply it to the note in `startWork` and to the base in `defaultSessionName`. Extend `agent-sessions.test.ts` and `agent-assignment-service.test.ts`. Ledger T2 item.

**M6. Removing a member or deleting an account leaves that user agents "Working now".**
- Where: `app/actions/workspace.ts:1246-1259` (`removeMember`), `lib/user-deletion.ts:88-123` (`purgeUser`).
- Failure: `removeMember` revokes only named-agent tokens. The removed user sessions stay active and their claims keep showing under "Working now" for up to 30 minutes in a workspace they can no longer open. `purgeUser` deletes the tokens but leaves the sessions active and the claims live the same way.
- Fix: in the `removeMember` transaction, clear `working_since` and `note` on `task_agent_assignee` rows with `workspace_id = W` whose agent has `owner_user_id = removedUserId`; the existing `refreshWorkspace` call then covers it. In `purgeUser`, set `ended_at` on the user sessions (`kind = session`, `ended_at is null`) and clear their claims, inside the existing transaction. Assignments stay, as Ruling 8 keeps them on any ended session. Add a line to the CLAUDE.md "Account Deletion" block and to `docs/agents.md` "Deletion".

**M7. "Only mine" hides tasks your agent shares with another owner agent.**
- Where: `lib/services/agents-overview.ts:380-385`, `components/agents/agents-model.ts:31-40`.
- Failure: an assigned task gets one `ownerUserId`, the first live agent owner. If my session and a colleague session are both on it and theirs leads, "Only mine" drops the task and "Your agents" never lists it.
- Fix: add `ownerUserIds` (distinct owners of the shown agents) to `OverviewAssigned`. Filter with `row.ownerUserIds.includes(viewerId)` and, under "Only mine", group the row under the viewer. Keep `ownerUserId` as the lead for "Everyone". Add a test to `agents-model.test.ts`.

**M8. A session label and name follow it into every workspace and project it touches.**
- Where: `lib/services/agent-assignment-service.ts:558-604` (task chips, `get_task`), `lib/services/agents-overview.ts:167-188`.
- Failure: one session on an unrestricted personal token can work in two workspaces, or in a private project and a shared one. Its label (for example "Fixing the Acme pricing leak") is shown on every task it is assigned to, so people (guests with access to the task included) read a label written about work in a project or workspace they can not open.
- Fix: say so where the agent sets it. Add to the `start_session` description (`lib/mcp/server.ts:1976`): "The name and label are shown on every task this session is on, to everyone who can see that task." Add the same sentence to `docs/agents.md` (Sessions) and `docs/mcp-user-guide.md`.

**M9. `list_agent_tasks` misleads in two cases.**
- Where: `lib/mcp/server.ts:730-775`.
- Failure: with `sessionAttachFailed` on a named-agent token the read runs as the named agent and lists its tasks, not the session ones, and the model can not tell. The description says "Use it to pick up where you left off", but a new connection is a new session with no assignments (`docs/agents.md:214`), so it returns nothing after a reconnect.
- Fix: in `define`, return `SESSION_ATTACH_ERROR` for this tool when `options.sessionAttachFailed` (add a `needsSession: true` flag on the def rather than a name check). Reword the description: "List the tasks assigned to this agent session (a new connection starts a new session with none), or to this named agent when the client keeps no session ..." Ledger T3 item.

**M10. The idle sweep can end a session that was touched a moment ago.**
- Where: `lib/agent-session-sweep.ts:33-53`.
- Failure: the outer UPDATE with `id IN (subquery)` re-checks only the id list after waiting on a row lock, so a session touched between the subquery snapshot and the update is still ended. Its working state is cleared while it is active.
- Fix: repeat `eq(agent.kind, "session")`, `isNull(agent.endedAt)` and `lt(agent.lastSeenAt, cutoff)` in the outer WHERE. Do the same for the purge outer WHERE (`isNull(agent.firstWriteAt)`), which costs nothing. Ledger T5 item.

**M11. Unstable order on the Agents page.**
- Where: `lib/services/agents-overview.ts:265` and line 434.
- Failure: rows with the same `working_since` or the same `created_at` can swap between refreshes, so the page jumps every 60 s.
- Fix: add `asc(taskAgentAssignee.id)` after `desc(taskAgentAssignee.workingSince)`, and `desc(activityLog.id)` after `desc(activityLog.createdAt)`. Ledger T6 item.

**M12. `lib/services/agents-overview.ts` checks access through `lib/permissions` with a user id.**
- Where: `lib/services/agents-overview.ts:36` and line 212.
- Failure: CLAUDE.md ("Agents as Authors", Access) says code in `lib/services` checks access only through the `actor*` wrappers with an `Actor`. It gives the same answer today for a web viewer, but the next caller that passes an agent owner id would skip the grant cap.
- Fix: take a viewer `Actor` (`webActor(session)` from the page) and call `actorAccessibleSpaceIds(viewer, workspaceId)`. Use `viewer.userId` for `isMe`. Tests keep their order (same single select).

**M13. CLAUDE.md overstates "nothing visible changes".**
- Where: `CLAUDE.md:262`.
- Failure: the `start_session` end-and-restart path ends a session that wrote and clears its claims, which is visible. The sentence covers all `start_session` calls.
- Fix: "Lazy session creation, `touchSession` and an in-place `start_session` rename (a session that has not written) do not call `refreshWorkspace`: nothing visible changes. Ending a session (`end_session`, DELETE, the `start_session` restart path) does." Ledger T9 item.

**M14. Agents page row and guard test gaps.**
- Where: `components/agents/agent-task-row.tsx:46`, `lib/page-guards.test.ts:189-220`.
- Failure: a long title without spaces (a URL) overflows the row, since `line-clamp-2` does not break words. The guard tests never pin that MCP off wins over a non-member (should be not found, not a redirect that confirms the workspace exists).
- Fix: add `break-words` to the title link. Add a test "MCP off and not a member is not found". Ledger T7 items.

**M15. Focus ring token is undocumented.**
- Where: `components/agents/agent-task-row.tsx:46`, `components/task/task-agents-block.tsx:197`; `CLAUDE.md:69` lists `ring-ring`.
- Failure: the new custom focus rings use `ring-base-content` (the UI reviewer measured `ring-ring` below 3:1 in dark mode), while the primitives use `ring-ring/20`. The next contributor will either revert it or copy it without knowing why.
- Fix: add one sentence to the CLAUDE.md UI Consistency block: "Custom focusable elements outside `components/ui/` use `focus-visible:ring-2 ring-base-content` with a `ring-offset-base-100` offset; `ring-ring` is below 3:1 on dark backgrounds." Ledger T7 item.

**M16. `SESSION_UNAVAILABLE_ERROR` lives in a db-importing module.**
- Where: `lib/agent-sessions.ts:29-36`, imported by `lib/services/agent-assignment-service.ts:37`.
- Failure: the services import `agent-sessions` (db, env, refresh) only for a string; a client component can not reuse the copy, and the plan names `lib/agent-limits.ts` as the home of client-safe values.
- Fix: move the four message constants to `lib/agent-limits.ts` and re-export them from `lib/agent-sessions.ts`. Ledger T3 item.

## Ledger triage: every "Final-wave:" item

| # | Ledger line | Item | Decision | Reason |
|---|---|---|---|---|
| 1 | T5 (25) | End-idle outer WHERE recheck | Fix | M10: a concurrent touch is lost to the IN-list recheck. |
| 2 | T5 (25) | DEPLOYMENT note on migrate-before-app and the lock window | No change needed | Present: DEPLOYMENT.md section 8, "Upgrading to 0.11.0". |
| 3 | T5 (25) | Docs: write-less purge about 32 h after last use | No change needed | Present: CLAUDE.md:261 and docs/agents.md:356. |
| 4 | T5 (25) | Local DBs at the old 0045 must reset | No change needed | Present: last line of the DEPLOYMENT.md 0.11.0 block. |
| 5 | T6 (27) | Tie-breaks on loadWorking and loadDone | Fix | M11. |
| 6 | T2 (30) | Strip U+200B, U+2060, U+FEFF in cleanText, keep U+200D | Fix | M5, extended to notes and default names. |
| 7 | T2 (30) | start_session restart insert: onConflictDoNothing and re-select | Fix | M2. |
| 8 | T3 (34) | list_agent_tasks refuses when sessionAttachFailed | Fix | M9. |
| 9 | T3 (34) | Wrap assign/remove and the activity log in one transaction | Accept | `writeActivityLog` never throws and always writes through `db` (lib/activity-log.ts:86-98, comment "fire-and-forget, never block the main action"). There is no partial-failure error path to close, and a tx-aware variant would break that repo-wide contract. |
| 10 | T3 (34) | Move SESSION_UNAVAILABLE_ERROR to lib/agent-limits.ts | Fix | M16. |
| 11 | T7 (37) | page-guards test: MCP off and non-member is not found | Fix | M14. |
| 12 | T7 (37) | break-words on the title (agent-task-row.tsx:46) | Fix | M14. |
| 13 | T7 (37) | Reconcile ring-base-content with the primitives ring-ring | Fix | M15 (document the exception). |
| 14 | T4 (40) | Test: CLOSED with changed:false clears the claim | Fix | M1 (no such test in task-service-write.test.ts). |
| 15 | T4 (40) | try/catch around endWorkOnClose | Fix | M1; a throw also skips revalidateTask. |
| 16 | T4 (40) | Advisory xact lock on the 10-claim count | Fix | M3. |
| 17 | T4 (40) | working_since guard on the startWork live-row update | Fix | M3. |
| 18 | T9 (44) | CLAUDE.md: narrow "nothing visible changes" | Fix | M13. |
| 19 | T9 (44) | start_session restart path calls refreshWorkspace | Fix | M2. |
| 20 | T9 (44) | touchWork reviving a stale claim | Fix | I2, by limiting the heartbeat to live claims (then no refresh is needed). |
| 21 | T9 (44) | Verify T8 against the Ruling 17 surface list | No change needed | Verified: chips in list rows, board cards, the sprint list view (and sprint board cards per the T8 ruling), task panel and full page, and `get_task`; none in backlog, closed sprint, calendar, search, My Tasks, CSV or filters. |
| 22 | Merge (50) | reporterAgent.via not passed to authorDisplay in task-detail-panel | Fix | M4. |

Ruling lines read: ledger lines 3, 4, 13, 20, 32, 39, 41, 46 and 50. None conflicts with a fix above. The fail-closed ruling (line 20) and Ruling 4 ("limiter down runs without a session") meet without a gap, because the write limiter also fails closed (`lib/mcp/server.ts:554-560`).

## Declined to judge

- Ruling 6 (personal-token MCP writes now show the session, not the person, in the app): owner ruling. I1 covers only titles that leave the app.
- Ruling 4 (over 300 sessions an hour, calls run as the token): owner ruling.
- Rulings 8 and 9 (assignments of ended sessions stay forever, so "Assigned to agents" and task chips accumulate ended sessions): owner rulings; the cost is clutter, not data risk.
- Ruling 16 (a later human re-close removes a task from "Done by agents"): owner ruling.
- Whether Claude Code echoes the server-issued `Mcp-Session-Id` in stateless mode: proven only with the SDK client in tests; the ledger plans a post-deploy check. If it does not, every write runs as the token, as in 0.10.0.
- `loadDone` reads the last 7 days of agent status changes across all workspaces before filtering to one: fine for a self-hosted instance, not measured for a large multi-tenant one.
- A deadlock between 0045 and an old app still serving traffic during migrate: the documented failure mode (rollback, rerun) covers it.
- Status pill contrast (`color` + `18` alpha): owner ruling (ledger line 32).
- Sessions with a null workspace outlive a workspace deletion as orphan rows: documented in docs/agents.md:186.

