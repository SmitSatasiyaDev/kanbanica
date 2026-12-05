### Task 9: Docs and CLAUDE.md

**Files:**
- Modify: `docs/agents.md`, `docs/mcp.md`, `docs/mcp-user-guide.md`, `docs/permission-model.md`
- `CLAUDE.md`: the lead applies the block below. The implementer doesn't edit CLAUDE.md.

**Content:**
- `docs/agents.md`:
  - Status 0.11.0.
  - New first section "Sessions: self-registered agents" (Rulings 1–10).
  - "Named agents" for the 0.10.0 content (Ruling 18).
  - "Agent assignees and working now" (11–14).
  - "Agents page" (15–17).
  - "Scale and disposal" (9, 20).
  - The data model rows for the new `agent` columns, `task_agent_assignee`, migration 0045 and its two non-additive statements.
  - The reserved meta key (19).
  - Replace every "agents can't be assigned" statement, and update the tests table.
- `docs/mcp.md`: new "## 14. Agent sessions (0.11.0)":
  - The `Mcp-Session-Id` flow, the signed connection id, lazy creation, `DELETE`.
  - `actor.session` versus `actor.agent`.
  - The six new tools, `assignSelf`, the heartbeat.
  - Tool count 32.
  - `get_task` additions (`agentAssignees`, comment `session` / `via`).
  - Update the §5.1 tool list and §3 Endpoint (`DELETE` now ends a session; `GET` stays 405).
- `docs/mcp-user-guide.md`: "## Agent sessions", for Claude Code users:
  - Every connection becomes an agent session automatically; nothing to set up.
  - Name it with `start_session` (example prompt).
  - Call `start_work` / `stop_work`; `complete_task` ends work.
  - Pick up again with `list_agent_tasks`.
  - Writes through a personal token now show as the session, with "for <you>".
- `docs/permission-model.md`:
  - Section 2 row "Remove an agent from a task | Edit on the project".
  - "See the Agents page | yes | yes | yes | no".
  - Section 9a: a session's access equals its token's; `actor.session` is identity only; the Agents page filters by the viewer's access.

**Proposed CLAUDE.md block** (the lead replaces the "What" bullet of "### Agents as Authors" with the first bullet below and appends the rest):

```markdown
- **What:** two kinds of `agent` rows (`db/schema/agent.ts`), never Better Auth users. **Sessions** (`kind = 'session'`, the default): every MCP connection registers itself — the route signs an `Mcp-Session-Id` on `initialize` and `withConnectionSession` (`lib/agent-sessions.ts`) maps (token, connection) to a session row on the first `tools/call`. Disposable, unlisted, renamed with `start_session`, ended by `end_session`, `DELETE /api/mcp`, or 8 h idle; the `agents.session-sweep` job ends idle ones and deletes sessions that never wrote (`first_write_at` null). **Named agents** (`kind = 'agent'`, 0.10.0): admin-managed bots with grants in Settings → Agents; every named-agent query adds `eq(agent.kind, "agent")`.
- **Identity vs access:** `actor.session` is identity only; access stays `actor.userId` capped by `actor.agent` grants. `actorAgentId(actor)` returns the session first, so all authorship stamps record it. Readers add a `parent_agent` alias join for "via <named agent>".
- **Assignment and working now:** `task_agent_assignee` (separate from people-only `task_assignee`), logic in `lib/services/agent-assignment-service.ts`. Agents assign themselves (`create_task` default, `start_work`, `assign_agent`); people only remove (Edit). Working = `working_since` set + `last_seen_at` within 30 min + session not ended; any agent call naming a `taskId` touches it. Not the time-tracking timer. Never put another agent's id under `meta.agentId` (it is lifted into `activity_log.agent_id`); use `targetAgentId`.
- **Agents page:** `/[workspaceId]/agents` (sidebar after My Tasks; MCP on, non-guests), `getAgentsOverview` (`lib/services/agents-overview.ts`), grouped by owner, always limited to the viewer's accessible projects. No page lists sessions.
```

- [ ] **Step 1: Write** the doc changes, checking every name, message, constant and path against the merged code of Tasks 1–6.
- [ ] **Step 2: Check.** Run in Docker: `pnpm docs:check`. Expected: PASS.
- [ ] **Step 3: Commit** `docs(agents): agent sessions, assignment and the Agents page`.

**Acceptance:** every Ruling appears in `docs/agents.md` or `docs/mcp.md`, and the CLAUDE.md block is in the task output for the lead.

---

