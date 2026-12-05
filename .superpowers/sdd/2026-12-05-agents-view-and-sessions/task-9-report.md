# Task 9 report: docs and CLAUDE.md block

Status: DONE_WITH_CONCERNS. Docs only; no code or components edited. CLAUDE.md: the "Proposed CLAUDE.md changes" below were applied at the coordinator's request, in a separate commit (`docs(claude): agent sessions, assignment and the Agents page`). The "What" bullet keeps the named-agent details of the old bullet (Settings → Agents path, actions, logic, cap of 25), and the "Account Deletion" Agents bullet gained the sessions sentence.

## What changed

- `docs/agents.md`: rewritten around 0.11.0.
  - Status 0.11.0.
  - First section "Sessions: self-registered agents": the signed `Mcp-Session-Id` flow, lazy creation, the 300/hour limit, fail closed, `DELETE`, naming and cleaning, access (identity only), stamping, lifecycle, a limits table.
  - "Named agents": the 0.10.0 content under one heading, with the `kind = 'agent'` filter (Ruling 18).
  - "Agent assignees and working now": who assigns, `start_work` / `stop_work`, the heartbeat, the close hook, no timers.
  - "Agents page": guards, sections, grouping, caps, scoping to the viewer's projects, the Done rule.
  - "Scale and disposal": null-workspace sessions that wrote are kept; never-wrote sessions purged about 32 hours after last use; job `agents.session-sweep` every 15 minutes; the hard purge guard; the index table.
  - "Data model": new `agent` columns, `task_agent_assignee`, migration 0045 and its two non-additive statements, dev reset.
  - "The reserved meta key" (`agentId` versus `targetAgentId`).
  - Every "agents can't be assigned" statement replaced; tests table updated; API shapes gained `via`, `session`, `agentAssignees`.
- `docs/mcp.md`: Actor type, section 3 (methods, session header, DELETE checks), section 5.1 (six rows, `agentAssignees`, 32 tools), 5.2 (idempotent hints), 11.1 (`assignSelf`), section 13 (`via`/`session`, log line), new "## 14. Agent sessions (0.11.0)".
- `docs/mcp-user-guide.md`: intro line, tool rows, new "## Agent sessions", "## Named agents" with the assignment sentence fixed.
- `docs/permission-model.md`: Agents page row, Edit row gains "Remove an agent from a task", section 9a "Sessions (0.11.0)", tests row.
- `DEPLOYMENT.md` section 8: new "Upgrading to 0.11.0 (migration 0045, agent sessions)" (lock_timeout, five index builds, metadata-only agent changes, worker needed, dev reset).
- Memory note saved: `.claude/agent-memory/anthology-docs-writer/reference-sdd-briefs-in-main-checkout.md`.

## Verification

- Tool count: `grep -c '^  define("' lib/mcp/server.ts` gives 32 (26 + start_session, end_session, assign_agent, list_agent_tasks, start_work, stop_work).
- Every claim was read against the merged code: `lib/agent-sessions.ts`, `app/api/mcp/route.ts`, `lib/mcp/server.ts`, `lib/services/agent-assignment-service.ts`, `lib/agent-session-sweep.ts`, `lib/services/agents-overview.ts`, `db/schema/agent.ts`, migration 0045 SQL, `lib/page-guards.ts`, `components/workspace/workspace-shell.tsx`.
- `docker run --rm -v "$PWD":/w -w /w node:26-bookworm-slim node scripts/sync-readme.mjs --check` (what `pnpm docs:check` runs): "README's image-tag block is already in sync with package.json." No pnpm install needed. `pnpm docs:sync` not needed.
- All test files named in the tests tables exist (checked with `test -f`).
- Humanizer pass: no dashes, no contrast formulas, no closers in new prose. The user guide keeps bold lead-ins ("Name the session.") because that file already uses them.

## Proposed CLAUDE.md changes (for the lead to apply)

Replace the "What" bullet of "### Agents as Authors" with the first bullet, and append the rest. This is the brief's block with four corrections found in the code (marked after the block).

```markdown
- **What:** two kinds of `agent` rows (`db/schema/agent.ts`), never Better Auth users. **Sessions** (`kind = 'session'`, the default): every MCP connection registers itself — the route signs an `Mcp-Session-Id` on `initialize` (`<uuid>.<HMAC>`, bound to the token) and `withConnectionSession` (`lib/agent-sessions.ts`) maps (token, connection) to a session row on the first `tools/call`. Disposable, unlisted, renamed with `start_session`, ended by `end_session`, `DELETE /api/mcp`, or 8 h idle. The `agents.session-sweep` job (every 15 min) ends idle ones and deletes sessions that never wrote (`first_write_at` null) about 32 h after last use; sessions that wrote are kept for history, and the purge never deletes a session that history points at. **Named agents** (`kind = 'agent'`, 0.10.0): admin-managed bots with grants in Settings → Agents; every named-agent query adds `eq(agent.kind, "agent")`.
- **Identity vs access:** `actor.session` is identity only; access stays `actor.userId` capped by `actor.agent` grants. `actorAgentId(actor)` returns the session first, so all authorship stamps record it. Readers add a `parent_agent` alias join for "via <named agent>". A forged, foreign or missing connection id is ignored (the call runs as the token). If a verified id's session can't be attached (database error), every write tool fails closed with a fixed error and reads still run; over the 300/hour creation limit the call runs without a session.
- **Assignment and working now:** `task_agent_assignee` (separate from people-only `task_assignee`), logic in `lib/services/agent-assignment-service.ts`. Agents assign themselves (`create_task` default, `start_work`, `assign_agent`); people only remove (Edit). Working = `working_since` set + `last_seen_at` within 30 min + session not ended; any successful agent call naming a `taskId` touches it. Not the time-tracking timer. Never put another agent's id under `meta.agentId` (it is lifted into `activity_log.agent_id`); use `targetAgentId`.
- **Agents page:** `/[workspaceId]/agents` (sidebar after My Tasks; MCP on, non-guests, `requireAgentsPage`), `getAgentsOverview` (`lib/services/agents-overview.ts`), grouped by owner, always limited to the viewer's accessible projects. No page lists sessions.
```

