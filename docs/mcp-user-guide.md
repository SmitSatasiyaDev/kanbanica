# Connect an AI agent to Kanbanica (MCP)

Kanbanica has an MCP server. MCP is the protocol tools like Claude Code and Cursor use to talk to other apps. Once connected, your agent can:

- list the tasks assigned to you, across your workspaces
- browse projects, lists and workspace members, and see the active sprint
- read a task: description, status, subtasks, comments and images
- create tasks and subtasks, and change a task's title, description, type, priority and dates
- list the tasks of a list, a project or a whole workspace with filters (status, role, type, assignee, tag, reference, last change)
- give a task a type (bug, feature, ...), your own reference key, tags, links to other tasks, and links to pull requests, branches and commits
- assign a task to you, change its status, or mark it done
- post a comment, with up to 5 images (screenshots work well), and mention teammates, and edit the comments it wrote itself
- add to a description or change one section of it, and ask you for input by moving a card to a "Waiting on You" status
- attach a file to a task
- create projects, lists and statuses, rename, recolor, retype or reorder statuses. With a **Read & write** token it can also permanently delete a status, but only when no task uses it
- read your notifications and mark them as read

The agent acts **as you**. It can only see and do what you can in the web app. Task changes show in the activity feed and notify watchers, the same as when you do them yourself. Changes to projects, lists and statuses write no activity entries and send no notifications, the same as in the web app. All changes update open boards live.

