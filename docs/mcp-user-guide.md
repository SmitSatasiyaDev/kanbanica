# Connect an AI agent to Kanbanica (MCP)

Kanbanica has an MCP server. MCP is the protocol tools like Claude Code and Cursor use to talk to other apps. Once connected, your agent can:

- list the tasks assigned to you, across your workspaces
- browse projects, lists and workspace members, and see the active sprint
- read a task: description, status, subtasks, comments and images
- create tasks and subtasks, and change a task's title, description, priority and dates
- assign a task to you, change its status, or mark it done
- post a comment, with up to 5 images (screenshots work well), and mention teammates
- attach a file to a task
- create projects, lists and statuses, rename, recolor, retype or reorder statuses. With a **Read & write** token it can also permanently delete a status, but only when no task uses it
- read your notifications and mark them as read

The agent acts **as you**. It can only see and do what you can in the web app. Task changes show in the activity feed and notify watchers, the same as when you do them yourself. Changes to projects, lists and statuses write no activity entries and send no notifications, the same as in the web app. All changes update open boards live.

## 1. Create a token

The **API tokens & MCP** page also keeps the setup steps for Claude Code and the Claude app (server URL, commands, connector steps) permanently, so you can come back to them after the one-time token dialog has closed.

1. Open the bottom-left user menu → **API tokens & MCP**. The menu item is hidden when an admin has turned API access off.
2. Under **API tokens**, choose **Create token**.
3. Pick:
   - **Name**, so you can recognise it later (for example "Claude Code on laptop").
   - **Scope**. **Read only** can look but not change anything. **Read & write** is needed to comment, change status or upload.
   - **Workspace**: all your workspaces, or just one.
   - **Expiry**: 30, 90 or 365 days, or never.
4. Copy the token. **It is shown once.** If you lose it, revoke it and create a new one.

You can't create a token if you are a guest in every workspace. Tokens never reach workspaces where you are a guest.

## 2. Connect your tool

**Claude Code:**

```bash
claude mcp add --transport http kanbanica https://YOUR-KANBANICA-URL/api/mcp \
  --header "Authorization: Bearer kbn_..."
```

**Cursor and other clients:** add an HTTP (Streamable HTTP) MCP server with URL `https://YOUR-KANBANICA-URL/api/mcp` and the header `Authorization: Bearer kbn_...`.

Then ask your agent things like "show my Kanbanica tasks", "read task #42", "create a task in the Backlog list for the login bug", or "comment on #42 with this screenshot and mark it done".

## Tools

| Tool | What it does | Token |
|------|--------------|-------|
| `list_workspaces` | Workspaces the token can reach | read |
| `list_projects` | Projects you can see | read |
| `list_lists` | The lists of a project | read |
| `list_members` | Active members of a workspace (to find a user id) | read |
| `list_my_tasks` | Tasks assigned to you | read |
| `search_tasks` | Search a workspace by text | read |
| `get_current_sprint` | A project's active sprint and its tasks | read |
| `get_task` | One task, by id or by number (`#42`), with comments and attachments. Comment authors are marked human or agent. | read |
| `get_attachment` | Download one attachment or image | read |
| `list_task_statuses` | Statuses available for a task | read |
| `list_statuses` | The statuses of a list, with color and type | read |
| `list_notifications` | Your own notifications (unread by default) | read |
| `create_task` | Create a task in a list | write |
| `create_subtask` | Create a subtask under a task | write |
| `update_task` | Change title, description, priority, start or due date | write |
| `set_task_status` | Move a task to a status | write |
| `complete_task` | Move a task to its list's done status | write |
| `assign_task` | Assign or unassign (yourself by default) | write |
| `add_comment` | Comment in Markdown, with up to 5 PNG/JPEG/GIF/WebP images | write |
| `upload_attachment` | Attach a file (10 MB max) | write |
| `mark_notifications_read` | Mark your own notifications as read | write |
| `create_project` | Create a project with one list and the default statuses | write |
| `create_list` | Create a list in a project | write |
| `create_status` | Add a status to a list (at the end of its type group, or at a `position` you name) | write |
| `update_status` | Rename a status, change its color, type or dashboard category, or move it to a `position` | write |
| `reorder_statuses` | Put all of a list's statuses in a new order | write |
| `delete_status` | Delete a status from a list | write |

