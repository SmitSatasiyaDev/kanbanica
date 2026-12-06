# Changelog

All notable changes to Kanbanica are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## Versioning policy

Given a version `MAJOR.MINOR.PATCH`:

- **MAJOR** — incompatible changes: database migrations that require manual
  steps, removed/renamed environment variables, or breaking API changes.
- **MINOR** — new features and enhancements that are backward compatible.
- **PATCH** — backward-compatible bug fixes and small improvements.

Until `1.0.0`, the project is considered pre-release: `0.x` versions may include
breaking changes in a MINOR bump. From `1.0.0` onward, the rules above apply
strictly. Each release is tagged `vX.Y.Z` in git.

<!--
Maintainers: when cutting a release, move items from "Unreleased" into a new
dated section, e.g.:

## [1.0.0] - 2026-08-01
### Added
### Changed
### Fixed
-->

## [Unreleased]

## [0.15.0] - 2026-12-06

### Added
- Orbit is now the only admin panel. It has an Overview with live counts and recent
  activity, a searchable Users list with a page per user (workspaces, sessions, ban,
  role, set password, delete, impersonation), Workspaces with force delete, Support
  (Tickets and Help center), Analytics and an Audit log. They replace the old `/admin`
  pages, and nothing the old pages did is gone.
- Orbit → Users → a user has "Set password" for people who lost theirs on an instance
  with no email. It signs the user out everywhere and is written to the audit log. It
  refuses your own account, banned users and admins (demote an admin first, or use
  `pnpm create:admin`).
- Email and password sign-in is on `/login` for everyone. "Email me a magic link
  instead" is the secondary button when SMTP is configured or the app is not in
  production. "Forgot password?" shows whenever SMTP is configured. In production
  without SMTP the form says to ask an admin.
- Failed password sign-ins are limited per account: 10 failures per account and client
  address, and 100 per account across all addresses, in each 15-minute window. Then
  `/sign-in/email` answers 429 with a wait time. Magic link, the sign-in code and
  Google are not affected. If someone is locked out, an admin can clear the counters
  (SQL in `docs/authentication.md` § 9).
- A signed-out visit to an Orbit page returns you to that page after sign-in. An admin
  lands on it; anyone else lands in the normal place.
- Orbit keeps the last live admin. Demoting, banning or deleting the only active admin
  is refused, even when two admins act at the same moment. The only active admin also
  can't delete their own account from the Profile page.

### Changed
- The `/admin` panel is gone. Every `/admin/*` URL redirects (307) to its Orbit page,
  and `/admin/login` redirects to `/login`.
- The link to Orbit is called "Admin Console" everywhere, and shows on small screens.
- The sign-up switch in Orbit → Settings → Authentication is now called "Open
  sign-up". It controls only who can create an account. The login form no longer
  changes with it.
- `/forgot-password` and `/reset-password` follow SMTP only (they used to need Open
  sign-up as well). A reset also lets a magic-link or Google user add a password.
- Impersonation starts from Orbit → Users → a user, and "Exit impersonation" returns to
  that user's page. Admins and your own account can't be impersonated, and the route
  says so with a 403.
- Better Auth's own admin endpoints under `/api/auth/admin/` now answer 404, except
  exit-impersonation and the permission check. Orbit does these jobs with the
  last-admin check, session cleanup and audit log.
- Workspace force delete needs the workspace name in the request. It hides the
  workspace first, deletes the stored files (task files including the trash, channel
  files, unsent uploads, agent pictures) and answers 502 if a file can't be deleted.
  The workspace then stays hidden, and running the delete again finishes it.
- A workspace owner's "Delete forever" now deletes the workspace and its files for
  good, and it is written to the audit log. Before, it only hid the workspace and kept
  every row and file. It is refused while an admin impersonates the owner, and members'
  open tabs update at once. If a file can't be deleted, the workspace stays closed: the
  owner can try again while the dialog is open, or an admin can finish it in Orbit.
- Deleting a channel deletes its files first. Deleting a channel message deletes its
  files and they are no longer readable at once; a file that can't be deleted is
  retried by the daily `trash.auto-purge` job.
- Migration `0048` makes `channel_message_attachment.message_id` nullable. A file
  attached in a channel waits as an unsent upload until the message is sent. A person
  can have 20 unsent channel uploads at a time, and the daily `trash.auto-purge` job
  deletes uploads that were never sent after 24 hours. Uploading to a workspace that is
  being deleted is refused.
- Help articles and support tickets check their input: malformed requests now answer
  400, and a duplicate help article slug answers 409.

### Removed
- `GET /api/admin/dashboard`, `GET /api/admin/analytics/feature-usage`,
  `GET /api/admin/users`, `GET` and `DELETE /api/admin/users/[id]`, and
  `POST /api/admin/users/[id]/ban` and `/unban`. Orbit pages read the data on the
  server.
- The "Recent Email Outbox" card on `/dashboard`.

### Fixed
- A password set on the Profile page could not be used on `/login`, and a first admin
  on an instance without SMTP could not sign in there at all.
- `/complete-profile?next=/\evil.com` could redirect to another site.
- `/dashboard` showed every signed-in user the subjects of the instance's five newest
  emails.
- Force deleting a workspace left its task attachments, inline images and channel files
  in storage, and put the unescaped workspace name into the notice email.
- Attaching a file in a channel always failed with a 500 and left the file in storage.
- Deleting a channel left its files in storage, and deleting a channel message left its
  files downloadable.
- The first support ticket on a new install failed with a 500, and two people filing
  tickets at the same moment could skip or burn a ticket number or pass the
  open-ticket limit.
- A person's own support ticket page showed them the id of the admin who handled it.
- The Publish switch did nothing when creating a help article.
- `%` and `_` in the Orbit audit log search matched as wildcards.
- The Orbit workspaces, tickets and audit log lists answered 500 for a page that wasn't
  a number or a search with a NUL byte in it, and `%` and `_` in the workspaces and
  tickets search matched as wildcards.
- Banning, demoting or deleting an admin left the sessions they had opened as other
  users alive for up to an hour.
- Two admins demoting or banning each other at once could leave the instance with no
  admin.
- Any admin session could call Better Auth's admin endpoints and skip Orbit's rules,
  and `list-user-sessions` returned live session tokens.
- In a channel, a long file name pushed the download icon off the screen, and file
  cards lagged behind the theme when you switched between light and dark.

### Upgrade notes
- Back up first. Migration `0048` runs automatically and is a quick `DROP NOT NULL`
  with a 5-second lock timeout. See DEPLOYMENT.md § 8, "Upgrading to 0.15.0".
- A workspace an owner deleted before this release stays `DELETING` with its rows.
  Finish it with the force delete in Orbit → Workspaces.
- Reverse-proxy rules that special-cased `/admin` can be removed. Scripts that called
  `/api/auth/admin/*` or the removed `/api/admin/users` routes get 404.