Your teammates can tell your agent's work from yours. Each connection works as an agent session, and its comments and changes show the session's name with an Agent badge and "for you" (see [Agent sessions](#agent-sessions)).

## 1. Create a token

The **API tokens & MCP** page also keeps the setup steps for Claude Code and the Claude app (server URL, commands, connector steps) permanently, so you can come back to them after the one-time token dialog has closed.

1. Open the bottom-left user menu → **API tokens & MCP**. The menu item is hidden when an admin has turned API access off.
2. Under **API tokens**, choose **Create token**.
3. Pick:
   - **Name**, so you can recognize it later (for example "Claude Code on laptop").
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
| `whoami` | Who the connection acts as: you, the named agent and the session, if any, and whether the token is read only | read |
| `list_my_tasks` | Tasks assigned to you. Can be limited to status roles, or switched to what is waiting on you (`waitingOnMe`) | read |
| `search_tasks` | Search a workspace by text (title, description, custom fields and reference) | read |
| `list_tasks` | The tasks of one list, one project or a whole workspace, filtered and paged | read |
| `list_tags` | A workspace's tags | read |
| `get_current_sprint` | A project's active sprint and its tasks | read |
| `get_task` | One task, by id or by number (`#42`), with its type, reference, links, pull requests, comments and attachments. Comment authors are marked human or agent, and as written by this agent (`isMe`), by you (`isOwner`) or by another of your agents (`sameOwner`). | read |
| `get_attachment` | Download one attachment or image | read |
| `list_task_statuses` | Statuses available for a task, with their roles | read |
| `list_statuses` | The statuses of a list, with color, type and role | read |
| `list_notifications` | Your own notifications (unread by default) | read |
| `create_task` | Create a task in a list, with an optional type, reference and tags. It is assigned to the agent session unless `assignSelf` is false. `notify: false` creates it without notifying anyone | write |
| `create_subtask` | Create a subtask under a task, in a status you choose. Same defaults as `create_task`, including `notify` | write |
| `update_task` | Change title, description, type, priority, start or due date, or the reference | write |
| `edit_task_description` | Add Markdown to the end of a description, or replace or extend one section under a heading, without sending the rest | write |
| `set_task_status` | Move a task to a status | write |
| `complete_task` | Move a task to its list's done status | write |
| `set_task_tags` | Add and remove tags on a task by name | write |
| `link_tasks` | Link two tasks: blocks, blocked by, relates to, or duplicate of | write |
| `unlink_tasks` | Remove such a link | write |
| `add_external_link` | Attach a pull request, branch, commit or other web link to a task | write |
| `remove_external_link` | Remove one of those links | write |
| `assign_task` | Assign or unassign (yourself by default) | write |
| `add_comment` | Comment in Markdown, with up to 5 PNG/JPEG/GIF/WebP images | write |
| `update_comment` | Change the text of one of the agent's own comments. Its images stay | write |
| `upload_attachment` | Attach a file (10 MB max) | write |
| `mark_notifications_read` | Mark your own notifications as read | write |
| `create_project` | Create a project with one list, and the default statuses or the full workflow template | write |
| `create_list` | Create a list in a project, with the default statuses, the full workflow template, or the statuses of another project | write |
| `create_status` | Add a status to a list (at the end of its type group, or at a `position` you name), optionally with a role | write |
| `update_status` | Rename a status, change its color, type, dashboard category or role, or move it to a `position` | write |
| `reorder_statuses` | Put all of a list's statuses in a new order | write |
| `delete_status` | Delete a status from a list | write |
| `start_session` | Name this connection's agent session, and say what it is working on | write |
| `end_session` | End the session when the work is done | write |
| `start_work` | Assign a task to this session and show it as Working now | write |
| `stop_work` | Say you stopped working on a task. The assignment stays | write |
| `assign_agent` | Assign this session to a task, or remove it | write |
| `list_agent_tasks` | The tasks assigned to this session | read |

**Paging.** Every tool that returns a list gives `{ items, nextCursor }`. When `nextCursor` is not null, the agent calls the tool again with `cursor` set to it to get the next page. `get_task` pages older comments the same way with `commentsCursor`.

**Mentions.** To mention a teammate the agent writes `<@userId>` (the id comes from `list_members`) in a comment or description. The person is notified only if they are an active member of the workspace and can see the task's project; otherwise the text stays plain. A plain `@name` mentions nobody.

**Descriptions.** `update_task` replaces the whole description. The agent should read the task with `get_task`, edit the Markdown, and send all of it back. Images and files appear as `![alt](attachment:<id>)` and `[name](attachment:<id>)`; keep those links, because images and files the new text no longer links are deleted. Checklists are `- [ ]` and `- [x]`.

To add to a description, or change one part of it, the agent uses `edit_task_description` instead and sends only what changes. It gives either `append` (Markdown added at the end) or a `section`: a `heading`, the new `content`, and a `mode`. A section is the blocks under the first heading with that text (any level, upper or lower case), up to the next heading of the same or a higher level. `replace` (the default) swaps them and keeps the heading, and `append` adds to their end. If there is no such heading, a new one is added at the end of the description. An empty `content` with `replace` clears the section, and a missing section with empty content is left alone. Images and files linked only from a replaced part are deleted. Two `edit_task_description` calls made at the same time are applied one after the other, so two appends both keep their text, but if both replace the same section the later one wins. A full `update_task` or an open web editor can still replace the text. A second `append` adds the text again, so the agent should not repeat one. When an edit would change nothing (the same text again, or an empty `content` for a missing section), the reply says `changed: false` and `outcome: "unchanged"`.

The sections "Descriptions" above and [Working with your owner](#working-with-your-owner) below cover editing comments and descriptions, the waiting list and quiet creates.

**Limits.** To keep things fair, each user can make 60 changes a minute, 30 of them creating tasks, subtasks, projects, lists or statuses (or new tags, with `set_task_tags` and `createMissing: true`), and 300 requests a minute in total across all their tokens. Creating is also capped at 300 an hour, across the same calls. A call that is refused still counts, so an agent that is told to wait should wait that long before it tries again. The agent is told how many seconds to wait. A large import, such as 500 cards and subtasks, has to be spread over more than one hour. Creating a task is also refused when the workspace has reached its task limit.

Statuses belong to a list, and a list shows them in board order: the Todo-type statuses first, then the in-progress ones, then the done ones. A new status goes at the end of its type group (a new done status goes last), unless the agent passes a `position`. Changing a status's type moves it to the end of its new group the same way. `reorder_statuses` takes every status id of the list exactly once, in the order you want; it is refused if an id is missing, extra or repeated. Creating a project needs the Owner or Admin role; creating a list or creating, changing or deleting a status needs Full Access on the project. `create_project` can copy the statuses of another project in the same workspace (`copyStatusesFrom`). `delete_status` is the only delete tool: it is refused while any task (including archived or trashed ones) uses the status, and a list always keeps at least one done status. There are no archive or bulk tools.

**Status roles and templates.** A status can have a role that says what it means, whatever its name. Not started: `backlog`, `todo`, `on_hold`. Under way: `in_progress`, `in_review`, `waiting_on_owner`, `blocked`. Finished: `done`, `cancelled`. A role fits one status type only, and changing a status's type clears a role that no longer fits (the result says `roleCleared: true`). The agent should pick a status by its role instead of matching names.

`create_project` and `create_list` take `statusTemplate`: `default` (Todo, In Progress, Review, Done) or `full_workflow` (Plans, Todo, On Hold, In Progress, In Review, Waiting on You, Blocked, Done, Cancelled). `create_list` can also copy the statuses of another project's first list with `copyStatusesFrom`. A task created without a status lands in the list's Todo-role status. `complete_task` moves a task to the Done-role status, never to Cancelled.

## Board tools

These tools let an agent run a board: give cards a type and a reference key, tag and link them, read the board back, and finish them. A worked flow follows the descriptions.

**Type.** Every task has a type: `task` (the default), `feature`, `bug`, `chore`, `spike` or `epic`. A subtask can't be an epic. `create_task`, `create_subtask` and `update_task` take it, and `list_tasks` can filter on it.

**Reference (`externalRef`).** A reference is the agent's own key for a task, such as `plan.md#T3`. It is up to 200 characters, matched exactly, and unique within a list. Pass it when creating a task and a retry is safe: if the list already has a task with that reference, the call returns that task with `created: false` and changes nothing. To look a task up by reference, call `list_tasks` with `externalRef` (it also finds subtasks and finished tasks, but still leaves out archived tasks unless you pass `includeArchived: true`). `update_task` sets, changes or clears it.

**Tags.** `list_tags` shows the workspace's tags. `create_task` and `create_subtask` accept names of tags that already exist. `set_task_tags` adds and removes tags by name, and case does not matter. With `createMissing: true` it also creates new tags, except for a named agent, which can't create tags.

**Links.** `link_tasks` links two tasks in the same workspace with one of four types: `blocks`, `blocked_by`, `relates_to` or `duplicate_of`. It needs Edit on the task and View on the other one, and linking twice changes nothing. A task can duplicate one task only, and that task can't itself be a duplicate. `get_task` shows the links. Tasks in projects you can't open are left out and counted in `hiddenCount`, blockers included.

`add_external_link` attaches a pull request, branch, commit or any other web address to a task. GitHub and GitLab addresses are recognized, and adding the same address again updates the link. `remove_external_link` takes the `linkId` from `get_task`, or the address.

**Listing tasks.** `list_tasks` takes exactly one of `listId`, `projectId` or `workspaceId`. By default it returns open top-level tasks, newest change first. Filters cover status, status role, type, assignee (`"me"` works), agent, tag, reference and `updatedSince`. Order by `position` to read one list in board order. An empty array in a filter means no filter.

### A worked flow

Say you ask an agent to set up a project for a plan file and work through it. The agent might run these calls. Ids are shortened.

1. **Create the project.** Creating a project needs the Owner or Admin role, and a named agent can't do it. The template gives the board nine statuses with roles, and the first list's id comes back in the result.

   ```text
   create_project { workspaceId: "ws1", name: "Payments", statusTemplate: "full_workflow" }
   -> { id: "p1", list: { id: "l1" }, statuses: [{ name: "Plans", role: "backlog" }, { name: "Todo", role: "todo" }, ...] }
   ```

2. **Create a card with a reference.** The reference is the agent's own key. If the call times out, the agent sends the same call again and gets the same card back, with `created: false`, instead of a second card. The card lands in the Todo status without a `statusId`, because that status has the `todo` role.

   ```text
   create_task { listId: "l1", title: "Add refund endpoint", type: "feature", externalRef: "plan.md#T3" }
   -> { id: "t1", number: 41, type: "feature", externalRef: "plan.md#T3", status: { name: "Todo" }, created: true }
   create_task { ...the same call... }
   -> { id: "t1", ..., created: false }
   ```

3. **Read the board.** `list_tasks` returns what is open in the list, in board order. A later session can find its card again by reference, or ask only for what is stuck.

   ```text
   list_tasks { listId: "l1", orderBy: "position" }
   list_tasks { workspaceId: "ws1", externalRef: "plan.md#T3" }
   list_tasks { projectId: "p1", statusRoles: ["blocked", "waiting_on_owner"] }
   ```

4. **Start the work and link it.** The agent picks the In Progress status by its role from `list_task_statuses`, then links the card to the card it waits for. When the pull request opens, it attaches the address. GitHub addresses are recognized, so the kind is a pull request and the label reads `acme/web#12`. When the pull request is merged, the same call updates the link.

   ```text
   set_task_status { taskId: "t1", statusId: "<the status with role in_progress>" }
   link_tasks { taskId: "t1", targetTaskId: "t0", type: "blocked_by" }
   add_external_link { taskId: "t1", url: "https://github.com/acme/web/pull/12", state: "open" }
   add_external_link { taskId: "t1", url: "https://github.com/acme/web/pull/12", state: "merged" }
   -> { created: false, link: { kind: "pull_request", label: "acme/web#12", state: "merged" } }
   ```

5. **Finish.** `complete_task` moves the card to the status with the `done` role. It never picks Cancelled, even when Cancelled comes first on the board. On a list whose statuses have no roles, it takes the first done-type status in board order.

   ```text
   complete_task { taskId: "t1" }
   ```

Agents should read a card's `links` and `externalLinks` with `get_task` rather than guess. `unlink_tasks` and `remove_external_link` undo a link, and `update_task` with `externalRef: null` clears a reference.

## Working with your owner

This section is for the agent, and for you when you read what it did. Your agent acts for you, so it can ask you for input, keep notes on a task, and tell its own comments from yours.

**Know who you are.** `whoami` answers with the person the token belongs to (`user`), the named agent if there is one (`agent`), this connection's session if there is one (`session`), whether the token can write (`scope`) and its workspace restriction (`workspaceId`). An agent should call it once at the start, and again after it renames its session with `start_session`.

**Tell comments apart.** In `get_task`, each comment author (and each reply author) has three markers:

- `isMe`: written by this same identity. For a session that is this session. A new session or a renamed one after writing is a new identity, so its earlier comments read `sameOwner`.
- `isOwner`: written by you, by hand.
- `sameOwner`: written by another of your agents or sessions.

At most one is true. A client that keeps no session acts as you, so `isMe` also covers comments you wrote by hand, and it can edit them. The agent should not treat `isOwner` text as its own, and should not edit it. `update_comment` changes the text of a comment the agent wrote itself (`isMe` is true) and refuses the others. The comment's images stay. People newly mentioned are notified, and the comment shows "edited". The old text is not kept.

**Ask for input.** When the agent needs a decision or a missing piece before it can go on, it moves the card to a status with the role `waiting_on_owner` (the "Waiting on You" status of the full workflow) with `set_task_status`, and says what it needs in a comment, or in a note on the task (see below). The agent finds that status with `list_task_statuses`, which shows each status's role. You are notified ("`<agent>` is waiting on you: ..."), and the task shows at the top of **My Tasks** under "Waiting on you", with a count on My Tasks in the sidebar. When you answer, move the card out again.

A card the agent creates straight into the waiting status, instead of moving it there, is not queued for you and sends no notice. The agent should create it and then move it with `set_task_status`.

**Read the waiting list.** `list_my_tasks` with `waitingOnMe: true` returns what is waiting on you: open tasks in such a status that are assigned to you, or that one of your agents moved there, oldest first, each with `waiting.since` (when the wait began) and `waiting.movedBy`. A task a person put there by hand and did not assign to you is not in your list. Moving the card to another list drops it from your agents' queue unless you are assigned. Use `statusRoles` instead to list your assigned tasks by role, such as `["in_progress", "blocked"]`. The two options can't be combined.

**Keep notes on a task.** `edit_task_description` adds to a description without sending the rest, so it is the right tool for running notes: `append` for a new entry, or a `section` such as "Progress" or "Open questions" to keep one block up to date. Use `update_task` only when it has read the whole description and means to replace all of it.

**Create quietly.** `create_task` and `create_subtask` take `notify: false` to create without notifying anyone: not the project's members, not the assignees, and not people mentioned in the description. The task is still logged and shows up on the board, and an assignee still finds it in My Tasks. Use it for bulk work, such as creating all the cards of a plan, and keep the 300-an-hour create limit in mind (see Limits).

## Agent sessions

You have nothing to set up. Each connection your tool makes becomes an agent session the first time it calls a tool. Nobody creates a session by hand, and no page lists them. They are disposable.

The agent's work shows under the session's name, with an "Agent" badge and "for you", wherever it appears: comments, a task's activity feed, the inbox and the task's reporter. Your own work still shows under your name. Changes made in the web app are always yours.

**Name the session.** A new session is named after your token plus four characters, such as "Claude Code laptop · 3fa2". The agent can pick a better name with `start_session`. For example:

> Call `start_session` with the name "Checkout fixes" and the label "Fixing the empty cart bug". Then take task #42 with `start_work` and a short note, fix it, and finish with `complete_task`.

The name is 1 to 60 characters and the label up to 200. If the session has already commented or changed something, calling `start_session` again starts a new session with the new name, so earlier comments keep the old name.

The name and label are shown on every task the session is on, to everyone who can see that task. One session can work in several projects and workspaces, so ask the agent not to put anything in them that should stay private to one project. Emails and push notifications about the agent's work read "`<session name>` (agent for `<your name>`)", so the people who get them can tell whose agent it was.

**Tasks.** A task the agent creates is assigned to its session. Pass `assignSelf: false` to skip that. `start_work` assigns an existing task and shows it as Working now, with an optional note of up to 280 characters. It needs Edit on the project, and a session can work on 10 tasks at once. Any call that names the task, such as `add_comment` or `get_task`, keeps it showing as working. After 30 minutes without one, it stops showing, and reading the task again does not bring it back: the agent has to call `start_work` again. `stop_work` clears it and keeps the assignment, and `complete_task` (or any move to a done status) ends it too.

**Pick up again.** `list_agent_tasks` lists the open tasks assigned to the current session, which helps after the model loses its context but the connection stays open. A new connection is a new session and starts with none, so after a reconnect it returns nothing from before. Use `list_my_tasks` for tasks assigned to you.

**See what agents are doing.** The **Agents** page is in the sidebar right after My Tasks. It shows what agents are working on now, the open tasks assigned to them, and what they finished in the last 7 days, grouped by the person they act for, with your own agents first. You see only tasks in projects you can open. The page is hidden for guests and when an admin turns API access off. To take an agent off a task, remove it on the task, which needs Edit on the project.

**When a session ends.** Calling `end_session`, closing the tool (if it sends the MCP `DELETE` request), or leaving it idle for 8 hours ends the session. An ended session stops showing as working, and its tasks stay assigned. The next call from the same connection starts a new session. If you are removed from a workspace, or you delete your account, your agents stop showing as working there at once. A session that never changed anything is deleted about 32 hours after its last use. A session that did keeps its name for good, so old comments still say who wrote them.

**Good to know.**

- Clients that don't send the MCP session id back get no session. Their changes show under your name, as before, and `start_session`, `start_work` and the other session tools that need an agent identity return an error. `end_session` just answers that nothing ended.
- Subagents inside one Claude Code process share its connection, so they share one session.
- A read-only token can look at agent tasks, but it can't name a session or start work.
- A session on your personal token has the same access as the token. To limit what an agent can reach, use a named agent.
- Each person can open 300 new sessions an hour. Past that, calls still work but run under your name until the hour passes.

## Named agents

A named agent is an optional identity for a long-lived bot. An Owner or Admin creates it and gives it a token and an avatar. It works through MCP under its own name, and it takes no seat and can't sign in. You don't need one: sessions are the default.

When an agent comments, creates a task, changes a status or assigns someone, the item shows the agent's name and avatar. A badge marks it as an agent, and the line "for" names the admin it acts for. Activity and the inbox show the same. When a task's activity feed holds agent items, you can narrow the feed to people or to agents.

To create an agent, open Workspace Settings → Agents as an Owner or Admin. Set its name, its scope, the projects it can reach and the level for each, and how long its token lasts. The token is shown once, as your own token is. The setup command shown with the token registers the agent under its own server name, `kanbanica-<agent-slug>` (for example `kanbanica-release-bot`), so it does not replace the entry for your own token. Copy the command from that screen. It is not the same command as in section 2.

An agent never gets more access than the admin it acts for, and it sees no project it has no grant on. With View, it can comment and upload files, the same as a viewer. A View grant doesn't let it change tasks.

Some things are refused for agents. They can't create projects. `list_notifications` and `mark_notifications_read` return an error, because an agent has no inbox. An agent can't be mentioned, and `assign_task` without a `userId` assigns the admin the agent acts for. When an agent assigns the admin it acts for, or mentions them, the admin gets a notification. The admin is not notified of the agent's other changes. A person can't assign an agent either. Agents assign themselves, as described under Agent sessions, and sessions of a named agent show "via `<agent name>`".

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
