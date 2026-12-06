# Agents (MCP authors)

Status: built for release 0.11.0, documented 2026-12-05. Named agents shipped in 0.10.0, with the server side, the Workspace Settings screen and the author labels in place. Sessions, agent assignment, the working-now state and the Agents page are new in 0.11.0. Comment identity, the "Waiting on you" queue and notice, comment editing and partial description edits are new in 0.13.0 (see "PM workflow and agents").

An agent is an identity for an MCP client, such as Claude Code or a bot that triages tasks. An agent acts for one person, its owner, and every change it makes is marked as the agent's work, shown as "for `<owner>`". There are two kinds:

- A session is the default. Every MCP connection registers one by itself, with no setup and no admin. It is disposable and can be renamed by the agent.
- A named agent is an identity an admin creates in Workspace Settings → Agents. It has its own token, avatar and per-project grants. It is optional and meant for long-lived bots with restricted access.

Both live in the `agent` table (`db/schema/agent.ts`) and are told apart by `kind`: `session` or `agent`. They are not Better Auth users, so neither has a seat, a sign-in or a workspace membership.

## Sessions: self-registered agents

### How a connection becomes a session

1. On an `initialize` request, the MCP route (`app/api/mcp/route.ts`) answers with an `Mcp-Session-Id` header holding a signed connection id, `<uuid>.<signature>`. The signature is the first 22 base64url characters of an HMAC-SHA256 over `<tokenId>:<uuid>`, keyed from `APP_SECRET`. The id is added only to a 2xx response. `initialize` writes nothing to the database.
2. The client sends the id back on every later request of that connection. Clients that follow the Streamable HTTP spec do this without help from the model.
3. On the first `tools/call` that carries a valid id, `withConnectionSession` (`lib/agent-sessions.ts`) looks up the active session for that token and connection. If there is none, it inserts one. `tools/list` and every other method create nothing, so probing and reconnect loops don't fill the table.
4. The call then runs with `actor.session` set. Its comments, changes and new tasks are stamped with the session.

The id is bound to the token that received it. A missing, malformed, forged or foreign id (one signed for another token or with another secret) is ignored: the call runs as the token, as it did in 0.10.0, and no session row is created. Rotating `APP_SECRET` makes every issued id fail verification, so those connections run as the token until the client initializes again.

Creation is limited to 300 new sessions per user per hour (rate-limit key `mcp:session:<userId>`). Over the limit, or with the limiter down, the call still runs, as the token and without a session.

Two parallel first calls of one connection create one session. A unique index on active `(token_id, connection_id)` lets one insert win, and the other call reads its row.

When the id is valid but the session can't be looked up or created because of a database error, the route marks the request. Every write tool, including `start_session` and `end_session`, then returns "Could not attach this connection's agent session. Try again." Read tools still run, as the token. This keeps work from being written under the owner's own name by accident.

`DELETE /api/mcp` with the session header ends the connection's session. It looks the session up and never creates one. A missing or forged header ends nothing, and the route still answers 204. `GET /api/mcp` returns 405 with `Allow: POST, DELETE`.

### Names and labels

A new session is named `<base> · <first 4 characters of the connection uuid>`, cut to 60 characters (the base is cut, so the suffix survives). The base is the named agent's name for an agent token, and otherwise the token's own name, for example "Claude Code laptop · 3fa2".

The `start_session` tool names it:

- `name` is 1 to 60 characters. `label` is up to 200 characters and says what the session is doing now. The Agents page shows it. An empty label clears it.
- Both are cleaned first. Runs of whitespace collapse to one space, and control characters, the marks that reorder text and zero-width characters (zero-width space, word joiner, byte order mark) are removed. The zero-width joiner stays, because emoji need it. The default name's base (the token's or agent's name) and a `start_work` note go through the same cleaning.
- The name and label are shown on every task this session is on, to everyone who can see that task. One session on a personal token can work in several workspaces and projects, so write nothing in them that should stay private to one project or workspace. The `start_session` tool description says so.
- Over MCP, the tool's input schema caps `name` at 60 and `label` at 200 characters, so the SDK rejects longer input before the handler runs. The fixed texts "Names are 1 to 60 characters." and "Keep the label under 200 characters." are a second check on the cleaned text. In practice a client sees the name text only for a name that is empty after cleaning.
- When the session has not written anything yet, it is renamed in place.
- After it has written, the current session ends and a new one starts on the same connection with the new name, so past comments and activity keep the old name. Ending the old session clears its claims, so this path refreshes the Agents page and task panels like `end_session` does. Two parallel `start_session` calls on one connection both try to start the new session; the unique index lets one win, and the other returns the winner's session (`renamed: false`) instead of failing.
- A read-scope token can't call it. Since 0.14.0 it needs the `comment` scope or above ("Read and comment"), the lowest scope that may name a session. Calling it without a session returns "This connection has no agent session. Use an MCP client that keeps its session (Claude Code does), or an agent token."

Naming a session is not itself a write: `start_session` and `end_session` don't set `first_write_at`. Otherwise the first `start_session` would mark the session as written and the second would replace it.

### Access

A session's access is exactly its token's. `actor.session` carries identity only: id, name, label, parent agent and whether it has written. Every permission check still reads `actor.userId` and `actor.agent`.

- A session on a personal token reaches what its owner reaches.
- A session on a named agent's token is capped by that agent's grants. A project outside the grants answers "not found", as it does without a session.
- There are no per-session grants and no screen for them. A sandboxed session needs a named agent's token.
- The 0.10.0 refusals ("Agents can't create projects.", "Agents have no inbox.") check `actor.agent`. A session on a personal token therefore keeps what the token can do, including creating projects and reading the owner's notifications.
- A session from a named agent's token stores that agent's id as `parent_agent_id`, plain text with no foreign key. Readers show it as "via `<agent>`". If the named agent is deleted, its sessions keep their history and read "via Deleted agent".
- A session from a restricted token has that token's workspace in `agent.workspace_id`. A session from a token that covers every workspace has no workspace (`null`).

### What a session stamps

`actorAgentId(actor)` returns the session id first and the named agent's id second. Every existing stamp then records the session, with no change at the call sites: `comment.agent_id`, `activity_log.agent_id`, `notification.actor_agent_id` and `task.reporter_agent_id`. Notification titles read "`<session name>` (agent for `<owner>`)", where the owner is the token owner's name, or their email when they have no name. Anyone with a write token picks the session name, and the title is all that email, push and the digest show, so the title has to say whose agent acted. A named agent's title stays "`<name>` (agent)". The owner is not notified of their own sessions' actions.

This changes what existing users see. A comment or task change made through a personal token by a client that keeps its session now shows the session's name, the Agent badge and "for `<owner>`", where 0.10.0 showed the owner's own name. A client that drops the header gets no session, and its writes show under the token as before. Writes from the web app stay human.

Subagents inside one Claude Code process share its connection, so they share one session. They can rename it.

### Lifecycle