- Password sign-in now has the per-account limit above. Behind a proxy that doesn't
  pass the client address, every visitor counts as one address, so the 10-failure
  limit then applies to the account as a whole.

## [0.14.0] - 2026-12-05

### Added
- Epics. A card can belong to an epic from a picker on the task page and panel, or with
  `epicId` over MCP. An epic shows its tasks with a progress bar, and cards show an epic
  chip on List and Board, with an Epic filter. Epics and their members can sit in
  different projects, and people see only the epics in projects they can open.
- Card templates. An admin gives each card type a starting description and can require
  sections and fields (Project Settings and Workspace Settings → Card templates). With
  Enforce on, a card can't be created until its required sections have their own text
  (a screenshot alone doesn't count) and its required fields are set. A refused create
  says what to do, for example "add your own text under Steps to reproduce; set
  Priority." The create-task dialog fills the template in when the Type changes and
  shows the requirements under the title. Template text keeps its alignment. A
  project's template wins over the workspace's, and a project page previews the
  inherited one. The rule applies to people and agents alike.
- Subtasks in the create dialog. Every Add subtask input has a "More options" link that
  opens the create dialog in subtask mode, with the parent shown above the title. When
  an enforced template refuses a quick subtask, the dialog opens by itself with the
  typed title kept, so the missing sections and fields can be filled in.
- Card keys. Set a Card key prefix in Workspace Settings → General, and every card has a
  key like `KAN-123`, shown on the task and copyable.
- GitHub integration. Connect a repository in Workspace Settings → Integrations and
  pull requests and branches that name a card key link to the card. Cards can move to In
  Progress, In Review and Done by status role (a switch per repository). A card in an
  archived list or project is linked but not moved or notified. A merge into a list
  with no Done-role status moves the card to the first closed status that is not
  Cancelled. Each repository has its own webhook secret, shown once and rotated with a
  24-hour overlap, and a copyable payload URL. Removing a repository asks for
  confirmation with a filled red button. An instance admin turns it on in Orbit →
  Settings → GitHub webhooks, or with `GITHUB_WEBHOOKS_ENABLED=true`. It is off by
  default.
- Token scopes. Tokens and agents now have four scopes: Read only, Read and comment,
  Read and edit tasks and Full access. Each includes the ones before it.
- MCP: `mark_duplicate`, `archive_task`, `unarchive_task`, `list_custom_fields`,
  `set_custom_field` and `list_card_templates`; `epicId` on `create_task` and
  `update_task`; `customFields` on `create_task` and `create_subtask`; `epicId` on
  `list_tasks`; and `key`, `epic`, `epicProgress` and `customFields` on `get_task`. The
  server now has 49 tools.

### Changed
- A new API token defaults to Read and edit tasks. Tokens and agents you already have
  keep their power: Read only is unchanged, and the old Read and write is now called Full
  access.
- Archiving or unarchiving a task that is already in that state no longer writes a second
  activity entry.
- Every card creator, including agents, is now held to the card template of the card's
  type. With Enforce on, this also applies to subtasks.
- The web Add subtask path accepts a description, priority, due date and assignees, so a
  subtask can meet what an enforced template requires.
- Borders of form controls (inputs, text areas, checkboxes, switches, radio buttons and
  select triggers) reach 3:1 contrast in both themes.

### Fixed
- Dialogs no longer leave a strip at the bottom of the screen uncovered by the overlay.
- The On and Off badges and the "restart required" badge in Orbit settings, the progress
  bar fill, and the filter chips' remove buttons on small screens meet contrast and
  tap-target sizes.

### Upgrade notes
- Migration `0047_pm_integrations` runs automatically on start. It adds `task.epic_id`,
  `workspace.card_key_prefix`, `integration_settings.github_webhooks_enabled` and the
  tables `task_template`, `git_repository_link` and `git_webhook_delivery`. It deletes
  nothing. It holds an exclusive lock on `task` while it runs, so the pause grows with
  the number of tasks, and it gives up after waiting 5 seconds for a lock. Stop the app
  first, or run it again at a quieter time if it times out. See `DEPLOYMENT.md`.
- GitHub webhooks are off until an instance admin turns them on in Orbit → Settings →
  GitHub webhooks, or sets `GITHUB_WEBHOOKS_ENABLED=true`. They need a public `APP_URL`
  and a proxy that passes POST bodies up to 2 MiB. See `docs/git-integration.md`.
- A new job, `git.delivery-prune`, deletes old webhook delivery records daily. The worker
  must be running.
- Subtasks that sit under an epic from 0.12.0 are not converted into epic members.

## [0.13.0] - 2026-12-05

### Added
- `whoami` tells an MCP client who it acts as: the person, the named agent, the
  session, the token's scope and its workspace restriction.
- `get_task` marks each comment author with `isMe`, `isOwner` and `sameOwner`, and
  `update_comment` edits a comment the agent wrote itself. Images on the comment stay,
  and people newly mentioned are notified. A client that keeps no session acts as the
  person, so `isMe` also covers comments the person wrote by hand, and it can edit them.
- `edit_task_description` adds to a description or replaces or extends one section
  under a heading, without sending the rest. Two partial edits made at the same time
  never overwrite each other. A full `update_task` takes no lock, so it can still
  overwrite a concurrent edit.
- A "Waiting on you" queue. A move into a status with the role Waiting on You notifies
  the task's assignees, and the owner when an agent made the move. The queue shows as
  the first group on My Tasks and as a count on My Tasks in the sidebar. `list_my_tasks`
  takes `waitingOnMe` to read it and `statusRoles` to filter by role. The new
  notification is "Waiting on you" in Notification settings and in the Inbox filters.
- `notify: false` on `create_task` and `create_subtask` creates quietly: no notice to
  project members, assignees or people mentioned in the description. The activity entry
  and the live board update still happen.

### Changed
- Editing a comment on the web now notifies people newly mentioned in it, as posting a
  comment does.
- Editing a deleted comment is refused ("Comment not found").
- A person who is both an assignee and a watcher gets "Waiting on you" instead of
  "status changed" for that move. People who get "Waiting on you" for a move no longer
  also get "status changed" for the same move.
- MCP create tools are also capped at 300 per hour per user, on top of 30 per minute.
  Refused calls count toward the cap. The server now has 43 tools.

### Fixed
- A failed web comment edit, reply or new comment keeps its text and shows the error,
  instead of clearing the editor.
- Inline images and attachments are deleted from storage before their rows. A file
  that can't be deleted keeps its row, and the daily trash job retries the files of
  deleted comments.
- A deleted comment's files are no longer listed or readable over MCP or the API.
- A failure while sending notifications after a status change no longer makes the
  committed change look failed.

### Upgrade notes
- No migration.
- The `trash.auto-purge` job now also retries the kept files of deleted comments, up to
  500 a day. Nothing to configure.
- "Waiting on you" is on by default for in-app, push and email, and off for sound, for
  people who never saved a preference for it. See `DEPLOYMENT.md`.

## [0.12.0] - 2026-12-05

### Added
- Card types: Feature, Bug, Task, Chore, Spike and Epic. A task has one type (Task is
  the default and shows no badge), and the other types show a badge on List and Board
  cards. List and Board have a Type filter and Group by Type, and the create-task
  dialog has a Type select. An Epic can only be a top-level task.
- External refs, for safe and repeatable task creation from other systems. A task can
  carry a ref that is unique within its list. Creating a task with a ref that already
  exists returns that task (`created: false`) and writes nothing, so a retry never
  makes a copy. The ref shows as a chip on rows and cards, with Copy, Edit, Clear and
  Add ref on the task, and search finds it.
- Links between tasks. "Relates to" and "Duplicate of" join the existing blocks and
  blocked-by links. A task has at most one original, and a duplicate of a duplicate is
  refused. Pull request, branch, commit and URL links can be added to a task too, and
  a pull request carries a state (Open, Draft, Merged or Closed).
- A Links section on the task page and panel, with a "Link a task" picker that
  searches by title or `#number`, and a "Duplicate of #N" line on a task that is a
  duplicate. Rows and cards show indicators for pull requests, linked tasks and
  duplicates, and the type, pull request and link indicators can be reached from the
  keyboard. List and Board have a Links filter.
- Status roles. A status can have a role (Plans, Todo, On Hold, In Progress, In Review,
  Waiting on You, Blocked, Done or Cancelled) that fits its type, set in the status
  settings.
- A Full workflow template (Plans, Todo, On Hold, In Progress, In Review, Waiting on
  You, Blocked, Done, Cancelled) when you create a project or a list. The Default
  template is the old four statuses.
- MCP: `list_tasks`, `list_tags`, `set_task_tags`, `link_tasks`, `unlink_tasks`,
  `add_external_link` and `remove_external_link`; `type`, `externalRef` and `tags` on
  `create_task` and `update_task`; `statusId` on `create_subtask`; `statusTemplate` on
  `create_project` and `create_list`; and `role` on statuses. The server now has 40
  tools.

### Changed
- New tasks land in the list's Todo-role status. On a list without roles that is the
  first open status, as before.
- `complete_task` prefers the Done-role status.
- Search also matches external refs.
- CSV export adds Type and External Ref columns, and CSV import reads Type. An unknown
  Type value is a warning and the row imports as a Task. An Epic on a subtask is still
  an error.
- A new workspace's first list uses the default statuses.
- The List and Sprint list scroll sideways as one block, and the ref chip is hidden on
  narrow rows.

### Fixed
- The activity feeds no longer show the title of a linked or dependent task in a
  project the viewer can't open, and the project activity search no longer finds it.
- Restoring tasks from the Trash whose external ref is now taken by another task
  retries, and then answers "Some tasks changed while restoring. Try again." instead
  of failing.
- The status options menu, dropdown menus and tooltips work from the keyboard.
- The status pills and count pills had low contrast.

### Upgrade notes
- Migration `0046_pm_card_model` runs automatically on start. It adds `task.type`
  (default `task`) and `task.external_ref`, one partial unique index on `task`
  (`task_list_external_ref_unique`, a ref is unique per list among tasks that are not in
  the Trash), `list_status.role` (nullable), and the tables `task_link` and
  `task_external_link` with their indexes. It sets roles on statuses whose name and type
  match a template name exactly, which includes the old defaults Todo, In Progress,
  Review and Done. It deletes no rows.
- A board with an open status before "Todo" (for example Backlog, then Todo) now lands
  new tasks in Todo instead of the first open status, because the migration gives the
  status named "Todo" the Todo role. To get the old landing back, clear the role of that
  status in the status settings.
- The migration takes locks on `task` and `list_status` and holds them until the whole
  file finishes, so reads and writes on those tables wait meanwhile, which is short on
  most instances. It sets a 5-second lock timeout, so if a conflicting lock is held the
  migration rolls back and nothing is half applied. On a busy instance, stop the app
  before upgrading, or run it again at a quieter time if it times out.
- A local development database that applied an earlier draft of `0046` must be reset
  (`pnpm db:reset`, which deletes local data), because the migration was edited after it
  first ran.
- See `docs/task-model.md` for the full model.

## [0.11.0] - 2026-12-05

### Added
- Agent sessions. Each MCP connection from a client that sends the `Mcp-Session-Id`
  header back registers itself as a disposable agent on its first tool call, with no
  setup. The session id is signed and bound to the token it was issued for. The
  session's comments, changes and new tasks show under its own name with an Agent
  badge and "for `<owner>`". It has exactly the access of its token.
- `start_session` gives a session a name and a short label for what it is doing, and
  `end_session` ends it. `DELETE /api/mcp` ends it too. A session that sits idle for 8
  hours ends by itself.
- Tasks that an agent session creates are assigned to it. Pass `assignSelf: false` to
  `create_task` or `create_subtask` to skip that.
- `assign_agent` assigns the calling agent to a task, or takes it off with `unassign`.
  `list_agent_tasks` lists the open tasks assigned to the calling agent.
- "Working now". `start_work` marks a task as being worked on, with an optional note of
  up to 280 characters, and `stop_work` clears it. Any later tool call that names the
  task refreshes a heartbeat. A claim stops showing after 30 minutes without one, and
  it clears when the task is closed. One agent can work on 10 tasks at a time.
- A new Agents page after My Tasks in the sidebar. It lists what agents are working on
  now, what is assigned to them and what they finished in the last 7 days, grouped by
  owner. It is hidden for guests and while API access (MCP) is off.
- Agent chips on List, Board and Sprint rows and cards, and an agents block in the task
  detail. A person with Edit permission on the project can remove an agent from a task.
  `get_task` returns the task's agents as `agentAssignees`.
- The task activity feed shows when an agent took a task, left it, or started or
  stopped working on it.
- A notification caused by an agent session is titled "`<session>` (agent for `<owner>`)",
  so email, push and the digest say whose agent acted.
- A background job, `agents.session-sweep`, runs every 15 minutes and once when the
  worker starts. It ends sessions idle for 8 hours and deletes sessions that never
  wrote anything, a day after they ended. Sessions that wrote are kept.
- The MCP server now has 33 tools. The new ones are `start_session`, `end_session`,
  `assign_agent`, `start_work`, `stop_work` and `list_agent_tasks`.

### Changed
- Writes made through a personal API token by a client that keeps its MCP session now
  show as an agent session acting "for you", instead of under your own name. Clients
  that don't send the session header back are unchanged.
- When a connection's agent session can't be attached, write tools answer "Could not
  attach this connection's agent session. Try again." and change nothing. Read tools
  still run as the token.
- Removing a member clears "Working now" on that workspace's tasks for the agents they
  own. Deleting an account ends their agent sessions and clears all their "Working now"
  claims. Assignments stay in both cases.

### Upgrade notes
- Migration `0045_agents_view_and_sessions` runs automatically on start. It adds the
  `task_agent_assignee` table, eight columns on `agent` (all nullable or defaulted) and
  new indexes. It makes `agent.workspace_id` nullable and rebuilds the agent name index
  as a partial index. It deletes no rows.
- The migration holds locks until it finishes. Writes to `activity_log`, `comment`,
  `notification`, `task` and `workspace` wait while it runs, which is short on most
  instances. It sets a 5-second lock timeout, so if a lock can't be taken in that time
  the migration rolls back and nothing is half applied. On a busy instance, stop the app
  before upgrading, or run it again at a quieter time if it times out. See
  `DEPLOYMENT.md` § 8, "Upgrading to 0.11.0".
- The worker must be running, because it schedules the `agents.session-sweep` job.
- A local development database that applied an earlier draft of `0045` must be reset
  (`pnpm db:reset`), because the migration was edited after it first ran.

## [0.10.0] - 2026-12-05

### Added
- **Agents.** Workspace Owners and Admins can create named agents in Workspace Settings →
  Agents. Each agent has its own MCP token, avatar and project-level access (View, Edit
  or Full Access, never more than the admin it acts for), and the token can be revoked at
  any time. You pick the token's expiry (30, 90 or 365 days, or never) when you create or
  reissue it, and the setup command registers each agent under its own server name, such
  as `kanbanica-release-bot`. Agents don't take a member seat and can't sign in.
- **Agent authorship.** Comments, created tasks, status changes, edits, assignments and
  notifications made through an agent's token show the agent with an "Agent" badge and
  "for `<admin>`". The task activity feed can show only people or only agents, and the
  notification search finds an agent by name. The MCP `get_task` tool and the
  notifications API mark each author as human or agent.
- **Owner notifications from agents.** When an agent assigns a task to its owner or
  mentions them, the owner gets a notification. Watcher and broadcast notifications caused
  by the owner's own agent stay filtered out.
- **`reorder_statuses` MCP tool.** It sets the board order of a list's statuses. Send
  every status id of the list once, in the new order; a partial, repeated or out-of-date
  list is refused and nothing changes. It needs Full Access on the project.
- **`position` on `create_status` and `update_status`.** A 0-based place in the board
  order. A value past the end puts the status last.

### Changed
- Removing a member also revokes the tokens of agents that act for them in that
  workspace. Agent tokens can't create projects or read notifications.
- A new status goes at the end of its type group by default: after the last Open status
  for Open, after the last Active one for Active, and last for Closed. This applies on
  the web and over MCP. It used to go to the very end of the list.
- Changing a status's type moves it to the end of its new type group and updates its
  dashboard category to match, unless you give a category yourself. Sending the type a
  status already has changes nothing, so a custom category such as Review stays.
- Reordering statuses on the web now checks the order against the list. If another tab
  or person changed the statuses in the meantime, you get a "statuses changed in another
  tab" message and the list refreshes, instead of a partial order being saved.
- Archived lists and projects refuse status changes: creating, renaming, reordering and
  deleting a status answer "List not found" or "Status not found". Creating a list in an
  archived project answers "Project not found".

### Upgrade notes
- Migration `0044_agents_as_authors` adds two tables and five nullable columns. It runs
  automatically on start and needs no manual step. Existing comments and activity stay
  attributed to people.

## [0.9.0] - 2026-12-05

### Added
- **MCP tools for projects, lists and statuses.** Agents can use `list_statuses` to read a
  list's statuses, `create_project` and `create_list` to make a project or list, and
  `create_status`, `update_status` and `delete_status` to add, change or remove a status.
  The tools follow the web app's rules: creating a project needs the Owner or Admin role,
  and lists and statuses need Full Access on the project. A status that any task still
  uses, archived or trashed tasks included, can't be deleted, and neither can the last
  done status of a list. `delete_status` is the only MCP tool that deletes anything.
  There is no `archive_status`, because statuses can't be archived.
- **Copy statuses from another project.** The create-project dialog has a Statuses
  picker. It copies the statuses of an existing project's first list into the new
  project, instead of the four default statuses. `create_project` takes the same choice
  as `copyStatusesFrom`.

### Changed
- Creating a project, list or status over MCP counts against the create limit of 30 a
  minute, the same limit that applies to creating a task.
- Creating a list in a project you can't see now answers "Project not found". It used to
  answer with the Full Access message.

### Fixed
- Changing the type of a list's only done (closed) status is refused, so every list
  keeps one.
- Deleting a status that only archived or trashed tasks use now shows a clear message.
  Before, archived tasks caused a database error, and trashed tasks were counted as active
  ones.
- Duplicating a list keeps each status's dashboard category. Copied statuses used to fall
  back to the OPEN category.
- Parallel changes to a list's statuses (create, rename, change type, delete) and parallel
  project creation now run one at a time under a row lock. A list always keeps a done
  status, and status names and order stay unique.

## [0.8.0] - 2026-12-03

### Upgrade notes
- **Node 26.** The Docker image is now based on `node:26-bookworm-slim` (was Node
  22). Node 25 and later no longer ship Corepack, so the image installs pnpm
  (version from `packageManager` in `package.json`) with `npm install -g` instead.
  Nothing changes for `docker compose` users: the same `pnpm start`,
  `pnpm worker:start` and `pnpm db:migrate:prod` commands work. For local
  development and for running from source (PM2, systemd), install Node 26 (see
  `.node-version`) and pnpm 12 (`npm install -g pnpm@12`); `corepack enable` no
  longer works there.
- **Check admin emails before upgrading.** Run
  `select email from "user" where email <> lower(email);`. Under invite-only, an
  account stored with a mixed-case email can no longer sign in by magic link or
  Google, because it is treated as a new user. Lowercase those emails first. For an
  admin created with `pnpm create:admin`, re-running
  `pnpm create:admin <email> --password-stdin` now finds the mixed-case row and
  lowercases it (it also sets the password you pipe in and signs that user out
  everywhere).
- **Two migrations.** `0042` adds indexes on `session.user_id`, `account.user_id`
  and `verification.identifier`; writes to those tables wait while they build
  (seconds). `0043` removes project and channel memberships of people who are no
  longer workspace members, after copying them to
  `space_member_orphans_backup_0043` and `channel_member_orphans_backup_0043`.
  People who rejoin later start without their old project access. The backup
  tables are outside the Drizzle schema (`pnpm db:push` offers to drop them) and
  keep user ids; restore and drop instructions are in `DEPLOYMENT.md` § 8 (the SQL
  file's header points there). Back up the database before upgrading.
- **Sessions end immediately** when revoked, banned, deleted or reset (no 60 s
  cache). An open notification stream closes within 60 s.
- **`pnpm create:admin`** takes `--password-stdin`; the password as an argument
  still works, with a warning. It lowercases emails, fixes the case of an existing
  row, and signs the user out everywhere when it resets their password. With
  `--password-stdin` and nothing piped in (a terminal on stdin), it exits with a
  usage hint instead of waiting. A failed run no longer prints the password hash.
- **A short `APP_SECRET`** (under 32 characters) now logs a warning in production.
  It is a warning only; nothing refuses to start.
- **Impersonate** in the legacy admin panel now works: it signs you in as the user
  for up to an hour, with a red banner and an exit button. The banner shows only
  on workspace pages (`/<workspaceId>/...`), not in Orbit, the legacy admin panel
  or onboarding. The request is refused when the browser's origin differs from
  `APP_URL`, so open the admin panel at the `APP_URL` address.
- **Channels:** guests see only the channels they were added to, and a mention
  notifies a guest only if they are in that channel. Only workspace owners and
  admins and channel admins can grant channel admin or remove other members. Other
  members can still add people, as members only; the add-member dialog now shows
  the error when an add is refused.
- **Unverified password users** get a new verification email when they sign in
  while SMTP is configured.
- **Transferring ownership to a guest** now needs a free member seat.
- **Invite-only sign-up.** With the Orbit password sign-up switch off (the default),
  a new account by any method (password, magic link, sign-in code or Google) needs
  an invitation: a workspace invite for that email, or an active invite link.
  Existing users always sign in. On instances with
  `NEXT_PUBLIC_SHOW_LANDING_PAGE=true`, new visitors who click "Get Started Free"
  now see the "You need an invitation" message. To keep open registration, turn the
  switch on in **Orbit → Settings → Authentication**. Setting `ALLOW_PASSWORD_SIGNUP=true`
  also works, but only while the switch has never been saved; a saved switch wins.
- **Magic links expire after 10 minutes and are stored hashed.** Links issued
  before the upgrade stop working, together with their fallback code, so users
  request a new one.
- **Invite activation needs a verified email.** Pending workspace invites are
  accepted on sign-in only when the user's email is verified. An unverified
  password account joins through the invite link instead.
- **Deleting an account needs a sign-in within the last 10 minutes.** Older
  sessions are asked to sign in again.
- **Email verification follows SMTP settings without a restart.** Unverified
  password users are asked to verify as soon as SMTP is configured.
- **Joining through an invite link asks for confirmation.** Signing in from an
  invite link no longer joins automatically; the user lands on `/join/<token>` and
  clicks Join or Cancel.
- **Client IP for rate limiting is automatic.** The sign-in rate limiter and
  session records find the visitor's IP by themselves, with no settings. A new
  server, `node server.mjs`, takes the real connection address and, while it is a
  trusted hop (loopback, private ranges, link-local, Cloudflare's published ranges),
  steps left through `X-Forwarded-For` to the first untrusted address. Behind
  Cloudflare it uses `CF-Connecting-IP`. The `X-Real-IP`, `Forwarded` and
  `True-Client-IP` headers are never read. Cloudflare's ranges are bundled and
  refreshed once a day from `api.cloudflare.com`; an offline server keeps the
  bundled list. Trusting Cloudflare's ranges does not prove traffic comes from your
  own Cloudflare account; see "Client IP and rate limiting" in `DEPLOYMENT.md` for
  how to close that gap (Cloudflare Tunnel, or Authenticated Origin Pulls with your
  own certificate plus a firewall). The old `CLIENT_IP_HEADER` and
  `TRUSTED_PROXY_IPS` variables are removed. If either is still set, the app logs
  a one-time "no longer used" warning and ignores it. Nothing else is needed.
- **Breaking: production start command.** `pnpm start` now runs `node server.mjs`
  instead of `next start`. The Docker image already does this. If you start the app
  yourself (PM2, systemd), change the command. Without `server.mjs`, all auth rate
  limits share one bucket and a warning is logged when the auth module first loads.
- **Breaking: Docker Compose binds to `127.0.0.1` by default.** The app port is
  published as `${APP_BIND:-127.0.0.1}:${APP_PORT:-3000}:3000`. To keep reaching
  the app directly on port 3000 from another machine, set `APP_BIND=0.0.0.0` in
  `.env`. Dokploy, Coolify and Traefik setups that route to the container are
  unaffected. Use Docker 28.0.0 or later.
- **Breaking for nginx users: add an `X-Forwarded-For` line.** Your location block
  needs `proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;` (or
  `$remote_addr`). Without it, visitors can fake their IP address. Caddy and Traefik
  need nothing.
- **Unused sign-in code routes are switched off.** The extra `/email-otp/*`
  password reset, email verification and email change routes now answer 404. Only
  `/sign-in/email-otp` stays reachable. Changing your email in account settings
  still works; it does not use these routes. No action is needed unless something
  called them directly.
- **pg-boss schema upgrade.** On the first worker start, pg-boss migrates its
  schema from version 46 to 48. This adds two nullable columns, and the previous
  release still starts against the new schema. A new schedule first fires at its
  next slot, not the current one.
- **Email change (Better Auth 1.7.29).**
  - Changing your email in account settings still works. Email-change links sent
    before the upgrade no longer work, so request the change again.
  - Opening an email-change link while signed out no longer signs you in.
  - Confirming a new email no longer marks an unverified account as verified.
- **Manual checks after upgrading.**
  - Send a test push notification (web-push 4).
  - Check the tabs and alerts (daisyUI 5.8).
  - Try the editor's mentions and `/` menu (Tiptap 3.35).
- **Development tooling.** `ultracite` 8.3.2 needs Node `^22.22.2` or `>=24.15`.

### Security
- New accounts are admitted only by one gate (`validateUserInfoGate`) for every
  sign-in method, so turning password sign-up off now makes the instance
  invite-only for magic link, sign-in code and Google as well, not only password.
- Magic-link tokens are stored as a SHA-256 hash and live 10 minutes, the same as
  the sign-in code.
- Pending workspace invites are accepted on sign-in only for a verified email.
- Deleting an account needs a sign-in within the last 10 minutes and is refused
  while an admin is impersonating the user.
- The auth rate limiter takes the client IP from the real connection and trusted
  proxy hops, so a spoofed `X-Forwarded-For` no longer evades it.
- Switched off the unused `emailOTP` password-reset, email-verification and
  email-change routes (they now return 404).
- Page titles no longer reveal the names of projects, lists, sprints or tasks the
  visitor cannot open, and the project settings pages check access themselves.
- Pinned tasks hide pins in projects the user has lost access to.
- Revoked, banned or deleted sessions stop working at once: the session cookie
  cache is off, and the notification stream re-checks its session every 60 s.
- Removing a workspace member also removes their project and channel memberships,
  so old access no longer returns when they rejoin.
- Any workspace member, guests included, could add themselves to a channel as
  channel admin and then delete channels; granting channel admin now needs a
  workspace admin or channel admin.
- Guests no longer receive every channel's name: the workspace layout stopped
  loading the channel list (the sidebar never showed it).
- The legacy admin impersonation route no longer returns the session token, and
  it refuses a request whose `Origin` differs from `APP_URL` (the server-side
  Better Auth call skips Better Auth's own origin check).
- Saved integration secrets are decrypted only with a full-length (16-byte)
  authentication tag.
- Upgraded Next.js to 16.4.6, which fixes seven moderate advisories present in
  16.4.4 (including an image-optimizer SVG bypass).
- Refreshed transitive packages with known advisories inside their existing
  ranges: `hono`, `@hono/node-server`, `qs`, `cross-spawn` (via the MCP SDK) and
  `engine.io` (via `react-email`). `react-email` is now 6.11.17 and
  `@react-email/render` 2.3.1.
- Upgraded `ws` to 8.23.1 (GHSA-37g9-w4hg-h9qr, high), pulled in through
  `react-email` and `socket.io`. Only the email-preview dev server uses it.

### Changed
- Opening a shared invite link no longer joins the workspace on its own. After
  sign-in the user lands on `/join/<token>` and chooses Join or Cancel.
- Email verification for password sign-up and sign-in is re-resolved from the
  SMTP settings on each request, so adding or removing SMTP applies without a
  restart.
- The Orbit password sign-up switch now describes what it controls: open
  registration by every method when on, invite-only when off.
- "Sign in here instead" on `/login/code` no longer burns the code and link of a
  new user this browser can't admit (no invitation here). It shows the code again
  with an explanation, so it can still be typed in the browser that holds the
  invitation. The sign-in screens now say the code is shown after opening the
  emailed link, not sent by email.
- **Dependency upgrades:** better-auth 1.7.15 to 1.7.29, pg-boss 12.38 to 12.40.0,
  nodemailer 10.3 to 10.6.2, files-sdk 3.1 to 3.2.1, daisyUI 5.7 to 5.8.3,
  `@hookform/resolvers` 6 to 7, tailwind-merge 3.7.0 to 3.7.2 and web-push 3 to 4
  (ESM-only, named imports; app behavior is unchanged).
- **Patch and minor refresh:** `@aws-sdk/*` 3.1181, `@tiptap/*` 3.35.1,
  framer-motion, papaparse, postgres 3.4.10, react-hook-form, sharp,
  tailwindcss and `@tailwindcss/postcss`, postcss, vitest 5.1.2 and
  embedded-postgres 18.7.0-beta.19.
- The AWS SDK's new default retry timing is in effect. It still makes 3 attempts,
  and no configuration change is needed.
- Development tooling: biome 2.6.9 and ultracite 8.3.2. In `biome.jsonc`,
  `useSortedClasses` is renamed `useTailwindSortedClasses` and stays off.
  `pnpm lint` loads again but reports about 2.7k existing findings; the CI lint
  step stays advisory.
- `@types/node` is ^26 to match the Node 26 runtime.
- `pnpm-workspace.yaml` now sets `minimumReleaseAge: 1440` and
  `minimumReleaseAgeStrict: false` explicitly. These match pnpm 12's built-in
  default, so nothing changes in practice, except that the project value now takes
  precedence over a stricter global setting a developer may have. The stale
  release-age excludes are removed.
- CI uses `pnpm/action-setup` v6, for pnpm 12 support.
- When the verification email can't be queued at sign-up, the account is still
  created and the error is logged. A later sign-in sends a fresh verification
  email.

## [0.7.0] - 2026-10-27

**Connect AI agents to Kanbanica over MCP, plus a round of security and permission fixes.**
This release adds an MCP server with personal API tokens, closes several
access-control gaps (file downloads, task actions) and upgrades the framework and
most dependencies. **Read the upgrade notes below before updating.**

### Upgrade notes
- **Apply migrations `0039`–`0041` before deploying** (`pnpm db:migrate:prod`, or the
  `migrate` service in Docker Compose). `0039` and `0040` are additive (API tokens,
  rate-limit counters). **`0041` fixes admins created by the `/setup` wizard or
  `pnpm create:admin`**: better-auth 1.7 looks up the password account by user id,
  and those admins were stored under their email, so without `0041` they get
  "invalid email or password" after the upgrade. The migration is a one-line,
  idempotent `UPDATE`; no action is needed beyond running it.
- **Reverse proxy:** if you upload files through nginx, set
  `client_max_body_size 45m;` (the MCP endpoint accepts up to 40 MB per request,
  and nginx's 1 MB default also blocks normal 10 MB uploads). See `DEPLOYMENT.md`.
  Caddy needs no change.
- **Node 22 or newer** is required (the Docker images already use Node 22).
- **Magic links sent before the upgrade stop working.** better-auth 1.7 stores them
  under a new key. They expire after 5 minutes anyway, so users only need to request
  a new link.
- **pg-boss** (background jobs) upgrades its own schema automatically the first time
  the worker starts; nothing to run by hand.

### Added
- **MCP server and personal API tokens.** Users can connect AI tools such as Claude
  Code, Cursor and the Claude app and work on tasks from there: list "my tasks",
  search, read a task with its comments and images, create tasks and subtasks,
  change status, assign, comment (with screenshots), attach files and read
  notifications. The agent acts **as the user** and never sees or does more than the
  web app allows; changes appear in the activity feed and update open boards live.
  There are no delete, archive or bulk tools.
  - Create tokens under the user menu → **API tokens & MCP**: read-only or
    read & write, optionally limited to one workspace, with an expiry. Tokens are
    shown once and stored only as a hash; they can be revoked at any time.
  - Admins can turn the feature off in **Orbit → Settings → API access (MCP)**.
  - Endpoint: `POST /api/mcp`. Requests are rate limited per token and per user.
  - See `docs/mcp-user-guide.md` (setup and usage) and `docs/mcp.md` (spec).

### Fixed
- **Task actions now check the project the task is really in.** A user with access
  to one project could read or change a task, comment, assignee, watcher or time
  entry in another project by sending that project's ids. The location is now
  always taken from the task itself. Moving a task (single or bulk) also checks the
  target list: it must exist, not be archived, belong to the same workspace, and the
  user needs Edit access to the target project.
- **Changing a task's status now needs Edit access.** View-only members could
  change status from the task panel, the task page, the list row menu, and by
  dragging cards on the List, Board and Sprint views. Those controls are now
  disabled for them, and the server refuses the change and any status that belongs
  to another project.
- **Creating a task no longer accepts any assignee or status.** Assignees must be
  active workspace members who can open the project (otherwise they were notified
  about a task they could not see), and the status must belong to the project.
- Watching a task on behalf of someone else needs Edit access and that person's
  access to the task.
- Deleting a comment now checks Full access on the comment's own project, not on a
  project the caller chose.

### Security
- **`/api/files` checked only that you were signed in.** Any signed-in user could
  download any stored file, including private task attachments of workspaces they
  do not belong to, if they knew the file path. Downloads now go through the normal
  workspace and project permission rules (archived projects stay readable, files of
  trashed tasks only for Owners/Admins, chat files need workspace membership,
  avatars stay visible to any signed-in user). Files that are not allowed look the
  same as missing files (404). Path tricks (`..` segments, backslashes) are refused;
  dots inside file names are fine.
- **Uploaded SVG files could run scripts** on the app's origin with the viewer's
  session. Every file is now sent with `X-Content-Type-Options: nosniff`; only
  png, jpg, gif, webp, pdf and txt open in the browser, everything else (SVG
  included) downloads; files that still render get a sandboxing
  `Content-Security-Policy`. File responses also send `Vary: Cookie`, so a browser
  does not show one account's cached file to the next account that signs in.
- Dependency advisories resolved: **next** (2 critical, 1 high), **zod** (high),
  **source-map-js** via postcss (high), **nodemailer** (2 high, 7 moderate), and,
  through the MCP SDK and other packages, **proxy-addr** (critical),
  **body-parser** (high), **ip-address** and **fast-uri**. `pnpm audit --prod`
  now reports no known vulnerabilities.

### Changed
- **Dependency upgrades:** Next.js 16.4, React 19.3, better-auth 1.7, Tiptap 3.32,
  pg-boss 12.38, nodemailer 10, files-sdk 3, framer-motion 14, vitest 5,
  `@hookform/resolvers` 6, zod 4.6, drizzle-orm 0.45.4, AWS SDK 3.1156 and other
  patch/minor updates. Nodemailer now ships its own types, so `@types/nodemailer`
  was removed.
- Task, comment, attachment, project and notification logic moved into shared
  services (`lib/services/*`) used by both the web app and the MCP endpoint.

## [0.6.0] - 2026-10-13

### Fixed
- **`email.outbox-reap` no longer fails on every run.** Emails stuck in the
  `sending` state after a worker crash are marked `failed` again (the cutoff
  date was passed to the database driver unencoded).
- Space Activity avatars now show the user's photo instead of initials.
- **A task due today no longer turns "Overdue" a few hours after you set it.**
  Due dates are now calendar days, and "today" is computed once, in your own
  timezone, everywhere (list/board/calendar, My Tasks, workspace overview,
  filters and search). See `docs/due-dates.md`.

### Added
- **Timezone setting** (Profile → Timezone). Auto-detected from the browser on
  first visit; also used for the daily email digest.
- **Space Activity redesign.** Full-width timeline grouped by day (in your
  timezone), with search (task, `#number`, person, activity text), activity-type
  and date-range filters, clickable task/list links, exact timestamps on hover
  and "Load more" pagination.
- **Orbit → Queues → queue details.** Click a queue to see its status, last run
  and last success, schedule, the latest failure's error, recent runs
  (filterable by state) and queue settings.
- **Orbit → Email** shows Outbox and Events as tabs with totals, so delivery
  events are no longer hidden below the outbox; all outbox columns (status,
  attempts, created) fit on every screen size.

### Changed
- `task.due_date_start` / `task.due_date_end` and `sprint.start_date` /
  `sprint.end_date` are now `date` columns (migrations `0037`, `0038`; existing
  values are converted automatically). Sprint auto-close waits until the end
  day is over in every timezone, and due-date reminders are sent per
  recipient's own timezone. CSV export writes
  `YYYY-MM-DD`; import requires it. Migrations `0036`–`0038` must be applied
  before deploying.

## [0.5.0] - 2026-10-09

### Added
- **Daily Checklist.** A personal, per-user recurring checklist per workspace
  (`/[workspaceId]/daily-checklist`) with month calendar, history, recurrence,
  stop/delete of series (history is preserved) and a Focus Mode.
- **Password sign-up switch** in Orbit → Settings → Authentication. Overrides
  `ALLOW_PASSWORD_SIGNUP` (which remains the fallback) and applies without a restart.
- Status color picker with hex validation for list statuses.
- Automatic light/dark appearance script.
- **Verification-code sign-in.** A magic link opened in a different browser shows
  a 6-digit one-time code (not emailed) to enter where sign-in started. Codes are stored
  hashed, expire after 10 minutes, lock after 5 wrong attempts, and are rate
  limited per IP and per email. No migration required. A magic link opened in a
  different browser than the one that requested it no longer signs in directly;
  it shows the code (copy button, or "Sign in here instead") at `/login/code`.

### Changed
- `task_created` notifications are now opt-in: in-app and push default to off for
  users who have not saved a preference. Saved preferences are respected;
  assignees still get `task_assigned`.

### Fixed
- Dependency activity entries no longer render `"undefined"` for the task title.

### Documentation
- Persistent storage is now called out as **required** for image-only deployments
  (Dokploy, Coolify, `docker run`): mount a volume at `/app/uploads` or use S3/R2,
  otherwise uploads are lost on redeploy. The container also logs a warning at boot
  when `/app/uploads` is not a mounted volume.

### Upgrade notes
- Six new database migrations (0030–0035: checklist tables and the password
  sign-up column) are applied automatically on start. All are additive. No
  environment variable changes.

## [0.4.0] - 2026-10-05

### Added
- **Trash for deleted tasks.** Deleting a task (or bulk-deleting) now moves it to a
  workspace Trash instead of removing it. Owners and admins can restore tasks or
  delete them forever from the user menu → Trash; tasks left in the Trash for 30
  days are purged automatically. Trashed tasks still count toward the workspace
  task limit until permanently deleted. See `docs/trash.md`.
- Platform-wide switch to turn notification emails on or off (Orbit → Settings →
  Notifications). Magic-link, invite and password-reset emails are unaffected.
- Member search in the assignee pickers, and an Orbit Settings landing page.
- Each subtask row on Board cards shows a status dot with the subtask's own
  status name on hover.
- Web Push: server-side VAPID key generation in Integrations settings.

### Changed
- Invite links: the invite page and post-auth handling were reworked so logged-out
  and mismatched-account visitors land in the right place.
- Web Push VAPID subject is normalized when saved.

### Fixed
- **Sprint auto-close never ran** — the job is now registered and scheduled.
- The comment composer no longer grows without bound on large pastes.

### Upgrade notes
- Two new database migrations (task trash, notification-email toggle) are applied
  automatically on start. No environment variable changes.

## [0.3.0] - 2026-10-02

### Added
- First-time users with no display name are asked for one (`/complete-profile`)
  before an invitation is auto-accepted or an invite link is joined.
- Workspace owners and admins are notified when someone joins through the
  shared invite link.
- **One container is now a complete deployment.** Run the image with no command
  and it applies pending migrations, then runs the web server *and* one
  background worker together — the flow you get from a platform that deploys a
  registry image once (Dokploy, Coolify, CapRover, a bare `docker run`). A new
  entrypoint (`scripts/docker-entrypoint.sh`) picks the role; both processes are
  supervised, so if either one exits the container exits and your restart policy
  brings the pair back.
- `KANBANICA_ROLE` selects the role by environment instead of by command:
  `all` (the default — migrate + web + worker), or `app`, `worker`, `migrate`
  individually. Useful where setting an env var is easier than overriding a
  container's command.
- `KANBANICA_RUN_MIGRATIONS=false` skips the migration step, for a managed
  database whose application user may not run DDL. Defaults to `true` for
  `all`/`migrate` and `false` for `app`/`worker`.
- `.gitattributes` pinning `*.sh` to LF, so a Windows checkout can't bake a CRLF
  entrypoint into an image built with `docker-compose.build.yml`.

### Changed
- The image's default `CMD` is a sentinel (`kanbanica`) read by the new
  `ENTRYPOINT`, rather than `pnpm start`. **Any explicit command is still run
  verbatim**, which is how all three compose services continue to select their
  role — see the upgrade notes.
- `HEALTHCHECK --start-period` raised from 40s to 90s: in the default `all` role
  the web server starts only after migrations have been applied, and the
  migration step itself waits for a cold database.

### Fixed
- **Invitation acceptance showed "Invitation invalid" / "Unauthorized"** even
  though the invitation had been accepted. The invite page now checks the
  invite's state first, treats an invite already accepted by the current user as
  success, and shows a distinct message per error. A logged-out visitor's
  `/invite/<token>` now survives login. Blank user names fall back to the email
  in notification titles and the project Add Member dropdown. Documented in
  `docs/bugs/2026-10-02-bug-invite-accept-shows-invalid-and-blank-names.md`.
- **Background worker never started on a single-container deploy.** Pointing
  Dokploy (or any platform that runs the image once) at the registry image gave
  the web server alone: no worker, and no migrations. Because email is enqueued
  by the app and sent by the worker, magic-link sign-in silently never arrived —
  and `/api/health` passed throughout, so nothing looked wrong. Documented in
  `docs/bugs/2026-10-02-bug-worker-not-started-on-single-container-deploy.md`.

### Upgrade notes
- **Nothing to do for a `docker-compose.yml` deployment.** `docker compose pull
  && docker compose up -d` is the whole upgrade. All three services set
  `command:` explicitly, and the entrypoint runs an explicit command verbatim —
  behavior is unchanged. No migration needs manual steps, no environment
  variable changed, and both volume names and the runtime uid/gid (1001) are
  untouched.
- **Deploying a single container? Clear the command field.** If your platform's
  app has a command override set (e.g. `pnpm start` carried over from an earlier
  release), that still wins and you will still get the web server alone. Leave it
  empty to get migrate + web + worker.
- **Keep a single-container deployment at one replica.** Each replica would run
  its own worker, and two workers can double-process jobs. To scale the web tier,
  split the roles instead (`KANBANICA_ROLE=app` plus one `KANBANICA_ROLE=worker`)
  — and see the single-app-instance limit in `DEPLOYMENT.md` § 9.
- **Don't set `PORT`.** The image's `HEALTHCHECK` probes `:3000` inside the
  container; map the port externally instead.

## [0.2.0] - 2026-10-01

### Added
- Published-image install path: `docker compose up -d` now pulls
  `ghcr.io/stack256org/kanbanica` instead of building on your server. New
  `docker-compose.build.yml` covers build-from-source.
- `docs/releasing.md` documenting the release pipeline, and product screenshots
  in `docs/screenshots/`.
- `pnpm docs:sync` / `pnpm docs:check` (`scripts/sync-readme.mjs`) keep the
  README's `docker pull` block in step with `package.json`.

### Changed
- Docker: one image now serves all three roles (`app`, `worker`, `migrate`),
  selected by `command:` — `Dockerfile.worker` is removed and
  `next.config.mjs` no longer uses `output: "standalone"`. The image ships the
  real source tree with a `--prod` `node_modules`, so `pnpm worker:start`,
  `pnpm db:migrate:prod` and the admin-recovery scripts all run inside any
  container. This also removes the hand-maintained copy of sharp's native
  libvips that the standalone file-tracer needed.
- `docker-compose.yml` now **pulls the published image** instead of building
  locally (`docker compose up -d`, no `--build`), with `IMAGE_TAG` to pin a
  version and `APP_PORT` to move the host port. Build-from-source moved to the
  new `docker-compose.build.yml`; `docker-compose.external-db.yml` still
  overlays either one. Volume names are unchanged, so existing deployments
  reattach to their data.

### Fixed
- Documented commands that could not work: `pnpm worker:start` /
  `pnpm db:migrate:prod` were listed for an image with no `pnpm` in it, and
  `curl localhost:3000` was documented while the compose file bound no host
  port.
- README links, and the release workflow's handling of the commit CI actually
  tested (`workflow_run.head_sha` rather than `github.sha`).

### Upgrade notes
- **Nothing to do for a `docker-compose.yml` deployment.** `docker compose pull
  && docker compose up -d` is the whole upgrade. No migration needs manual
  steps, no environment variable changed, and both volume names and the
  runtime uid/gid (1001) are untouched.
- **`Dockerfile.worker` no longer exists.** If your platform (Dokploy, Coolify,
  Kubernetes, …) has a service configured to build from that path, point it at
  the single published image with `command: pnpm worker:start` instead. Same for
  a migration service: `command: pnpm db:migrate:prod`.
- **`docker compose up -d --build` no longer builds anything** — the default
  compose file has no `build:` section. Use
  `docker compose -f docker-compose.build.yml up -d --build`.
- **The app now binds a host port** (`${APP_PORT:-3000}:3000`), where before it
  only used `expose:`. Behind a reverse proxy on the same Docker network,
  replace that block with `expose: ["3000"]`, or set `APP_PORT` to something
  free.

## [0.1.0] - 2026-08-17

### Added
- Open-source release preparation: `LICENSE` (MIT), `README`, `CONTRIBUTING`,
  `SECURITY`, `CODE_OF_CONDUCT`, issue/PR templates, and CI (typecheck + build).
- Self-hosting support: application `Dockerfile`, `docker-compose.yml`,
  `/api/health` endpoint, container-safe migration runner, and `DEPLOYMENT.md`.
- Local-development guide (`SETUP.md`) and architecture overview
  (`ARCHITECTURE.md`).
- Configurable object storage via `STORAGE_DRIVER` (local / S3 / R2).
- Environment-overridable branding (support email, marketing domain).

### Changed
- Production startup now requires at least one authentication provider
  (SMTP or Google OAuth) so login cannot silently fail.

### Notes
- This is the pre-1.0 development line. The first public release will be tagged
  `v1.0.0` after the Release Candidate verification pass.
