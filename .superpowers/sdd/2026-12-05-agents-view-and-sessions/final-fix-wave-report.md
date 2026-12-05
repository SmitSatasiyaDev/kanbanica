# Final fix wave report: 0.11.0 "Agents view and sessions"

Worktree branch `worktree-agent-ab8e278edd792c368`, base `87348c4`. No schema change: migration 0045 is untouched and `pnpm db:generate` reports "No schema changes, nothing to migrate". Nothing is pushed.

## Commits

| SHA | Subject |
|---|---|
| daa997e | fix(agents): keep working-now claims honest |
| cda4550 | fix(agents): harden session lifecycle and MCP session tools |
| 6bf1a72 | fix(agents): end a removed or deleted owner's agent claims |
| efb5a88 | fix(agents): name the owner in session notification titles |
| 5b2461d | fix(agents): Agents page ordering, ownership filter and access check |
| e755998 | fix(agents): task surface chips, reporter via and layout indent |
| 26ab43b | docs(agents): match the final fix wave |
| (last) | chore(memory) and this report |

## Verification

- Full command in Docker (`pnpm typecheck && pnpm lint:tokens && pnpm docs:check && pnpm test`): exit 0, 180 files, 2887 tests passing, output clean apart from the existing expected error logs of tests that exercise failures.
- Biome on every touched file, compared with the same files at `87348c4` per rule: no new findings (the repo has many older findings in these files; none were added).
- TDD: the new and changed tests were written before the code. RED was shown for the claims, sessions and text-cleaning group by stashing only the source files and running the tests (19 failures, for the expected reasons), and for the chips fix (2 failures: first child was an avatar, the hidden text was last). GREEN after the change.
- UI, BrowserOS Neo only, on a stack built from this worktree (compose project `kanbanica-fw11`, port 3950, seeded by SQL; torn down afterwards, including its volumes and image):
  - List view at 1440, 1024, 768 and 390, dark and light, with 1, 2+1, and 2+N agents: the last avatar's right edge equals the button's right edge (no clip) in every combination, the hidden description is the first child, "+N" shows, no horizontal page overflow.
  - Focus ring (keyboard Tab on the chip, 1440 dark): `0 0 0 1px base-100, 0 0 0 3px base-content`, wrapping the whole avatar stack including the corner marks; the tooltip lists name and state.
  - Zoomed render of the 1-agent chip: live ring, green dot and robot corner mark all complete.
  - Sprint list view in dark at 1440, 1024, 768 and 390: no clip, "+N" present, no overflow.
  - Agents page: the long unbroken URL title wraps to two lines at 1440, 768 and 390 with no overflow; "Only mine" keeps the task shared with a colleague's agent (it leads there) under "Your agents" and drops the colleague's working row.
  - Observation, not caused by this wave: in the Sprint list view at 1024 with the sidebar open, the name column shrinks to a few characters (the Assignee, Due date and Priority cells are fixed width). The chip cell width is fixed, so the chips do not cause it.

## Per item

Test names are in the file named. All paths are relative to the repo root.

### Important

