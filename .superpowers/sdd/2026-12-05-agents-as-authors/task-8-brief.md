### Task 8: Docs and CLAUDE.md

**Files:**
- Create: `docs/agents.md`
- Modify: `docs/mcp.md`, `docs/mcp-user-guide.md`, `docs/permission-model.md`
- `CLAUDE.md`: the lead applies the block below (implementer does not edit CLAUDE.md).

**Content:**
- `docs/agents.md`: status + date; what an agent is (Design decisions 1, 2, 3); data model table (both new tables, the five new columns, FKs and why none on the author columns); who manages agents and where (5, 6); permission formula and cut-off events (7, 8); what agents can't do (9); notifications (10); tokens, scope, limits (11); avatar (12); what is stamped and what isn't (13, 14); UI (badge, "for", filter rules, "Deleted agent") (15); API shapes (16); rate limits (17); account and agent deletion (agents are workspace data: `purgeUser` deletes the owner's agent tokens through the existing `api_token` delete, the agent row stays with "Deleted User" as owner until an admin issues a new token or deletes it; deleting an agent never deletes comments or activity; Trash and the task limit are unaffected, agent-created tasks count like any task); migration 0044.
- `docs/mcp.md`: new "## 13. Agents (0.10.0)" summarizing the agent token path in `resolveApiToken`, `actor.agent`, the actor-access wrappers, the two refusals, the `get_task` author shape and the log line; in section 2.1 add a bullet "Agent tokens (`api_token.agent_id`) are managed in Workspace Settings → Agents, never on this page; see `docs/agents.md`."; in the `Actor` code block add `agent?: ActorAgent`.
- `docs/mcp-user-guide.md`: new "## Agents" section: what changes for people reading the task (badge, "for"), how an admin creates one (Workspace Settings → Agents), connecting with the agent's token (same command), that `list_notifications`/`mark_notifications_read` and project creation are refused for agents, and that `assign_task` without `userId` assigns the admin the agent acts for. In the tool table, note on `get_task`: "comment authors are marked human or agent".
- `docs/permission-model.md`: section 2 table row "Create and manage agents | yes | yes | no | no"; new "## 9a. Agents" with the min(owner, grant) rule, "no grant = not found", the cut-off list and the `actor-access.ts` wrappers; section 10 rule: "Service permission checks go through `lib/services/actor-access.ts` with the `Actor`, never `lib/permissions` with `actor.userId`."

**Proposed CLAUDE.md block** (lead inserts it after "### MCP Server & API Tokens"; also add `| Agents | \`docs/agents.md\` |` to the Feature Docs table and append to the Account Deletion bullet "Agent tokens are `api_token` rows owned by the user, so the existing `apiToken` delete removes them; `agent` rows are workspace data and stay."):

```markdown
### Agents (MCP authors)
- **What:** named, workspace-owned identities for MCP clients (`agent` table, `db/schema/agent.ts`), not Better Auth users: no seat, no login, never members, never assignees or mention targets. Managed by Workspace **Owner/Admin** in Settings → **Agents** (`/[workspaceId]/settings/agents`, only while `isMcpEnabled()`), actions in `app/actions/agent.ts`, logic in `lib/agents.ts`. Max 25 per workspace.
- **Token:** an ordinary `api_token` row with `agent_id` (one active per agent). `resolveApiToken` returns the usual `Actor` with `userId` = the owner (the admin who created the agent or last issued its token) plus `actor.agent` (id, name, image, workspace, grants). Agent tokens never appear on the personal API tokens page and don't count toward its 20-token cap.
- **Permissions:** effective access = min(owner's live access, the agent's grant on that project, `agent_space_grant`); no grant = "not found". In `lib/services`, check access only through `lib/services/actor-access.ts` (`actorRequireViewAccess`, `actorRequireEditAccess`, `actorCheckSpaceAccess`, `actorAccessibleSpaceIds`, …) with the `Actor` — never call `lib/permissions` with `actor.userId`. For web actors the wrappers run exactly the old queries. Agents can't create projects and have no inbox. `removeMember` revokes the removed user's agent tokens for that workspace.
- **Authorship:** author columns keep the owner (`comment.author_id`, `activity_log.user_id`, `notification.actor_id`, `task.reporter_id`); the agent is in the nullable, FK-less `comment.agent_id`, `activity_log.agent_id`, `notification.actor_agent_id`, `task.reporter_agent_id`. Activity rows get it through `withActorSource(actor, meta)` (`writeActivityLog` lifts `meta.agentId` into the column), so **every non-web `writeActivityLog` call must wrap its meta in `withActorSource`**; comment/task inserts and `createNotifications` take `actorAgentId(actor)`. Readers left-join `agent` and use `normalizeAgentFields` / `authorDisplay` (`lib/author.ts`); a deleted agent shows "Deleted agent".
- **UI:** `AgentBadge` + `AuthorName` (`components/common/`) wherever an author is shown; the task activity feed's People/Agents filter appears only when the feed has an agent item.
- Spec: `docs/agents.md`.
```

- [ ] **Step 1: Write** the doc changes above, checking each claim against the merged code of Tasks 1-5 (names, messages, paths).
- [ ] **Step 2: Check.** Run in Docker: `pnpm docs:check`. Expected: PASS (README unaffected).
- [ ] **Step 3: Commit** `docs(agents): agents spec, MCP and permission docs`.

**Acceptance:** every rule in Design decisions appears in `docs/agents.md`; the CLAUDE.md block is in the task output for the lead.

---