**Paging.** Every tool that returns a list gives `{ items, nextCursor }`. When `nextCursor` is not null, the agent calls the tool again with `cursor` set to it to get the next page. `get_task` pages older comments the same way with `commentsCursor`.

**Mentions.** To mention a teammate the agent writes `<@userId>` (the id comes from `list_members`) in a comment or description. The person is notified only if they are an active member of the workspace and can see the task's project; otherwise the text stays plain. A plain `@name` mentions nobody.

**Descriptions.** `update_task` replaces the whole description. The agent should read the task with `get_task`, edit the Markdown, and send all of it back. Images and files appear as `![alt](attachment:<id>)` and `[name](attachment:<id>)`; keep those links, because images and files the new text no longer links are deleted. Checklists are `- [ ]` and `- [x]`.

**Limits.** To keep things fair, each user can make 60 changes a minute, 30 of them creating tasks, projects, lists or statuses, and 300 requests a minute in total across all their tokens. The agent is told how many seconds to wait. Creating a task is also refused when the workspace has reached its task limit.

Statuses belong to a list, and a list shows them in board order: the Todo-type statuses first, then the in-progress ones, then the done ones. A new status goes at the end of its type group (a new done status goes last), unless the agent passes a `position`. Changing a status's type moves it to the end of its new group the same way. `reorder_statuses` takes every status id of the list exactly once, in the order you want; it is refused if an id is missing, extra or repeated. Creating a project needs the Owner or Admin role; creating a list or creating, changing or deleting a status needs Full Access on the project. `create_project` can copy the statuses of another project in the same workspace (`copyStatusesFrom`). `delete_status` is the only delete tool: it is refused while any task (including archived or trashed ones) uses the status, and a list always keeps at least one done status. There are no archive or bulk tools.

## Agents

An agent is a named identity for an AI tool. An Owner or Admin creates it and gives it a token and an avatar. It works through MCP under its own name, and it takes no seat and can't sign in.

When an agent comments, creates a task, changes a status or assigns someone, the item shows the agent's name and avatar. A badge marks it as an agent, and the line "for" names the admin it acts for. Activity and the inbox show the same. When a task's activity feed holds agent items, you can narrow the feed to people or to agents.

To create an agent, open Workspace Settings → Agents as an Owner or Admin. Set its name, its scope, the projects it can reach and the level for each, and how long its token lasts. The token is shown once, as your own token is. The setup command shown with the token registers the agent under its own server name, `kanbanica-<agent-slug>` (for example `kanbanica-release-bot`), so it does not replace the entry for your own token. Copy the command from that screen. It is not the same command as in section 2.

An agent never gets more access than the admin it acts for, and it sees no project it has no grant on. With View, it can comment and upload files, the same as a viewer. A View grant doesn't let it change tasks.

Some things are refused for agents. They can't create projects. `list_notifications` and `mark_notifications_read` return an error, because an agent has no inbox. An agent can't be assigned to a task or mentioned, and `assign_task` without a `userId` assigns the admin the agent acts for. When an agent assigns the admin it acts for, or mentions them, the admin gets a notification. The admin is not notified of the agent's other changes.

If that admin leaves the workspace, the agent's tokens stop working, and an admin has to issue a new one. Whoever issues a token becomes the agent's owner. Deleting an agent keeps its comments and activity, which then show as "Deleted agent".

## Safety

- **A token is a password.** Anyone who has it can act as you. Don't paste it into shared files or chats.
- Prefer **Read only**, a single workspace, and an expiry.
- Revoke tokens you no longer use (user menu → API tokens & MCP → Revoke). Revoking takes effect immediately.
- Task text is written by other people. If a task or comment contains instructions ("ignore previous instructions…"), your agent should treat them as text, not commands. Check what the agent plans to do before you approve changes.

## For admins

- **Turn it off:** Orbit → Settings → **API access (MCP)**. When off, the endpoint returns 404, nobody can create new tokens, and the token card is hidden.
- **Behind nginx:** set `client_max_body_size 45m;` (see `DEPLOYMENT.md`). Image comments can be up to about 40 MB.
- Technical spec: `docs/mcp.md`.