- A session is touched when it is used, at most once per 60 seconds. The throttle is in the `WHERE` clause, so parallel requests write once.
- A session idle for 8 hours is ended. This happens lazily when the connection comes back (the call then gets a new session) and every 15 minutes in the sweep job.
- `end_session` ends it now. So does `DELETE /api/mcp`.
- Ending a session clears its working-now state and keeps its assignments.
- Ended sessions never come back. A later call on the same connection starts a new one, and the 300-per-hour limit applies.

### Limits

All constants are in `lib/agent-limits.ts`.

| Constant | Value | Meaning |
|---|---|---|
| `SESSION_IDLE_END_MS` | 8 hours | A session unused this long is ended |
| `SESSION_PURGE_AFTER_MS` | 24 hours | A session that never wrote is deleted this long after it ended |
| `SESSION_TOUCH_THROTTLE_MS` | 60 seconds | Minimum gap between `last_seen_at` writes |
| `SESSIONS_PER_USER_PER_HOUR` | 300 | New sessions per user per hour |
| `SESSION_NAME_MAX_LENGTH` | 60 | Name length |
| `SESSION_LABEL_MAX_LENGTH` | 200 | Label length |
| `WORK_LIVE_MS` | 30 minutes | A working-now claim stops showing after this long without a call |
| `WORK_TOUCH_THROTTLE_MS` | 60 seconds | Minimum gap between heartbeat writes |
| `MAX_WORKING_PER_AGENT` | 10 | Live claims per agent identity |
| `WORK_NOTE_MAX_LENGTH` | 280 | Note length |
| `AGENTS_DONE_WINDOW_DAYS` | 7 | The "done by agents" window |
| `AGENTS_OVERVIEW_CAP` | 200 | Rows in "Working now" and "Assigned to agents" |
| `AGENTS_DONE_CAP` | 100 | Rows in "Done by agents" |
| `SESSION_SWEEP_BATCH` | 5,000 | Rows per sweep batch |
| `SESSION_SWEEP_MAX_BATCHES` | 20 | Batches per step per run |
| `SESSION_SWEEP_CRON` | `*/15 * * * *` | Sweep schedule |

## Named agents

A named agent is the 0.10.0 feature and stays as an option. Sessions are the default identity, and nothing requires an admin to set up a named agent.

Every named-agent query adds `eq(agent.kind, "agent")`. As a result, sessions never count toward the 25-agent limit, never collide with a name, and never appear in Settings → Agents. The unique name index on `(workspace_id, lower(name))` is partial and covers `kind = 'agent'` only.

### What a named agent is

- A row in the `agent` table with `kind = 'agent'`. It is not a Better Auth user, so it has no seat, no sign-in and no session. It is not a workspace member either.
- An agent id is not a user id. An agent doesn't appear in `list_members`, and a person can't pick it in `assign_task`. It is assigned to tasks through its own table (see "Agent assignees and working now").
- A named agent acts through a token. The token is an ordinary `api_token` row with `agent_id` set. An MCP request with that token runs as the owner (`userId` on the `Actor`), plus the agent's details and project grants in `actor.agent`. See `docs/mcp.md` section 13.
- The owner is the admin who created the agent or last issued its token. Issuing a new token makes the admin who issued it the owner.
- The author columns keep the owner's user id: `comment.author_id`, `activity_log.user_id`, `notification.actor_id` and `task.reporter_id`. Each one has a nullable `agent_id` column next to it, which holds the agent (or the session). Existing queries, the rule that a notification is not sent to its own actor, and account deletion work as before.
- Author type is derived, never stored. A row with an agent id was written by an agent. A row without one was written by a person.
- The owner is the author of record. On the web, the owner can edit and delete the agent's comments, as for any comment they wrote.

### Who manages named agents

- Workspace Owners and Admins create and manage agents in Workspace Settings → Agents (`/[workspaceId]/settings/agents`). The page and its nav item appear only while API access (MCP) is on (`isMcpEnabled()`).
- Members can't manage agents. They keep their personal tokens on the API tokens & MCP page, which doesn't show agent tokens.
- Server actions: `app/actions/agent.ts`. Logic: `lib/agents.ts`. Avatar: `app/api/workspaces/[workspaceId]/agents/[agentId]/avatar/route.ts`.
- Every action checks, in this order: signed in, API access on, Owner or Admin of the workspace. A change then writes an audit entry and refreshes the workspace.
- Create: name, scope, project grants and token expiry (30, 90 or 365 days, or never). The token is shown once. The database keeps only its SHA-256 hash.
- Edit: name, scope and grants. A grant change replaces the whole set. An edit never changes whether a token works. A rename also renames the agent's token rows (revoked ones too) in the same transaction, so the token name always matches the agent.
- Issue a new token: the active token stops working in the same transaction, and the admin who issues it becomes the owner. Use it when the owner has left the workspace, or to replace a token that may have leaked.
- Revoke a token: the agent stops working until a new token is issued. The agent itself stays. Revoking and issuing both take the agent row lock first, so a revoke can't land between a re-issue's revoke-old and insert-new steps and leave the new token live. The audit entry for either one takes the agent's name and scope from that locked row.
- Delete: see Deletion below.
- Audit entries are `agent.created`, `agent.updated`, `agent.token_issued`, `agent.token_revoked` and `agent.deleted`, with `entityType` set to `agent`. Their metadata holds the workspace id, the agent's name, scope and grant count. It never holds the token or its hash.

### Permissions

