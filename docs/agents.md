# Agents (MCP authors)

Status: built for release 0.10.0, documented 2026-12-05. The server side, the Workspace Settings screen and the author labels are in place.

An agent is a named identity that a workspace admin creates for an MCP client, such as a bot that triages tasks or posts status updates. The agent has its own API token, name and avatar. It acts for one person, its owner, and every change it makes is marked as the agent's work, shown as "for `<owner>`".

## What an agent is

- An agent is a row in the `agent` table (`db/schema/agent.ts`). It is not a Better Auth user, so it has no seat, no sign-in and no session. It is not a workspace member either.
- An agent id is not a user id. An agent can't be assigned to a task or mentioned, and it doesn't appear in `list_members`.
- An agent acts through a token. The token is an ordinary `api_token` row with `agent_id` set. An MCP request with that token runs as the owner (`userId` on the `Actor`), plus the agent's details and project grants in `actor.agent`. See `docs/mcp.md` section 13.
- The owner is the admin who created the agent or last issued its token. Issuing a new token makes the admin who issued it the owner.
- The author columns keep the owner's user id: `comment.author_id`, `activity_log.user_id`, `notification.actor_id` and `task.reporter_id`. Each one has a nullable `agent_id` column next to it, which holds the agent. Existing queries, the rule that a notification is not sent to its own actor, and account deletion work as before.
- Author type is derived, never stored. A row with an agent id was written by an agent. A row without one was written by a person.
- The owner is the author of record. On the web, the owner can edit and delete the agent's comments, as for any comment they wrote.

## Data model

Migration `0044_agents_as_authors` is additive: two `CREATE TABLE` statements, five `ADD COLUMN` statements, foreign keys and indexes. It has no backfill, so existing rows are people.

| Table | Column | Type | Notes |
|---|---|---|---|
| `agent` | `id` | text, primary key | `crypto.randomUUID()` |
| | `workspace_id` | text, FK to `workspace` | Cascades on delete. Index `agent_workspace_id_idx`. |
| | `owner_user_id` | text | No FK. The admin the agent acts for. Index `agent_owner_user_id_idx`. |
| | `name` | text | 1 to 60 characters after trimming. Unique per workspace, ignoring case (`agent_workspace_name_unique`). |
| | `image` | text, nullable | Storage key, never a URL. |
| | `scope` | text | `read` or `write`, default `write`. Read on every request. |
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

The four author columns have no FK because deleting an agent must not delete what it wrote. Without a FK, those rows keep their agent id and show "Deleted agent". The owner's user id is a plain text column for the same kind of reason: rows written for a deleted user stay in place.

## Who manages agents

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

## Permissions