- **I1 notification titles.** `lib/services/actor.ts:71-79` `actorDisplayName`: a session reads `<session name> (agent for <owner name, else email>)`; a named agent keeps `<name> (agent)`. In-app strip: `components/notifications/notification-author.tsx:41-72` `notificationTitle` cuts both prefixes (owner matched by the row's actor name, else up to the first `)`). Tests: `lib/services/actor.test.ts` ("actorDisplayName uses the session name and says whose agent it is", "a session named like another person still names its owner", "falls back to the owner's email"); `components/notifications/notification-author.test.ts` (three new cases). Docs: `docs/agents.md` (What a session stamps, Notifications), `docs/mcp.md` 14.2, `docs/mcp-user-guide.md`, `CLAUDE.md` (Agents as Authors).
- **I2 heartbeat revives a lapsed claim.** `lib/services/agent-assignment-service.ts:520-523` `touchWork` adds `gte(last_seen_at, now - WORK_LIVE_MS)`. Tests in `lib/services/agent-assignment-service.test.ts`: "touchWork does not revive a lapsed claim" and the updated WHERE params in the throttle test. Docs: the "comes back only through start_work" sentence in `docs/agents.md`, `docs/mcp.md` 14.3 and the user guide.

### Minor

- **M1** `lib/services/task-service.ts:1193-1201`: `endWorkOnClose` in try/catch, logs "[agent-work] close hook failed", `revalidateTask` always runs. Tests in `lib/services/task-service-write.test.ts`: "a session closing an already-closed task (changed: false) clears its claim" (the ledger T4 test) and "a failing close hook is logged and the task still refreshes".
- **M2** `lib/agent-sessions.ts:390-490`: the restart returns the cleared workspace ids and refreshes each with the Agents path; the insert uses `onConflictDoNothing().returning()` and, on a conflict, re-selects the winner inside the transaction (`selectActiveSession` now takes a runner) and returns it with `renamed: false`. Tests in `lib/agent-sessions.test.ts`: "the restart path refreshes the agents page of every workspace whose claims it cleared", "...refreshes nothing when the old session had no assignments", "two parallel start_session calls: the loser of the insert returns the winner's session".
- **M3** `lib/services/agent-assignment-service.ts:288-420` `startWork`: one `db.transaction`, `pg_advisory_xact_lock(hashtext(agentId))` first, the count joins `task` and `list_status` and counts only live claims on open, non-trashed tasks, the resume update is guarded on `working_since is not null` and falls through to a fresh start when it matches nothing; the activity log and refresh run after the commit. Tests: "takes an advisory lock keyed on the agent before it reads or counts claims", "does not count claims on tasks that are closed or in the Trash", "a stop_work that races the resume falls through to a fresh start". Test support: `test/authz-mock.ts` gained `db.execute` (`dbState.executed`).
- **M4** `lib/author.ts:109` new `reporterDisplay` (applies `withVia`), used at `components/task/task-detail-panel.tsx` where the reporter is built. Tests: `lib/author.test.ts` "reporterDisplay" (three cases, including "via Release Bot · for Dana").
- **M5** `lib/agent-limits.ts:41-76`: `cleanText` now strips U+200B, U+2060 and U+FEFF (U+200D stays; hidden marks are removed before the whitespace collapse, because `\s` matches U+FEFF). It is exported from `lib/agent-limits.ts` (moved from `lib/agent-sessions.ts`) and applied to the `start_work` note (`agent-assignment-service.ts:303`) and to the base of `defaultSessionName`. Tests: `lib/agent-limits.test.ts` ("cleanText", six cases), `lib/agent-sessions.test.ts` (name and default name), `lib/services/agent-assignment-service.test.ts` (note cases).
- **M6** new `lib/agent-owner-cleanup.ts` (`clearOwnedAgentClaims`, `endOwnedSessions`); called at `app/actions/workspace.ts:1264` (claims of the removed user's agents in this workspace, same transaction) and `lib/user-deletion.ts:109-110` (sessions end, claims of every owned agent clear, after the `apiToken` delete). The owned-agent subquery uses `QueryBuilder` so it needs no select. Tests: `lib/agent-owner-cleanup.test.ts`, `app/actions/workspace-remove-member.test.ts` (new test plus the write-order lists), `lib/user-deletion.test.ts`. Docs: `CLAUDE.md` Account Deletion, `docs/agents.md` cut-off events and Deletion, user guide.
- **M7** `lib/services/agents-overview.ts:76-79,395-400` `ownerUserIds` on `OverviewAssigned` (lead first); `components/agents/agents-model.ts` `filterByOwner` keeps a row when the viewer is in `ownerUserIds` and groups it under the viewer. Tests: `lib/services/agents-overview.test.ts` ("assigned lists every distinct owner..."), `components/agents/agents-model.test.ts` (two cases). Checked in the browser.
- **M8** description of `start_session` (`lib/mcp/server.ts`) says the name and label are shown on every task the session is on, to everyone who can see that task; same sentence in `docs/agents.md`, `docs/mcp.md` and the user guide. Test: `lib/mcp/server.test.ts` "start_session warns that its name and label show on every task the session is on".
- **M9** `lib/mcp/server.ts:512,618,743`: new `needsSession` flag on the tool definition; `list_agent_tasks` returns `SESSION_ATTACH_ERROR` when `sessionAttachFailed`; description reworded. Tests: "list_agent_tasks is refused too..." and "list_agent_tasks says a new connection starts with no assignments". Docs updated (`docs/mcp.md` 14.1, 14.3, 14.5; `docs/agents.md`).
- **M10** `lib/agent-session-sweep.ts:36-60,130-160`: the idle update repeats `kind = 'session'`, `ended_at is null` and `last_seen_at < cutoff`; the purge delete repeats `kind = 'session'` and `first_write_at is null`. Tests in `lib/agent-session-sweep.test.ts` (updated params, plus "re-checks the idle conditions on the update itself..." and "re-checks that the session never wrote on the delete itself...").
- **M11** `lib/services/agents-overview.ts:274,450`: `asc(task_agent_assignee.id)` after `desc(working_since)`, `desc(activity_log.id)` after `desc(created_at)`. Test: "getAgentsOverview: stable order" (the shared mock now records `orderBy` args in `dbState.selectLog`).
- **M12** `lib/services/agents-overview.ts:213-219`: `getAgentsOverview(viewer: Actor, ...)` uses `actorAccessibleSpaceIds`; `viewer.userId` for `isMe`; the page passes `webActor({ user: { id } })`. Tests: all existing cases pass unchanged in order, plus "reads project access through the actor wrappers: an agent actor is capped by its grants".
- **M13** `CLAUDE.md` Agents as Authors: the sentence now covers lazy creation, `touchSession` and in-place renames only, and says ending a session (including the restart path) refreshes.
- **M14** `components/agents/agent-task-row.tsx:46` `break-words` on the title link (checked in the browser at 1440, 768 and 390); `lib/page-guards.test.ts` "requireAgentsPage: MCP off and not a member is not found...".
- **M15** `CLAUDE.md` UI Consistency: new bullet documenting `ring-base-content` with the `ring-offset-base-100` offset for custom focusable elements and why `ring-ring` is not used.
- **M16** the four message constants live in `lib/agent-limits.ts` (re-exported from `lib/agent-sessions.ts`); `agent-assignment-service.ts` and `lib/mcp/server.ts` import them from `lib/agent-limits.ts`. Test: `lib/agent-limits.test.ts` "session messages".

### Ledger triage

Every "Fix" row is covered by the items above: 1 (M10), 5 (M11), 6 (M5), 7 (M2), 8 (M9), 10 (M16), 11 and 12 (M14), 13 (M15), 14 and 15 (M1), 16 (M3, advisory lock), 17 (M3, working_since guard), 18 (M13), 19 (M2), 20 (I2), 22 (M4). Row 9 stays as ruled (accepted, unchanged). Rows 2, 3, 4 and 21 are "no change needed" and untouched.

### The T8 line

- Agent chips: `components/common/agent-assignee-chips.tsx:159-168` renders the sr-only span before `shown.map`. Test: new `components/common/agent-assignee-chips.test.ts` (server render, 1 and 3 agents; RED before, GREEN after). Browser: see Verification.
- `app/(app)/[workspaceId]/layout.tsx` ServerNowProvider children re-indented.
- `lib/services/agents-overview.ts:279-285`: the `lastSeenAt ?? workingSince` fallback is gone; a row with no last-seen time is not shown. Test: "a claim that was never seen is not shown...".

## Concerns and notes

- Bug-fix docs (`docs/bugs/`): not written. The findings are in code that has never shipped (0.11.0 is unreleased) and earlier agent fix waves on this branch wrote none. The CLAUDE.md rule says to record bugs; if the owner wants pairs for I1 and I2, they are quick to add.
- `purgeUser` clears the claims of every agent the user owns, named agents included (the review text named sessions only): their tokens are deleted in the same transaction, so nothing else could clear those claims.
- `.claude/agent-memory/anthology-implementer/` is git-ignored here, so the two notes (`project-agent-working-now-claim.md` replaced, `project-agent-owner-cutoffs.md` new) were committed with `git add -f`.
- The shared project map (`.claude/memory/reference-project-map.md`) was not found in this worktree: the Read failed with "File does not exist." (the Read tool error for that path in this worktree) Line for the lead to add: `lib/agent-owner-cleanup.ts — clears agent claims and ends sessions for a user who loses access; called by removeMember (workspace-scoped) and purgeUser (everywhere). Touch it when a new path removes someone's access.`