On each project, a named agent gets the owner's live level, capped by the agent's grant:

    effective level = min(owner's live level, agent grant)

- The owner's level is what the owner gets on the web today, with the MCP rules on top: the owner must be an active, non-guest member of an active workspace, and not banned.
- Grant levels are `view`, `edit` and `full_access`, in the same order as project permissions.
- An agent with no grant on a project can't see that project. Its tools answer "not found" for it, and it doesn't appear in project, list or task results.
- A grant on a project the owner can't see gives nothing.
- An empty grant set is allowed. The agent then sees nothing.
- A View grant is not read-only. As with a web viewer, the agent can comment and upload attachments. It can't change tasks, statuses or lists.
- An agent's scope is one of the four token scopes (`read`, `comment`, `tasks`, `write`; see "Scopes" below) and limits which tools it may call. A read-scope agent is refused on every change. The scope is read from the agent row on each request.
- A grant edit applies on the agent's next request. A request already in progress keeps the grants it loaded.

Services check access only through `lib/services/actor-access.ts`. For a web actor, each wrapper calls the same `lib/permissions` function as before, once, and returns its answer unchanged. For an agent, a wrapper treats a project without a grant as missing and makes no permission query. Otherwise it caps the owner's answer by the grant. A session never changes the answer.

#### Cut-off events

- The owner is removed from the workspace: `removeMember` revokes the agent tokens for that workspace in the same transaction. Rejoining doesn't revive them. An admin has to issue a new token. The same transaction clears the working-now claims (`working_since` and `note`) on the task assignments of every agent the owner has in that workspace, sessions included. A session on a personal token can still work in the owner's other workspaces, but here it stops showing under "Working now" for someone who can no longer open it. The assignments stay.
- The owner becomes a guest: the agent's tools answer "not found" in that workspace. Nothing is revoked, so the agent works again once the owner is a member again. `changeMemberRole` clears the working-now claims of the owner's agents in that workspace in the same transaction (`clearOwnedAgentClaims`, workspace-scoped, the same call `removeMember` makes) and refreshes the workspace, so they stop showing under "Working now" at once instead of after the 30-minute window. The assignments stay. Other role changes touch nothing here.
- The owner is banned: the agent's token is refused on every call until the ban ends.
- The owner's account is deleted: `purgeUser` deletes the owner's `api_token` rows, agent tokens included. See Deletion below.
- A project is deleted: its grants are removed with it.
- The agent's token is revoked or expires, the agent is deleted, or API access is turned off: the token is refused. With API access off, the endpoint returns 404 for every token.

### Tokens, scope and limits

- A named agent has one active token. Issuing a new token revokes the old one in the same transaction.
- The token format and storage match personal tokens: a `kbn_` prefix, a SHA-256 hash in the database, and a one-time reveal.
- An agent token is always restricted to the agent's workspace.
- The expiry choices are 30, 90 and 365 days, or never.
- The token's own scope column is informational only. The agent's scope decides, and it is read live. A stored agent scope that is not one of the four reads as `read`.
- The create and edit dialog offers the four scopes with their help text, and "Full access" is preselected for a new agent, as `write` always was. Existing agents keep their scope: `read` is "Read only" and `write` is "Full access".
- Agent tokens don't appear on the personal API tokens page, don't count toward its 20-token cap, and can't be revoked from there.
- A workspace holds at most 25 named agents. The count runs under the workspace row lock, so two concurrent creates can't go past the limit. Sessions are not counted.
- Rate limits: each token, agent tokens included, has its own per-token bucket (`mcp:token:<tokenId>`). It shares its owner's per-user budgets (`mcp:user`, `mcp:write`, `mcp:create` and, since 0.13.0, `mcp:create-hour`), so one busy agent can use up the owner's budget. Sessions use their token's bucket and the owner's budgets, and add no limits for tools.

### Avatar

- An agent's avatar is optional. Without one, the agent shows its initials, as a user without a photo does. Sessions have no avatar.
- The pipeline is the same as for user avatars: JPEG, PNG, WebP or GIF up to 2 MB, resized by Sharp to 256 × 256 WebP at quality 85.
- Files are stored at `avatars/agents/{agentId}/{uuid}.webp`. The database keeps the key. `setAgentImage` runs in a transaction that locks the agent row, reads the previous key and writes the new one, and returns the previous key. The route deletes that returned key after the new one is saved, so two uploads at the same time each delete the file they replaced. A failed delete doesn't fail the upload.
- If saving the new key fails, the route deletes the new file it just stored and rethrows the error. When the agent was deleted in the meantime, the route deletes the new file and answers 404.
- Uploads are limited to 20 per user per minute.
- Owners and Admins only. The route returns 401 without a session, 404 while API access is off or for an agent outside the workspace, and 403 for members.

### Deletion

Deleting a named agent:

- Removes the agent row. Its grants and tokens go with it, by cascade, and so do its rows in `task_agent_assignee`.
- Deletes the stored avatar first. A failed delete doesn't stop the agent from being deleted.
- Keeps everything the agent wrote. Comments, activity and notifications stay, and show "Deleted agent".
- Keeps the agent's sessions. They read "via Deleted agent".
- Doesn't change tasks, the Trash or the task limit. Tasks the agent created are ordinary tasks. They count toward `workspace.maxTasks` until they are permanently deleted, and deleting one moves it to the Trash, like any other task.

Deleting the owner's account (`purgeUser` in `lib/user-deletion.ts`):

- Deletes every `api_token` row for the owner, agent tokens included. Named agents stop working, and a session can no longer be created from those tokens.
- Keeps the agent rows, sessions included. They show the owner as "Deleted User" until an admin issues a new token or deletes the agent.
- Ends the owner's active sessions (`ended_at`) and clears the working-now claims on the task assignments of every agent the owner has (sessions and named agents), in the same transaction. The tokens are gone, so nothing would ever clear them. The assignments stay.
- After the transaction commits, calls `refreshWorkspace` once for each workspace where a claim was cleared (`clearOwnedAgentClaims` returns those ids), so other viewers stop seeing "Working now".

Deleting the workspace deletes its named agents and the sessions that carry that workspace id, by cascade. Sessions with no workspace id are not removed by it. The owner's delete and the platform admin's force delete (`app/api/admin/workspaces/[id]/route.ts`) first delete the named agents' avatar files from storage, along with the workspace's task and channel files, through `deleteWorkspaceFiles` (`lib/workspace-storage.ts`). A failed delete there stops the workspace delete and keeps every row, so a retry finds the keys. The force delete answers 502.

## Agent assignees and working now

Agents appear on tasks through `task_agent_assignee`, separate from the people-only `task_assignee`. One table holds both facts: "assigned to" and "working now". The logic is in `lib/services/agent-assignment-service.ts`.

- Assigned: a row exists for the task and the agent identity (session or named agent).
- Working now: `working_since` is set, `last_seen_at` is within 30 minutes, the session has not ended, and the task is open (not in a status of type CLOSED).

### Who assigns

Agents assign themselves. People only see the assignment and remove it.

- `create_task` and `create_subtask` assign the new task to the calling agent identity by default. The `assignSelf` argument (default `true`) turns it off. The assignment is made in the same transaction as the task insert. Web actions and personal-token calls without a session assign nothing. A create that returns an existing task because its `externalRef` is already in the list (`created: false`) assigns nothing, so a retry never adds the agent to a task it didn't make.
- `start_work` assigns the task and marks it working.
- `assign_agent` assigns the calling agent identity to a task, or removes it with `unassign: true`. It needs Edit on the project and changes nothing when the row already exists or is already gone.
- A person with Edit on the project can remove an agent from a task (`removeAgentAssigneeAction`, `app/actions/agent-assignee.ts`). The web has no agent picker, because thousands of disposable identities can't be listed. People can't add agents.
- No notification is sent. An agent assigning itself would only notify its own owner, and the self-filter skips them.
- An agent assignee is not a person. It is not in `list_members`, and `assign_task` can't target it.

### Working now

- `start_work` needs Edit. A note is optional, plain text, trimmed, and at most 280 characters. Over MCP the tool's input schema rejects a longer note before the handler runs, so "Keep the note under 280 characters." is a second check that only applies to the trimmed text. A blank note counts as none. The note is cleaned like a session name: control characters, text-direction marks and zero-width characters are removed, and whitespace collapses. An agent identity can have 10 live claims on open tasks. A claim on a task a person has since closed or moved to the Trash doesn't count. At the limit it returns "This agent is already working on 10 tasks. Call stop_work on one first." The count and the write run in one transaction under a per-agent advisory lock (`pg_advisory_xact_lock`), so parallel `start_work` calls can't pass the limit.
- When the claim is already live, `start_work` only refreshes `last_seen_at` (and the note, when one is given), writes no activity row and returns `{ resumed: true }`. If a `stop_work` clears the claim between the read and the refresh, the call starts a new claim instead of reporting a resume. Otherwise it starts the claim, writes an `agent_work_started` activity row and returns `{ resumed: false }`.
- The heartbeat: any successful tool call by an agent identity that names a `taskId` refreshes that task's `last_seen_at`, read tools included, but only while the claim is still live. It is throttled to one write per 60 seconds and never changes the tool's result. A failed call doesn't count. After 30 minutes without such a call, the task stops showing as "Working now", and a later read does not bring it back: a lapsed claim comes back only through `start_work`, which counts it against the limit of 10, writes the activity row and refreshes open pages.
- `stop_work` clears the claim and its note and keeps the assignment. View on the project is enough. It writes `agent_work_stopped` with `reason: "stopped"`.
- Moving a task to a CLOSED status through an agent (`set_task_status` or `complete_task`) ends that identity's claim, with `reason: "completed"`.
- Ending a session clears the claims of that session. Its assignments stay.
- `list_agent_tasks` lists the open tasks assigned to the calling agent identity (`includeCompleted` adds closed ones), with the `list_my_tasks` fields plus `working`. A new connection starts a new session with no assignments, so the list shows what the current session holds and returns nothing from before a reconnect. When the connection's session could not be attached (the database error case above), the tool returns "Could not attach this connection's agent session. Try again." instead of listing the named agent's tasks, because the answer would not be the session's.

Time tracking stays people-only. `time_entry` allows one running timer per user, and an agent acts as its owner, so an agent timer would stop the owner's timer and bill the owner.

## Agents page

`/[workspaceId]/agents`, in the sidebar right after My Tasks.

- Shown while API access (MCP) is on, to active workspace members who are not guests. Signed-out visitors go to `/login`. With MCP off, the page returns 404 and the sidebar item is hidden. A guest, or someone who isn't a member, is sent to the workspace home. The checks are in `requireAgentsPage` (`lib/page-guards.ts`).
- Data comes from `getAgentsOverview` (`lib/services/agents-overview.ts`), read-only.
- Three sections: "Working now", "Assigned to agents" (open tasks) and "Done by agents (last 7 days)".
- Inside each section, rows are grouped by owner: "Your agents" first, then "`<name>`'s agents". An owner whose account is gone reads "Deleted User's agents".
- A row shows the task, project, status, the agent's name (with "via `<named agent>`" for a session on a named agent's token), its label, its note, and "working for `<duration>`" or the done time. Times after 24 hours show a date.
- Ended sessions drop off "Working now". Under "Assigned to agents" they carry an "Ended" badge. An assigned task shows up to three agents, with a "Show N more" control, and the overview keeps at most 20 agents per task, sessions that haven't ended first.
- The filter "Everyone" / "Only mine" works in the browser on the owner id. An assigned task has one lead owner (the first agent on it that has not ended), which decides its group under "Everyone". It also carries every owner of its shown agents, so when your agent shares a task with a colleague's, "Only mine" keeps the task and lists it under "Your agents".
- Rows with the same start time (or the same timestamp, under "Done by agents") keep a stable order, so the page does not reshuffle at each 60-second refresh.
- Every task is limited to the projects the viewer can open (`actorAccessibleSpaceIds` for the viewer's `Actor`, which the page builds with `webActor(session)`), regardless of which agent worked on it. Trashed and archived tasks and tasks in archived lists are hidden. Working and assigned also skip tasks in a CLOSED status. A task in a private project the viewer can't open is absent from every section.
- Caps: 200 rows for working and for assigned, 100 for done.
- It refreshes through `refreshWorkspace` and a 60-second `router.refresh()` while the tab is visible, and again when the tab becomes visible.
- No page lists sessions.

"Done by agents" lists tasks now in a CLOSED status whose latest `status_changed` activity row, within the last 7 days, was written by an agent (`agent_id` set) and moved the task to its current status (`meta.to`). A later status change by anyone, such as a person reopening and closing the task, removes it. The owner group is that row's `user_id`. No column stores this.

### Where agent assignees show

Agent assignees show in:

- Task detail (panel and full page).
- List rows.
- Board cards.
- The Sprint view (list rows and board cards).
- MCP `get_task` and `list_tasks`.

They do not show in the Backlog, the closed sprint view, Calendar, the search palette, My Tasks, CSV export or the web filters. Each surface that shows them adds one `loadAgentAssigneesByTask` call plus the chips component.

An assigned task with agents of several owners is grouped under the owner of its first agent whose session has not ended, or under the first agent's owner when all have ended.

## What agents can't do

- Create projects, when the token is a named agent's. `create_project` returns "Agents can't create projects." A session on a personal token is not refused, because the refusal checks `actor.agent`.
- Read or mark notifications, on a named agent's token. `list_notifications` and `mark_notifications_read` return "Agents have no inbox." The owner's inbox belongs to the owner. The same exception applies to sessions on personal tokens.
- Create tags, on a named agent's token (including a session that runs on it). `set_task_tags` with `createMissing: true` returns "Agents can't create tags. Use list_tags to find existing ones." when at least one name in `add` doesn't exist yet. Names that all exist are attached as usual, and without `createMissing` an unknown name reads "One or more tags don't exist. Use list_tags, or pass createMissing: true." Tags are workspace-wide and an agent's grants are per project. A session on a personal token acts as the person and may create tags.
- Be mentioned. An agent id is not a user id, and agents aren't in `list_members`.
- Be assigned by a person. Agents assign themselves (see above).
- Manage agents or tokens. No MCP tool does that.

The three refusals above (`create_project`, `list_notifications`, `mark_notifications_read`) are made in the tool wrapper, before any rate limit is counted, so a refused call costs the owner's write and create budgets nothing. The service checks stay as a second line of defense.

Four more points:

- `list_members` returns every active member of the agent's workspace, with name, email and role, even when the agent has no grants. This is by design: an agent needs the member ids to assign people and mention them, and the owner can already see the same list.
- `assign_task` without a `userId` assigns the owner, because the owner is the person the agent acts for. The tool description says so: "userId defaults to the token's own user; for an agent token that is the person it acts for."
- A list in a project the owner can't reach, or the agent holds no grant on, answers "List not found" from `create_task`, the same as a missing list. A project the agent can see but only at View answers "You need Edit permission on this project to create tasks."
- `list_my_tasks` returns the tasks assigned to the owner, limited to the projects the agent holds grants on.

## Card model tools and agents

Release 0.12.0 added seven MCP tools and new parameters for tasks, links, tags and statuses (`docs/mcp.md` §15, `docs/task-model.md`). What they mean for agents:

- Access is unchanged. Every tool checks the owner's live level capped by the agent's grants, through the `actor*` wrappers. `list_tasks` with a `listId` in a project outside the grants answers "List not found", and with a `workspaceId` it returns only tasks in granted projects.
- `list_tasks` can find an agent's own work. `agentAssigneeId: "me"` means the calling agent identity (the session first, then the named agent). Without an agent identity it returns "This connection has no agent session. Use an MCP client that keeps its session (Claude Code does), or an agent token." Any other value is an agent id. Each item lists `agentAssignees` as `[{ id, name, working }]`. `list_agent_tasks` items carry `type`.
- `create_task` and `create_subtask` with an `externalRef` make retries safe. When the ref is already in the list, the call returns the existing task with `created: false` and assigns nothing.
- A named agent can't create tags (see "What agents can't do"). The other new tools are open to agents within their grants: `set_task_tags` (existing tags), `link_tasks`, `unlink_tasks`, `add_external_link` and `remove_external_link` need Edit, like `assign_agent`. `list_tasks` and `list_tags` are read tools.
- The five write tools count against `mcp:write`. `set_task_tags` with `createMissing: true` also counts against `mcp:create` and the 300-an-hour create cap, because it can create tags for the whole workspace. The two read tools count against neither. They go through `define()`, so a read-scope token is refused, and a connection whose session could not be attached is refused on the write tools. `list_tasks` with `agentAssigneeId: "me"` fails closed the same way ("Could not attach this connection's agent session. Try again."), because it would otherwise answer for the named agent behind the token instead of the session. Every other `list_tasks` call runs.
- Agent-written rows are stamped. `link_added`, `link_removed`, `external_link_added`, `external_link_updated`, `external_link_removed`, `type_changed`, `external_ref_changed`, `tag_added` and `tag_removed` carry the agent id through `withActorSource`. `task_link.created_by_agent_id` and `task_external_link.created_by_agent_id` hold it too, as plain text with no foreign key. None of these events notify anyone.
- Naming `taskId` in any of the new calls keeps the agent's working-now claim alive, like every other call.

## PM workflow and agents (0.13.0)

Release 0.13.0 gives an agent a way to know which comments are its own, to ask its owner for input, and to keep running notes on a task. The tools are in `docs/mcp.md` §16.

### What agents can do

- `whoami` tells the agent who it acts as: the owner (`user`), the named agent, the session, its scope and its workspace restriction. Any token may call it, a read-only one included.
- `update_comment` edits the text of a comment the agent wrote itself. Over MCP, `commentMarkers(...).isMe` must be true; see "Comment identity". The comment's images stay, and only newly mentioned people are notified. It needs View on the project, like commenting does, so a named agent with a View grant can edit its own comments. A read-scope token is refused.
- `edit_task_description` appends to a description or replaces or extends one section, without sending the rest. It needs Edit. Concurrent edits are merged under a row lock, so two agents appending at the same moment both keep their text. It writes a `description_updated` row stamped with the agent, and newly added mentions notify. Inline images and files linked only from a replaced part are deleted. `update_task` stays the tool for replacing a whole description.
- `list_my_tasks` takes `statusRoles` and `waitingOnMe`. "Me" is the owner, limited to the projects the agent holds a grant on.
- `create_task` and `create_subtask` take `notify: false` for quiet bulk creation. The agent's own activity row and the board refresh still happen.
- `update_comment`, `edit_task_description` and every create tool count against `mcp:write`. The create tools also count against `mcp:create` and, since 0.13.0, `mcp:create-hour` (300 an hour, shared by all of a person's agents and tokens). Rejected calls count too.

### Comment identity

`get_task` marks every comment author, and every reply author, with `isMe`, `isOwner` and `sameOwner`. `commentMarkers` (`lib/author.ts`) computes them for the viewer. At most one is true.

| Viewer | `isMe` | `isOwner` | `sameOwner` |
|---|---|---|---|
| A session, or a named agent's token | The comment carries the viewer's agent id | The owner wrote it as a person (no agent id) | Another agent id wrote it for the same owner |
| A personal token without a session | The person wrote it as a person (no agent id) | Always false | Any of the person's agents wrote it |

The identity is the agent id the comment is stamped with (`actorAgentId`). A session that calls `start_session` after it has written, or a connection that is new, has a new id, so its earlier comments read `sameOwner` there, and `author.via` and `author.session` still describe them. Nothing new is stored.

Editing follows the identity. Over MCP only `isMe` comments can be edited, so a session can't change its owner's human comment or a sibling session's. The web keeps its older rule: a person edits every comment whose author column is theirs, which includes the comments their own agents wrote, because an agent's comment keeps the owner's id in `comment.author_id`. The same `editComment` service (`lib/services/comment-service.ts`) enforces both.

An agent's edit leaves no activity row and no copy of the old text. The "edited" mark on the comment (`editedAt`) is the only trace. Web edits write none either. Editing now also notifies newly mentioned people, on the web as well as over MCP, and refuses a deleted comment ("Comment not found").

### Waiting on owner

A status with the role `waiting_on_owner` (the "Waiting on You" status of the full workflow template) is how an agent asks its owner for input. The agent moves the card there with `set_task_status`, after choosing the status by role from `list_task_statuses`.

- **The owner is told.** The move sends the notification `waiting_on_you`, titled `<agent> is waiting on you: "<task>"` (a session reads `<session> (agent for <owner>)`). Its recipients are the task's human assignees and the owner. The owner is the notification's actor, and the usual filter that skips the actor is turned off for this one move (`includeActorUser`). Those recipients don't also get "status changed" for the same move. A watcher who is also an assignee and has turned `waiting_on_you` off gets neither notice for that move.
- **The queue.** The owner's "Waiting on you" queue holds the open tasks in such a status that the owner is assigned to, or that an agent acting for the owner moved there. It shows as the first group on My Tasks and as a count on the My Tasks item in the sidebar, and `list_my_tasks` with `waitingOnMe: true` returns it, with `waiting.since` and `waiting.movedBy`. Nothing is stored: the queue is read from the task's status, its human assignees and the activity log's `status_changed` rows. See `docs/mcp.md` §16.7.
- **Agent-moved attribution.** The latest `status_changed` row into the task's current status decides who moved it. A person's own manual move doesn't queue the card for that person unless they are assigned. A list move writes no `status_changed` row (only `task_moved`), so it ends the agent-moved queue entry: the card then stays only for its human assignees.
- **Not queued: cards created in the waiting status.** An agent that creates a card directly in Waiting on You is not queued, and sends no notice. A duplicate, an import and a status that gets the role later behave the same. The agent should create the card and then move it with `set_task_status`.
- **Cut-offs.** The queue only shows tasks in projects the viewer can open, and a named agent only reads what its grants reach. A guest has no token access. Muting a task stops its `waiting_on_you` notices.

## PM integrations and agents (0.14.0)

Release 0.14.0 adds six MCP tools, epics, custom field writes, card templates and a GitHub integration. The tools are in `docs/mcp.md` §17, the model in `docs/task-model.md`, and GitHub in `docs/git-integration.md`.

### Scopes

Tokens and named agents use the same four scopes, a ladder where each one includes the ones before it (`lib/token-scopes.ts`):

| Scope | Label | An agent can |
|---|---|---|
| `read` | Read only | Read everything it has a grant for, including `list_custom_fields` and `list_card_templates`. Change nothing, and not name its session. |
| `comment` | Read and comment | Also comment, with images, edit its own comments, name and end its session. |
| `tasks` | Read and edit tasks | Also create and change tasks, set custom fields, put tasks in epics, mark duplicates, archive, and `start_work`, `stop_work` and `assign_agent`. |
| `write` | Full access | Also create lists and statuses (and projects, for a session on a personal token), and delete statuses. |

- Each tool's required scope is in `docs/mcp.md` §17.2. A call below it is refused first, before the agent refusals, the session check and the rate limits, so it costs the owner's write and create budgets nothing.
- An agent's scope comes from its row and is read on every request. A session on a personal token uses the token's scope, and on a named agent's token it uses the agent's. The session's own stored scope is for display.
- The scope never adds access. The owner's level and the agent's grants still apply to every call.
- A session that wants to say what it is doing needs `comment`. One that wants to show as Working now needs `tasks`.

### What the new tools allow

- `mark_duplicate`, `archive_task`, `unarchive_task` and `set_custom_field` need Edit on the task's project, like `update_task`. When a call changes something, it writes its activity row stamped with the agent's id (`marked_duplicate`, `task_archived`, `task_unarchived`, `custom_field_value_set` or `custom_field_value_cleared`). A comment posted by `mark_duplicate` is an agent comment.
- `list_custom_fields` and `list_card_templates` need View. A named agent sees the templates of a project it holds a grant on.
- `epicId` on `create_task` and `update_task` needs Edit on the card's project and View on the epic's. A named agent without a grant on the epic's project gets "Epic not found".
- Custom field values can be given at create (`customFields`). Required custom fields are enforced only by a card template, at create.
- All six tools count against `mcp:write` only. None of them counts against `mcp:create` or the hourly create cap. `create_task` and `create_subtask` keep their existing budgets.

### Card templates apply to agents

A card template applies to every creator. An agent that creates a card of a type with an enforced template must send the required sections (with its own text under each heading), the required built-in fields and the required custom fields, or the create is refused with the JSON of `docs/mcp.md` §17.6, and nothing is written. An agent that assigns itself (`assignSelf`) does not meet a required "assignee": that needs a person in `assigneeIds`. Agents can read templates but not write them. A retry of a create with an `externalRef` that already exists returns the existing card without checking the template.

### What stays with people

- Write card templates, connect GitHub repositories or change the card key prefix. Those are web actions for an Owner or Admin.
- Delete a task. `archive_task` hides one, and a person with Full access deletes (to the Trash) on the web.

### GitHub is not an agent

Changes made by the GitHub webhook (links and status moves) are written by the system writer `system:github` and shown as "GitHub" with no avatar. They are not stamped with an agent id and no agent owns them. The task activity feed's People and Agents filter shows them under All only. Notification titles read `GitHub changed status of "<title>" to "<status>"`. If an agent and a webhook both move a card, each move is its own `status_changed` row under its own author.

## Notifications

- A notification keeps the owner in `actor_id` and records the agent in `actor_agent_id`.
- Titles use the agent's name with "(agent)", for example "Release Bot (agent) assigned you to "Fix login"". A session's title names its owner too: "Claude Code laptop · 3fa2 (agent for Dana) assigned you to "Fix login"". Email, push and the live toast use the stored title. An in-app row that shows the Agent badge and "for `<owner>`" cuts that suffix, so the name isn't repeated (`notificationTitle`, `components/notifications/notification-author.tsx`). The stored title is never changed.
- The self-notification filter compares against the owner's id, so by default the owner is not notified of the owner's own agent's actions. There is one exception: when an agent addresses its owner directly, the owner is notified. The direct-address triggers are `task_assigned` (an assignment, including `assign_task` without a `userId`, which assigns the owner) and the mention triggers `mention_comment` and `mention_description`. Watcher and broadcast traffic from the owner's own agent (comment, status, priority and due date changes, `task_created`) stays filtered. A person who assigns or mentions themselves still gets nothing. A second exception is `waiting_on_you`: when an agent or a token moves a task into a `waiting_on_owner` status, `setTaskStatus` passes `includeActorUser`, so the owner is told too (see "Waiting on owner"). A move by a person on the web never notifies that person.
- `/api/me/notifications` items include `actorType` (`human` or `agent`), `actorAgentId`, `actorAgentName`, `actorAgentImage` and `actorAgentVia`.
- The `actor` query filter matches the owner's id, so an agent's actions appear under its owner's filter.
- Inbox search (`q`) matches the title, the body, the actor's person name, the agent's name and the workspace name. The list and both count queries join `agent`, so the counts match the search. Project activity search matches agent names too.

## What gets stamped

Stamped with the agent id (the session id when the call has a session):

- Comments and replies (`comment.agent_id`).
- Every activity row the agent writes: task created, subtask created, title, priority and description edits, status changes, assignments, attachments, comments, type, ref, tag and link changes, and the four agent events (`agent_assignee_added`, `agent_assignee_removed`, `agent_work_started`, `agent_work_stopped`). Date edits are not stamped.
- Notifications (`notification.actor_agent_id`).
- Tasks the agent creates (`task.reporter_agent_id`). Duplicating a task keeps the reporter on its subtasks, and duplicating a list keeps it on every copied task. The new parent task of a duplicate has no agent, because a person made it.

Not stamped, because no screen shows them: `task_description_snapshot.saved_by`, `space.created_by`, `list.created_by` and `task_attachment.uploaded_by`. Those rows keep the owner only.

Writes by people leave every agent column null.

### The reserved meta key

`writeActivityLog` lifts `meta.agentId` into `activity_log.agent_id`, the actor stamp. Every non-web `writeActivityLog` call wraps its meta in `withActorSource(actor, meta)`, which sets `agentId` from the actor.

A row about another agent never uses that key. When a person removes an agent from a task, the row stores `targetAgentId` and `agent_name`, so `agent_id` stays null and the row doesn't read as written by the agent. A test pins this.

## Display

Wherever an author is shown, the page shows the agent's avatar (sessions use initials), its name, an "Agent" badge, and a muted "via `<named agent>` · for `<owner>`", or "for `<owner>`" when there is no named agent. This covers comments, the task activity feed, the inbox, the project activity feed, the workspace overview and the task's reporter.

- The task activity feed has a filter with three choices: all activity, people, and agents. It appears only when the loaded feed holds at least one agent item. The filter applies to top-level items. Replies stay under their comment. Rows written by the GitHub webhook (author "GitHub") show only under all activity.
- The project activity feed and the workspace overview show the badge, with no filter.
- When the agent has been deleted, its rows read "Deleted agent", and the owner is still shown as "for".

## API shapes

MCP `get_task` returns each comment's `author` as one of these:

```json
{ "type": "human", "id": "<user id>", "name": "Dana" }
```

```json
{
  "type": "agent",
  "id": "<agent id>",
  "name": "Release Bot",
  "onBehalfOf": { "id": "<owner user id>", "name": "Dana" },
  "via": null,
  "session": false
}
```

For an agent comment, `id` is the agent's or session's id, and the owner is in `onBehalfOf`. `session` is true for a connection session, and `via` is the named agent that session ran under, or null. A deleted agent has the name "Deleted agent".

`get_task` also returns `agentAssignees`, one entry per agent on the task:

```json
{
  "id": "<agent id>",
  "name": "Claude Code laptop · 3fa2",
  "session": true,
  "via": null,
  "owner": { "id": "<owner user id>", "name": "Dana" },
  "label": "Fixing the login redirect",
  "ended": false,
  "working": { "since": "2026-12-05T10:12:00.000Z", "note": "Reproducing the bug" }
}
```

`working` is null unless the claim is live. `ended` is true when the session ended or sat idle past 8 hours.

Server action payloads add agent fields to each author-bearing row:

- Comments: `agentId`, `agentName` and `agentImage`.
- Task activity rows: the same three plus `agentVia`.
- Project activity and workspace overview rows: `actorAgentId`, `actorAgentName`, `actorAgentImage` and `actorAgentVia`.
- Task detail: `reporterAgent` as `{ id, name, image, via, ownerName }`, or `null` when a person created the task, and `agentAssignees`. `ownerName` is the name of the task's reporter, the person the agent acted for. It is `null` when that user is gone.

A missing agent gives the name "Deleted agent" and no image.

## Scale and disposal

Thousands of sessions can be created and thrown away, and nothing needs to list or manage them.

- A session's `first_write_at` is set when it first calls a tool that is not read-only, before the tool runs. Only sessions that wrote can be authors, assignees or claimants.
- The sweep job `agents.session-sweep` runs every 15 minutes and once when the worker boots. It first ends idle sessions (8 hours unused), clearing their working state. Then it deletes sessions that never wrote. Both statements repeat their conditions on the update or delete itself, not only in the subquery that picks the batch, so a session used or written to after the batch was picked is left alone.
- A session that never wrote is deleted 24 hours after it ended. A session ended by the sweep after 8 hours idle is therefore purged about 32 hours after its last use.
- The purge has a hard guard. A session is never deleted while any assignment, comment, activity row, notification or task reporter points at it, even if a write path forgot to set `first_write_at`. Each of those columns has a partial index, so the guard is an index probe.
- Sessions that wrote are kept, so a comment by an ended session still shows its name, the badge and "for `<owner>`". A session with no workspace id (from a token that covers every workspace) that wrote is kept for good, because nothing cascades to it. At about 3,000 writing sessions a day, the table gains about a million rows a year. A later archive job could fold old rows into one "Ended session" row per owner.
- The sweep works in batches of 5,000 rows, at most 20 batches per step per run. A larger backlog finishes on the next run.
- The job is registered in `lib/worker/boss.ts`, with the description shown in Orbit → Queues. A failed run is marked failed and not retried. The next scheduled run does the work.

Indexes that keep this cheap:

| Table | Index | Used for |
|---|---|---|
| `agent` | `agent_session_connection_idx`, unique on `(token_id, connection_id)` where `kind = 'session' and ended_at is null` | The route's session lookup, and one active session per connection |
| `agent` | `agent_session_idle_idx` on `last_seen_at` where `kind = 'session' and ended_at is null` | The idle sweep |
| `agent` | `agent_session_purge_idx` on `last_seen_at` where `kind = 'session' and first_write_at is null` | The purge |
| `agent` | `agent_owner_user_id_idx` | Grouping by owner |
| `agent` | `agent_workspace_name_unique` on `(workspace_id, lower(name))` where `kind = 'agent'` | Named-agent names only |
| `task_agent_assignee` | unique `(task_id, agent_id)`, `(agent_id)`, `(workspace_id)`, `(workspace_id, created_at desc)` | Assignment lookups and the assigned list |
| `task_agent_assignee` | `task_agent_assignee_working_idx` on `(workspace_id, last_seen_at)` where `working_since is not null` | "Working now" |
| `activity_log` | `activity_log_agent_status_idx` on `created_at` where `agent_id is not null and event_type = 'status_changed'` | "Done by agents" |
| `comment`, `activity_log`, `notification`, `task` | `comment_agent_id_idx`, `activity_log_agent_id_idx`, `notification_actor_agent_id_idx`, `task_reporter_agent_id_idx`, each where the column is not null | The purge guard |

## Data model

Migration `0044_agents_as_authors` (0.10.0) is additive and has no backfill, so existing rows are people.

Migration `0045_agents_view_and_sessions` (0.11.0) is additive except for two backward-compatible statements:

- `ALTER TABLE "agent" ALTER COLUMN "workspace_id" DROP NOT NULL`.
- The rebuild of `agent_workspace_name_unique`: a `DROP INDEX` followed by a partial `CREATE UNIQUE INDEX` in the same transaction.

`kind` is added with `DEFAULT 'agent' NOT NULL`, so every existing row is a named agent and stays valid. There is no backfill. The migration starts with `SET LOCAL lock_timeout = '5s'` and builds the five indexes on `activity_log`, `comment`, `notification` and `task` before it takes locks on any agent table. See `DEPLOYMENT.md` § 8 for the deploy notes. A local development database that applied an earlier draft of 0045 must be reset (`pnpm db:reset`), because the migration was edited after that draft was written.

| Table | Column | Type | Notes |
|---|---|---|---|
| `agent` | `id` | text, primary key | `crypto.randomUUID()` |
| | `workspace_id` | text, nullable, FK to `workspace` | Cascades on delete. Index `agent_workspace_id_idx`. Null only for a session from a token that covers every workspace. Named agents always have one. |
| | `owner_user_id` | text | No FK. The person the agent acts for. Index `agent_owner_user_id_idx`. |
| | `name` | text | 1 to 60 characters after trimming. Unique per workspace, ignoring case, for named agents only. |
| | `image` | text, nullable | Storage key, never a URL. |
| | `scope` | text | `read`, `comment`, `tasks` or `write` (0.14.0; before it, `read` or `write`), default `write`. Read on every request. |
| | `kind` | text | `agent` (default) or `session`. |
| | `parent_agent_id` | text, nullable | Sessions only. The named agent whose token started the session. No FK. |
| | `token_id` | text, nullable | Sessions only. The `api_token` the connection used. No FK. |
| | `connection_id` | text, nullable | Sessions only. The connection uuid, without its signature. |
| | `label` | text, nullable | Sessions only. What the session is doing now. |
| | `last_seen_at` | timestamptz, nullable | Sessions only. Set on create, touched at most once per 60 seconds. |
| | `ended_at` | timestamptz, nullable | Sessions only. Set when the session ends. |
| | `first_write_at` | timestamptz, nullable | Sessions only. Set before the first write tool runs. |
| | `created_at`, `updated_at` | timestamptz | Not null. |
| `task_agent_assignee` | `id` | text, primary key | |
| | `task_id` | text, FK to `task` | Cascades on delete. |
| | `agent_id` | text, FK to `agent` | Cascades on delete. |
| | `workspace_id` | text, FK to `workspace` | Cascades on delete. |
| | `assigned_by_user_id` | text | The owner of the agent identity that was assigned. No FK. |
| | `working_since` | timestamptz, nullable | Set while the agent works on the task. |
| | `last_seen_at` | timestamptz, nullable | The heartbeat. |
| | `note` | text, nullable | Up to 280 characters. |
| | `created_at`, `updated_at` | timestamptz | Not null. |
| `agent_space_grant` | `agent_id` | text, FK to `agent` | Cascades on delete. |
| | `space_id` | text, FK to `space` | Cascades on delete. |
| | `level` | text | `view`, `edit` or `full_access`. Same values as `SpaceLevel`. |
| | | | Unique on (`agent_id`, `space_id`). |
| `api_token` | `agent_id` | text, nullable, FK to `agent` | Cascades on delete. Index `api_token_agent_id_idx`. |
| `comment` | `agent_id` | text, nullable | No FK. |
| `activity_log` | `agent_id` | text, nullable | No FK. |
| `notification` | `actor_agent_id` | text, nullable | No FK. |
| `task` | `reporter_agent_id` | text, nullable | No FK. |
| `task_link` | `created_by_agent_id` | text, nullable | No FK. Added by migration `0046_pm_card_model` (0.12.0). |
| `task_external_link` | `created_by_agent_id` | text, nullable | No FK. Added by migration `0046_pm_card_model` (0.12.0). |

The four author columns have no FK because deleting an agent must not delete what it wrote. Without a FK, those rows keep their agent id and show "Deleted agent". The owner's user id is a plain text column for the same kind of reason: rows written for a deleted user stay in place. `parent_agent_id` and `token_id` follow the same rule, so a session keeps its history when the named agent or the token is deleted.

## Known limits

- Clients that don't send the `Mcp-Session-Id` header back get no session, and their writes show under the token.
- Subagents in one client process share one connection and one session.
- After 300 new sessions in an hour, a user's further connections run as the token until the hour passes.
- A session ended by the idle rule loses its place: work after a longer pause shows under a new session name, and `list_agent_tasks` starts empty.
- The Agents page shows a task once per section. The overview scans the newest 2,000 assignment rows of a workspace to build the assigned list, so very old assignments in a workspace with a huge backlog can fall outside it.

## Tests

| Area | Test files |
|---|---|
| Migrations | `db/migrations/agents-as-authors-migration.test.ts`, `db/migrations/agents-view-and-sessions-migration.test.ts` |
| Actor, author helpers, activity lift | `lib/services/actor.test.ts`, `lib/author.test.ts`, `lib/activity-log.test.ts`, `lib/agent-limits.test.ts` |
| Agent management and tokens | `lib/agents.test.ts`, `lib/api-token.test.ts`, `app/actions/agent.test.ts`, `app/actions/workspace-remove-member.test.ts` |
| Access cap | `lib/services/actor-access.test.ts`, `lib/services/task-context.test.ts`, `lib/services/project-create-service.test.ts` |
| Connection sessions | `lib/agent-sessions.test.ts`, `app/api/mcp/route.test.ts` |
| Owner cut-offs (member removed, demoted to guest, account deleted) | `lib/agent-owner-cleanup.test.ts`, `lib/user-deletion.test.ts`, `app/actions/workspace-remove-member.test.ts`, `app/actions/workspace-member-limits.test.ts` |
| Assignment and working now | `lib/services/agent-assignment-service.test.ts`, `app/actions/agent-assignee.test.ts`, `lib/services/task-service-write.test.ts` |
| Session sweep | `lib/agent-session-sweep.test.ts`, `lib/worker/handlers/agent-session-sweep.test.ts`, `lib/worker/job-types.test.ts` |
| Agents page | `lib/services/agents-overview.test.ts`, `lib/page-guards.test.ts`, `components/agents/agents-model.test.ts`, `components/agents/format-agent-time.test.ts`, `components/common/agent-assignee-chips.test.ts` |
| Authorship and MCP output | `lib/services/comment-service.test.ts`, `lib/services/task-service.test.ts`, `lib/mcp/server.test.ts`, `app/actions/task-activity-agent.test.ts`, `app/actions/space-activity-agent.test.ts`, `app/actions/workspace-overview-agent.test.ts` |
| Card model tools (grants, tags, `list_tasks` agent filter) | `lib/services/task-list-service.test.ts`, `lib/services/tag-service.test.ts`, `lib/services/task-link-service.test.ts`, `lib/mcp/server.test.ts` |
| Notifications | `lib/notifications/create-notification.test.ts`, `lib/notifications/types.test.ts`, `app/api/me/notifications/route.test.ts` |
| Comment identity and editing | `lib/author.test.ts`, `lib/services/comment-service.test.ts`, `lib/services/task-context.test.ts`, `app/actions/comment-edit.test.ts` |
| Waiting queue and notice | `lib/services/waiting-queue.test.ts` (and `waiting-queue.pg.test.ts`, which needs `WAITING_QUEUE_PG_TEST=1` and a migrated scratch `DATABASE_URL`), `app/api/me/waiting-on-me/route.test.ts`, `app/actions/my-tasks-waiting.test.ts`, `app/actions/task-bulk-waiting.test.ts`, `lib/services/task-service-write.test.ts`, `lib/my-tasks-waiting.test.ts` |
| Description edits | `lib/description-sections.test.ts`, `lib/services/task-description-service.test.ts`, `lib/activity-descriptions.test.ts` |
| Token and agent scopes | `lib/token-scopes.test.ts`, `lib/api-token.test.ts`, `lib/agents.test.ts`, `app/actions/agent.test.ts`, `lib/mcp/server.test.ts` |
| PM integrations (duplicates, archive, custom fields, epics, templates) | `lib/services/mark-duplicate.test.ts`, `lib/services/task-archive.test.ts`, `lib/services/custom-field-service.test.ts`, `lib/services/epic-service.test.ts`, `lib/services/card-template-service.test.ts`, `lib/mcp/server.test.ts` |
| GitHub system author | `lib/author.test.ts`, `lib/author-readers.test.ts` |
| Avatar and workspace delete | `app/api/workspaces/[workspaceId]/agents/[agentId]/avatar/route.test.ts`, `app/api/admin/workspaces/[id]/route.test.ts` |
| Activity feeds | `app/actions/activity-agent-joins.test.ts`, `app/actions/task-activity-agent.test.ts` |