On each project, an agent gets the owner's live level, capped by the agent's grant:

    effective level = min(owner's live level, agent grant)

- The owner's level is what the owner gets on the web today, with the MCP rules on top: the owner must be an active, non-guest member of an active workspace, and not banned.
- Grant levels are `view`, `edit` and `full_access`, in the same order as project permissions.
- An agent with no grant on a project can't see that project. Its tools answer "not found" for it, and it doesn't appear in project, list or task results.
- A grant on a project the owner can't see gives nothing.
- An empty grant set is allowed. The agent then sees nothing.
- A View grant is not read-only. As with a web viewer, the agent can comment and upload attachments. It can't change tasks, statuses or lists.
- Read-scope agents are refused on every change. The scope is read from the agent row on each request.
- A grant edit applies on the agent's next request. A request already in progress keeps the grants it loaded.

Services check access only through `lib/services/actor-access.ts`. For a web actor, each wrapper calls the same `lib/permissions` function as before, once, and returns its answer unchanged. For an agent, a wrapper treats a project without a grant as missing and makes no permission query. Otherwise it caps the owner's answer by the grant.

### Cut-off events

- The owner is removed from the workspace: `removeMember` revokes the agent tokens for that workspace in the same transaction. Rejoining doesn't revive them. An admin has to issue a new token.
- The owner becomes a guest: the agent's tools answer "not found" in that workspace. Nothing is revoked, so the agent works again once the owner is a member again.
- The owner is banned: the agent's token is refused on every call until the ban ends.
- The owner's account is deleted: `purgeUser` deletes the owner's `api_token` rows, agent tokens included. See Deletion below.
- A project is deleted: its grants are removed with it.
- The agent's token is revoked or expires, the agent is deleted, or API access is turned off: the token is refused. With API access off, the endpoint returns 404 for every token.

## What agents can't do

- Create projects. `create_project` returns "Agents can't create projects."
- Read or mark notifications. `list_notifications` and `mark_notifications_read` return "Agents have no inbox." The owner's inbox belongs to the owner.

These three refusals are made in the tool wrapper, before any rate limit is counted, so a refused call costs the owner's write and create budgets nothing. The service checks stay as a second line of defense.
- Be assigned or mentioned. An agent id is not a user id, and agents aren't in `list_members`.
- Manage agents or tokens. No MCP tool does that.

Three more points:

- `list_members` returns every active member of the agent's workspace, with name, email and role, even when the agent has no grants. This is by design: an agent needs the member ids to assign people and mention them, and the owner can already see the same list.
- `assign_task` without a `userId` assigns the owner, because the owner is the person the agent acts for. The tool description says so: "userId defaults to the token's own user; for an agent token that is the person it acts for."
- A list in a project the owner can't reach, or the agent holds no grant on, answers "List not found" from `create_task`, the same as a missing list. A project the agent can see but only at View answers "You need Edit permission on this project to create tasks."
- `list_my_tasks` returns the tasks assigned to the owner, limited to the projects the agent holds grants on.

## Notifications

- A notification keeps the owner in `actor_id` and records the agent in `actor_agent_id`.
- Titles use the agent's name with "(agent)", for example "Release Bot (agent) assigned you to "Fix login"". Email, push and the live toast use the same title.
- The self-notification filter compares against the owner's id, so by default the owner is not notified of the owner's own agent's actions. There is one exception: when an agent addresses its owner directly, the owner is notified. The direct-address triggers are `task_assigned` (an assignment, including `assign_task` without a `userId`, which assigns the owner) and the mention triggers `mention_comment` and `mention_description`. Watcher and broadcast traffic from the owner's own agent (comment, status, priority and due date changes, `task_created`) stays filtered. A person who assigns or mentions themselves still gets nothing.
- `/api/me/notifications` items include `actorType` (`human` or `agent`), `actorAgentId`, `actorAgentName` and `actorAgentImage`.
- The `actor` query filter matches the owner's id, so an agent's actions appear under its owner's filter.
- Inbox search (`q`) matches the title, the body, the actor's person name, the agent's name and the workspace name. The list and both count queries join `agent`, so the counts match the search. Project activity search matches agent names too.

## Tokens, scope and limits

- An agent has one active token. Issuing a new token revokes the old one in the same transaction.
- The token format and storage match personal tokens: a `kbn_` prefix, a SHA-256 hash in the database, and a one-time reveal.
- An agent token is always restricted to the agent's workspace.
- The expiry choices are 30, 90 and 365 days, or never.
- The token's own scope column is informational only. The agent's scope decides, and it is read live.
- Agent tokens don't appear on the personal API tokens page, don't count toward its 20-token cap, and can't be revoked from there.
- A workspace holds at most 25 agents. The count runs under the workspace row lock, so two concurrent creates can't go past the limit.
- Rate limits: each agent token has its own per-token bucket (`mcp:token:<tokenId>`). It shares its owner's per-user budgets (`mcp:user`, `mcp:write` and `mcp:create`), so one busy agent can use up the owner's budget.

## Avatar

- An agent's avatar is optional. Without one, the agent shows its initials, as a user without a photo does.
- The pipeline is the same as for user avatars: JPEG, PNG, WebP or GIF up to 2 MB, resized by Sharp to 256 × 256 WebP at quality 85.
- Files are stored at `avatars/agents/{agentId}/{uuid}.webp`. The database keeps the key. `setAgentImage` runs in a transaction that locks the agent row, reads the previous key and writes the new one, and returns the previous key. The route deletes that returned key after the new one is saved, so two uploads at the same time each delete the file they replaced. A failed delete doesn't fail the upload.
- If saving the new key fails, the route deletes the new file it just stored and rethrows the error. When the agent was deleted in the meantime, the route deletes the new file and answers 404.
- Uploads are limited to 20 per user per minute.
- Owners and Admins only. The route returns 401 without a session, 404 while API access is off or for an agent outside the workspace, and 403 for members.

## What gets stamped

Stamped with the agent id:

- Comments and replies (`comment.agent_id`).
- Every activity row the agent writes: task created, subtask created, title, priority and description edits, status changes, assignments, attachments and comments.
- Notifications (`notification.actor_agent_id`).
- Tasks the agent creates (`task.reporter_agent_id`). Duplicating a task keeps the reporter on its subtasks, and duplicating a list keeps it on every copied task. The new parent task of a duplicate has no agent, because a person made it.

Not stamped, because no screen shows them: `task_description_snapshot.saved_by`, `space.created_by`, `list.created_by` and `task_attachment.uploaded_by`. Those rows keep the owner only.

Writes by people leave every agent column null.

## Display

Wherever an author is shown, the page shows the agent's avatar, its name, an "Agent" badge and "for `<owner>`". This covers comments, the task activity feed, the inbox, the project activity feed, the workspace overview and the task's reporter.

- The task activity feed has a filter with three choices: all activity, people, and agents. It appears only when the loaded feed holds at least one agent item. The filter applies to top-level items. Replies stay under their comment.
- The project activity feed and the workspace overview show the badge, with no filter.
- When the agent has been deleted, its rows read "Deleted agent", and the owner is still shown as "for".

## API shapes

MCP `get_task` returns each comment's `author` as one of these:

```json
{ "type": "human", "id": "<user id>", "name": "Dana" }
```

```json
{ "type": "agent", "id": "<agent id>", "name": "Release Bot", "onBehalfOf": { "id": "<owner user id>", "name": "Dana" } }
```

For an agent comment, `id` is the agent's id, and the owner is in `onBehalfOf`. A deleted agent has the name "Deleted agent".

Server action payloads add agent fields to each author-bearing row:

- Comments and task activity rows: `agentId`, `agentName` and `agentImage`.
- Project activity and workspace overview rows: `actorAgentId`, `actorAgentName` and `actorAgentImage`.
- Task detail: `reporterAgent` as `{ id, name, image, ownerName }`, or `null` when a person created the task. `ownerName` is the name of the task's reporter, the person the agent acted for. It is `null` when that user is gone.

A missing agent gives the name "Deleted agent" and no image.

## Deletion

Deleting an agent:

- Removes the agent row. Its grants and tokens go with it, by cascade.
- Deletes the stored avatar first. A failed delete doesn't stop the agent from being deleted.
- Keeps everything the agent wrote. Comments, activity and notifications stay, and show "Deleted agent".
- Doesn't change tasks, the Trash or the task limit. Tasks the agent created are ordinary tasks. They count toward `workspace.maxTasks` until they are permanently deleted, and deleting one moves it to the Trash, like any other task.

Deleting the owner's account (`purgeUser` in `lib/user-deletion.ts`):

- Deletes every `api_token` row for the owner, agent tokens included. The agents stop working.
- Keeps the agent rows. They show the owner as "Deleted User" until an admin issues a new token or deletes the agent.

Deleting the workspace deletes its agents, by cascade. The platform admin's force delete (`app/api/admin/workspaces/[id]/route.ts`) first deletes the agents' avatar files from storage. A failed delete there doesn't stop the workspace delete.

## Tests

| Area | Test files |
|---|---|
| Migration | `db/migrations/agents-as-authors-migration.test.ts` |
| Actor, author helpers, activity lift | `lib/services/actor.test.ts`, `lib/author.test.ts`, `lib/activity-log.test.ts` |
| Agent management and tokens | `lib/agents.test.ts`, `lib/api-token.test.ts`, `app/actions/agent.test.ts`, `app/actions/workspace-remove-member.test.ts` |
| Access cap | `lib/services/actor-access.test.ts`, `lib/services/task-context.test.ts`, `lib/services/project-create-service.test.ts` |
| Authorship and MCP output | `lib/services/comment-service.test.ts`, `lib/services/task-service-write.test.ts`, `lib/mcp/server.test.ts` |
| Notifications | `lib/notifications/create-notification.test.ts`, `app/api/me/notifications/route.test.ts` |
| Avatar and workspace delete | `app/api/workspaces/[workspaceId]/agents/[agentId]/avatar/route.test.ts`, `app/api/admin/workspaces/[id]/route.test.ts` |
| Activity feeds | `app/actions/activity-agent-joins.test.ts`, `app/actions/task-activity-agent.test.ts` |