Corrections to the brief's block:

1. Added "(`<uuid>.<HMAC>`, bound to the token)" and the purge timing and the history guard, from the ledger.
2. Added the fail-closed and forged-id sentence to "Identity vs access" (ledger ruling).
3. "any agent call naming a `taskId`" became "any successful agent call", because a failed call does not touch (`define` in `lib/mcp/server.ts`).
4. "Agents page" gained `requireAgentsPage`.

Also suggest, in "Account Deletion", the "Agents:" bullet: add "Sessions are `agent` rows too and stay (owner shown as Deleted User); `purgeUser` doesn't touch them."

Project map lines:

- `lib/agent-sessions.ts`: connection-session registry (`newConnectionId`, `verifyConnectionId`, `withConnectionSession`, `findConnectionSession`, `startNamedSession`, `endConnectionSession`, `markSessionWrite`); used by `app/api/mcp/route.ts` and `lib/mcp/server.ts`.
- `lib/agent-limits.ts`: pure constants for sessions, working now, the Agents page and the sweep.
- `lib/services/agent-assignment-service.ts`: agent assignees and the working-now claim; used by `task-service.ts`, `lib/mcp/server.ts` and `app/actions/agent-assignee.ts`.
- `lib/agent-session-sweep.ts` + `lib/worker/handlers/agent-session-sweep.ts`: job `agents.session-sweep`.
- `lib/services/agents-overview.ts`, `components/agents/*`, `app/(app)/[workspaceId]/agents/page.tsx`: the Agents page.
- `docs/agents.md`, `docs/mcp.md` section 14: the product and MCP sides of sessions.

## Concerns

1. Claude Code echoing `Mcp-Session-Id` is unverified (Task 2 verified the SDK client only; the real check is planned after deploy). The user guide and the fixed error text both say Claude Code keeps its session. If the check fails, update `docs/mcp-user-guide.md` ("Good to know") and the error text.
2. Task 8 (UI) isn't merged here. The docs describe the display ("<name>", Agent badge, "via <agent> · for <owner>"), the remove-an-agent control on the task and the feed labels from the plan's copy. Check them against Task 8 after the merge: `docs/agents.md` "Display" and "Who assigns", `docs/mcp-user-guide.md` "See what agents are doing".
3. The ledger lists final-wave changes not on this branch, so the docs describe today's code: `SESSION_UNAVAILABLE_ERROR` still lives in `lib/agent-sessions.ts`; `list_agent_tasks` does not yet refuse when the session attach failed (it is a read tool, so it runs as the token); `cleanText` does not yet strip U+200B, U+2060 and U+FEFF; `start_session` end-and-restart still uses a plain insert. Recheck "Names and labels" and "fail closed" after the final wave.
4. The doc says a failed claim does not touch and that `end_session` without a session returns `{ ended: false }`; both read from code and covered by tests, not run against a live server.
5. `DEPLOYMENT.md` and the dev-database reset note are beyond the brief's file list; the lead asked for them.
6. CHANGELOG is untouched (Task 10 releases).

## Fix round 1

All six review items fixed in one commit (`docs(agents): fix review round 1 for the agent session docs`).

1. `docs/mcp.md` 14.5 table and closing sentence, `docs/agents.md` "Names and labels" and the `start_work` note line: the schema caps (`name` 60, `label` 200, `note` 280) reject over-long input in the SDK before the handler runs. The fixed texts are described as a second check on the cleaned or trimmed text. "Names are 1 to 60 characters." is shown over MCP only for a name that is empty after cleaning.
2. `docs/agents.md`: new "Where agent assignees show" list from Ruling 17 (task detail panel and full page, List rows, Board cards, the Sprint list view, MCP `get_task`; not the Backlog, closed sprint view, Calendar, search palette, My Tasks, CSV export or filters). Task 8 will confirm it in the UI.
3. `DEPLOYMENT.md`: the locks are held until the whole 0045 transaction ends, the FK additions also take SHARE ROW EXCLUSIVE on `task` and `workspace`, and the write window is the time to run the whole file, short because 0045 is small.
4. `docs/agents.md`: "live ones first" is now "sessions that haven't ended first".
5. `docs/mcp-user-guide.md` "Good to know": `end_session` without a session answers that nothing ended, no error. `start_session` is now listed among the tools that error without an agent identity (matches `docs/mcp.md`: it returns the no-session error).
6. `CLAUDE.md` Agents bullet: lazy session creation, `touchSession` and `start_session` renames deliberately don't call `refreshWorkspace`, so the "Real-time Sync" rule isn't contradicted.

Check: `docker run --rm -v "$PWD":/w -w /w node:26-bookworm-slim node scripts/sync-readme.mjs --check` (what `pnpm docs:check` runs): "README's image-tag block is already in sync with package.json."
