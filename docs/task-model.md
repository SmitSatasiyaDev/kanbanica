# Task model: card types, refs, links and status roles

Status: built for release 0.12.0. The services, the MCP tools, the status screens and the card views (type, ref, links, filters) are in place. Release 0.13.0 adds what the `waiting_on_owner` role does and how a description can be edited in parts (both below). It has no migration.

This page describes how a task carries a type, an external ref and links, and how a list status carries a role. The tools that use them are in `docs/mcp.md` §15 and §16. The agent side is in `docs/agents.md`.

## The pieces

| Piece | Stored in | Changed through |
|---|---|---|
| Card type | `task.type` | `createTask`, `createSubtask`, `updateTask` (web actions), `create_task`, `create_subtask`, `update_task` (MCP) |
| External ref | `task.external_ref` | the same calls |
| Blocks and blocked by | `task_dependency` (unchanged) | the dependency actions, `link_tasks` |
| Relates to and duplicate of | `task_link` | `app/actions/task-link.ts`, `link_tasks` |
| Pull request, branch, commit and URL links | `task_external_link` | `app/actions/task-link.ts`, `add_external_link` |
| Status role | `list_status.role` | list status settings, `create_status`, `update_status` |
| Status template | nothing stored: it writes statuses at creation | create project and create list, `create_project`, `create_list` |

Every new set of values is a `text` column with a CHECK constraint, never a Postgres enum. The Drizzle migrator runs all pending migrations in one transaction, and Postgres refuses to use an enum value added in the same transaction. A text column plus CHECK can gain a value later in one migration.

## Card types

A task has one type: `task`, `feature`, `bug`, `chore`, `spike` or `epic`. The values are lowercase, the default is `task`, and the column is `NOT NULL`. Existing tasks became `task`, so old boards look the same. The constants and labels are in `lib/task-types.ts` (`TASK_TYPES`, `TASK_TYPE_LABELS`: Task, Feature, Bug, Chore, Spike, Epic).

- An `epic` can only be top-level. A subtask can't be an epic: "A subtask can't be an epic." This applies on create and on update, from the web and from MCP.
- An unknown value reads "Unknown task type."
- Type is a column, not a tag or a custom field. A custom field can be archived, renamed or deleted by an admin, so an agent could not rely on it. A tag is free text, so "exactly one type" could not be enforced.
- Epic membership is not part of 0.12.0. An epic is an ordinary top-level task, and subtasks under it are ordinary subtasks. Release 0.14.0 defines membership with a separate `epic_id` column. Subtasks that sit under an epic before then are not converted, so an epic modeled with subtasks looks empty after that release.
- `duplicateTask` and `duplicateList` copy the type.

Changing a type writes a `type_changed` activity row with `{ from, to }`.

## Status roles

A list status may carry a role that says what it means, whatever its name. The roles are `backlog`, `todo`, `on_hold`, `in_progress`, `in_review`, `waiting_on_owner`, `blocked`, `done` and `cancelled`. The constants are in `lib/status-templates.ts`.

A role fits one status type:

| Status type | Roles |
|---|---|
| OPEN | `backlog`, `todo`, `on_hold` |
| ACTIVE | `in_progress`, `in_review`, `waiting_on_owner`, `blocked` |
| CLOSED | `done`, `cancelled` |

The service checks this and so does the database (`list_status_role_check`, `list_status_role_type_check`). A role on the wrong type returns one of three fixed errors, chosen by the type the role needs:

- "The roles backlog, todo and on_hold need an OPEN status."
- "The roles in_progress, in_review, waiting_on_owner and blocked need an ACTIVE status."
- "The roles done and cancelled need a CLOSED status."

Several statuses in one list may share a role. Readers take the first one by board order (`orderIndex`, then id).

Changing a status's type clears a role that no longer fits, and the result says `roleCleared: true`. A role named in the same call is checked against the new type instead. Reordering statuses keeps roles. Copying statuses (`copyStatusesFrom`, `duplicateList`) copies roles.

Roles are set in the list's status settings (Full Access on the project), and over MCP with `create_status` and `update_status`.

In the status settings (List settings, Statuses), each status row shows "Role: `<label>`" only when the role label differs from the status name, so a status named Todo with the Todo role shows nothing extra. In the edit form, each status has a "Role" select. It offers "None" and the roles that fit the status's type. The dashboard category and the role each have a one-line help under their select, because they are separate settings: the category groups the status on dashboards, and the role tells agents and automations what the status means. Escape closes the inline edit. A help line under the header reads "Agents and automations use the role to find the right status, for example where new tasks land (Todo) and where finished work goes (Done)." Changing a status to a type its role doesn't fit shows "The role is cleared on save: it doesn't fit this type." and, after saving, the toast "Role cleared: it didn't fit the new type." The role labels are Backlog, Todo, On hold, In progress, In review, Waiting on owner, Blocked, Done and Cancelled.

### Where a new task lands, and where a finished one goes

| Question | Rule | Code |
|---|---|---|
| Which status does a task get when none is named? | The first status with role `todo` in board order, else the first OPEN status, else the first status. | `landingStatusId` (`lib/status-landing.ts`), `pickLandingStatus` (`lib/status-templates.ts`) |
| Which status does `complete_task` use? | The first status with role `done`, else the first CLOSED status. A Cancelled status that sits earlier on the board no longer wins. | `doneStatusId`, `pickDoneStatus` |

The landing rule applies to `create_task` and `create_subtask`, the web create paths, the fallback of `moveTask` and `bulkMoveTasks` when the target list has no status of the same name, and the default status of a CSV import. A list without roles behaves as before: the first OPEN status. With the Full workflow template, new tasks land in Todo, not Plans.

The two SQL helpers order by `id COLLATE "C"` as the last tie-break, so they agree with the JavaScript pickers.

The web UI uses the same rule through `lib/status-ui-picks.ts`, a client-safe wrapper over the pure pickers (`landingStatusOf`, `doneStatusOf`, `reopenStatusOf`):

- Every create dialog defaults to the landing status: the create-task dialog, the quick-add row and the group quick-add in the List view. The Sprint create dialog does too. It passes its list id, so it picks the Todo-role status of the list the task is created in and never borrows another list's.
- Reopening a finished card on the Board with the card's Complete/Reopen toggle goes to the landing status, so a reopened card lands in Todo, not Plans. If the list has no open status, it goes to the first ACTIVE status. Dragging a card is different: it goes to the column it is dropped on.
- Marking a card done with the same toggle goes to the done status (`doneStatusOf`): Done, never Cancelled, as long as a status has the `done` role. Without one, the first CLOSED status is used.
- "Mark all done" in the close-sprint dialog (`markAllSprintTasksDone`) uses the same done status of the list (`doneStatusId`), so a Cancelled status that sits before Done on the board is not picked.

### The `waiting_on_owner` role (0.13.0)

A status with this role means "the work is stopped until a person acts". The Full workflow template names it "Waiting on You", and an admin can give the role to any ACTIVE status. Release 0.13.0 reads it in three places:

| Where | What it does |
|---|---|
| `setTaskStatus` and the web `bulkUpdateStatus` | A move that really changes the status into one with this role sends the notification `waiting_on_you` to the task's human assignees. When the actor is an agent or a token, the actor's own user (the owner) gets it too. The same people don't also get "status changed". Setting the same status again, `moveTask` and `bulkMoveTasks` send nothing. |
| `lib/services/waiting-queue.ts` | The "waiting on you" queue (`list_my_tasks` with `waitingOnMe`, the My Tasks group, the sidebar count). |
| `list_my_tasks` with `statusRoles` | Lists the person's assigned tasks by role, `waiting_on_owner` among them, like `list_tasks` does for a list, project or workspace. |

The queue is derived, never stored. A task is in a person's queue when it is open (not in the Trash, not archived, in a list that is not archived), is in a status with this role, and either the person is a human assignee or an agent acting for the person made the latest move into that status. The move is the latest `status_changed` row whose `to` equals the task's current status, read from `activity_log`. The row counts when it was written by the person's user id with an agent id, or with `source: "mcp"` (a personal token without a session). The task's `since` time is that row's time, else the task's last update.

Three rules follow from reading `status_changed` rows:

- Every status write that should count must keep logging `status_changed` with `to`. `setTaskStatus` and `bulkUpdateStatus` do. A list move writes `task_moved` only, and a newer `task_moved` row ends the agent-moved entry, so the card leaves the owner's queue unless they are assigned. Adding `status_changed` rows to list moves was rejected because completion counts read those rows and a moved finished card would count as a new completion.
- A person's own manual move into the status doesn't put the task in their own queue. Someone who parks a card there usually means someone else, and assignees still see it.
- Cards created straight into a waiting status, duplicates, imports and a role given to a status later leave no move row and send no notice. They are in the queue only for their human assignees. An agent that wants the owner told moves the card with `set_task_status`.

The alternative was a stored column on `task` (for example `waiting_on_user_id`). Every path that changes a status would have to set and clear it, and a missed path leaves a stale entry. If the derived queue proves too weak, the column plus a backfill from the same activity rows is the way out.

### Templates

A new project or list can start from a template, or copy the statuses of another project. The seeds are in `lib/status-templates.ts` (`STATUS_TEMPLATES`).

`default` (label "Default (Todo, In Progress, Review, Done)"), the statuses every new list got before 0.12.0, now with roles:

| Order | Name | Type | Color | Dashboard category | Role |
|---|---|---|---|---|---|
| 1000 | Todo | OPEN | `#6B7280` | OPEN | `todo` |
| 2000 | In Progress | ACTIVE | `#3B82F6` | WORKING | `in_progress` |
| 3000 | Review | ACTIVE | `#F59E0B` | REVIEW | `in_review` |
| 4000 | Done | CLOSED | `#10B981` | COMPLETED | `done` |

`full_workflow` (label "Full workflow (Plans, Todo, On Hold, In Progress, In Review, Waiting on You, Blocked, Done, Cancelled)"):

| Order | Name | Type | Color | Dashboard category | Role |
|---|---|---|---|---|---|
| 1000 | Plans | OPEN | `#A78BFA` | OPEN | `backlog` |
| 2000 | Todo | OPEN | `#94A3B8` | OPEN | `todo` |
| 3000 | On Hold | OPEN | `#F97316` | OPEN | `on_hold` |
| 4000 | In Progress | ACTIVE | `#3B82F6` | WORKING | `in_progress` |
| 5000 | In Review | ACTIVE | `#EAB308` | REVIEW | `in_review` |
| 6000 | Waiting on You | ACTIVE | `#EC4899` | REVIEW | `waiting_on_owner` |
| 7000 | Blocked | ACTIVE | `#EF4444` | REVIEW | `blocked` |
| 8000 | Done | CLOSED | `#22C55E` | COMPLETED | `done` |
| 9000 | Cancelled | CLOSED | `#6B7280` | COMPLETED | `cancelled` |

- Over MCP, `create_project` and `create_list` take `statusTemplate`. `create_list` also takes `copyStatusesFrom` (a project id, same rules as `create_project`). Passing both fails with "Pass copyStatusesFrom or statusTemplate, not both." An unknown template id reads "Unknown status template."
- On the web, the Create project and Create list dialogs have a "Statuses" field with the two templates and one "Copy from `<project>`" entry per project you can open. The select shows a short label for each template (its name and how many statuses it has), because the chips below the select already list the statuses and show their colors. A copy shows "Copies the statuses and roles of `<list>` in `<project>`." instead. The field sends either `statusTemplate` or `copyStatusesFrom`, never both.
- Templates write their own `orderIndex` values (1000, 2000, and so on), the same scheme `reorder_statuses` writes.
- There is no way to apply a template to an existing list. Edit its statuses one by one. Changing statuses needs Full Access.
- The onboarding project's first list gets the `default` template's statuses: the same names, types, roles and colors, read from `DEFAULT_STATUSES` in `lib/status-templates.ts`, so the two can't drift apart. A new workspace's first list therefore uses the template colors.

## External refs

`task.external_ref` is the caller's own stable key for a task, such as `plan.md#T3`. It is meant for agents that create tasks from a plan and must be able to retry safely.

- The match is exact and case-sensitive. The value is trimmed, then must be 1 to 200 characters (counted as code points), with no character below U+0020 and no U+007F. Otherwise: "externalRef must be 1 to 200 characters, with no line breaks or control characters."
- It is unique per list among tasks that are not in the Trash (partial unique index `task_list_external_ref_unique`). Subtasks share the list's key space.
- A task needs a list to have a ref: "externalRef needs a task that is in a list."
- Archived tasks keep their ref. A task in the Trash gives it back.

### Creating with a ref

`create_task` and `create_subtask` (and the web create actions) look for a live task in the list with that ref.

- Found: the call returns that task with `created: false` (`archived: true` when it is archived). It writes nothing, sends no notification, assigns nothing to the agent, and does not use task capacity. It does not compare the title or any other field, so a retry with changed text returns the old task unchanged.
- A top-level create whose ref is held by a subtask, or a subtask create whose ref is held by a task under another parent, is refused: "Another task in this list already uses that external ref."
- Not found: the task is created with the ref.
- Two creates at the same moment make one task. `requireTaskCapacity` locks the workspace row, and the ref is looked up a second time inside the transaction after the gate. When that lookup finds a match, a thrown sentinel rolls the transaction back, so no task number is burned. A unique violation on the index from any other path gives the same result.

### Changing, moving, restoring and copying

| Action | What happens to the ref |
|---|---|
| `update_task` / `updateTask` | The ref can be set, changed or cleared (`null`). A ref another live task in the list holds is refused with the same "Another task in this list already uses that external ref." |
| `moveTask`, `bulkMoveTasks`, `bulkUpdateStatus` into another list | Refused when the target list holds the ref. `bulkMoveTasks` refuses the whole batch, also when two moved tasks share a ref. |
| Restore from the Trash | A clashing ref is cleared instead of refusing the restore. A restored task whose ref a live task now holds loses it. When two restored tasks share a ref, the smaller id keeps it. An `external_ref_cleared_on_restore` activity row records `{ ref }`. If a live task takes a ref during the restore, the restore retries once. If a second conflict happens on the retry, nothing is restored and the action returns "Some tasks changed while restoring. Try again."; trying again works. See `docs/trash.md`. |
| `duplicateTask`, `duplicateList` | The copies get no ref. |
| CSV export | An "External Ref" column. |
| CSV import | Ignores refs. |

Search: `search_tasks` matches the ref as a case-insensitive substring. `list_tasks` takes `externalRef` and matches it exactly.

Changing a ref writes an `external_ref_changed` activity row with `{ from, to }`.

## Links

### Card links

Two tasks can be linked in four ways. `link_tasks` and `unlink_tasks` take `type` (`blocks`, `blocked_by`, `relates_to`, `duplicate_of`). On the web, the dependency actions cover the first two and `app/actions/task-link.ts` (`addTaskLinkAction`, `removeTaskLinkAction`) covers the other two.

| Type | Stored as | Meaning |
|---|---|---|
| `blocks` | `task_dependency` row: task = the target, depends on = `taskId` | The target waits for `taskId`. |
| `blocked_by` | `task_dependency` row: task = `taskId`, depends on = the target | `taskId` waits for the target. |
| `relates_to` | `task_link`, kind `relates_to` | Symmetric. Stored once, smaller id first (`normalizeRelatedPair`, enforced by `task_link_relates_to_ordered`). |
| `duplicate_of` | `task_link`, kind `duplicate_of` | `task_id` is the duplicate, `target_task_id` the original. |

"Blocks" and "blocked by" stay in `task_dependency` with their cycle check, their badge on List and Board and their existing web actions. A separate table holds the other two kinds, so no reader of `task_dependency` can show a "related" task as a blocker.

Rules:

- A task can't link to itself: "A task can't be linked to itself."
- Both tasks must be in one workspace: "Tasks in different workspaces can't be linked." Links across projects are allowed.
- A task is a duplicate of at most one task (partial unique index `task_link_one_duplicate_of`): "This task is already marked as a duplicate of another task. Unlink it first." Linking again to the same target changes nothing.
- There are no chains. The original can't itself be a duplicate ("That task is itself a duplicate. Link to the original task instead."), and a task that has duplicates can't become one ("This task has duplicates of its own, so it can't be marked as a duplicate.").
- A task has at most 100 `relates_to` and `duplicate_of` links, counting both directions: "A task can have at most 100 links." Dependencies have no cap.
- A dependency that would close a cycle: "Adding this dependency would create a circular reference."
- Linking twice, or unlinking a link that isn't there, is not an error. The result says `changed: false`. The web `addDependency` action keeps its own "This dependency already exists" error.
- Adds to one task run one after the other, under a per-task advisory lock, so the caps hold under concurrency.
- Deleting a task (permanently) deletes its links. A task in the Trash drops out of the other end's links.
- A link whose other end is in the Trash counts as absent for the duplicate, chain and has-duplicates rules and for the 100-link cap. If a task's own `duplicate_of` link points at a trashed task, linking it to a new original replaces that link.

### External links

A task can carry links to pull requests, branches, commits and plain URLs (`task_external_link`).

- Only `http` and `https` URLs, at most 2000 characters, with no user name or password: "url must be an http or https URL of at most 2000 characters, with no user name or password."
- `kind` is `pull_request`, `branch`, `commit` or `url`. When it is not given, it is read from the URL. GitHub (`github.com`): `/<owner>/<repo>/pull/<n>`, `/commit/<sha>`, `/tree/<branch>`. GitLab (`gitlab.com`): `/-/merge_requests/<n>`, `/-/commit/<sha>`, `/-/tree/<branch>`. Anything else is `url`. A self-hosted GitLab reads as a plain URL.
- A branch is given as its web URL. A bare branch name is not accepted.
- `state` (`open`, `draft`, `merged`, `closed`) is only for pull requests: "state is only for pull_request links."
- `title` is optional, up to 200 characters.
- At most 50 per task: "A task can have at most 50 external links."
- A recognized URL is made canonical: no query, fragment or trailing slash, no `www.`, and no `/files`-style tab. So every form of one pull request is one link. Each recognized link also stores a provider key in `external_id` (`owner/repo#12`, `owner/repo@<sha>`, `owner/repo:branch`, `group/proj!7`), with the repository path and the sha in lower case. Two spellings of one object on one task are one link.
- Adding a URL the task already has returns that link with `created: false` and updates its title, state or kind when they changed.
- The label shown is computed from the URL when it is read, not stored: `owner/repo#12`, `owner/repo@abc1234`, `owner/repo:branch`, `group/proj!7`, or host and path.
- `remove_external_link` takes a `linkId` or a `url` (exactly one). Removing a link the task doesn't have is not an error: the result is `{ removed: false }`. The web action that edits a link's title or state reads "External link not found" for an id that doesn't exist.

Fixed messages for the MCP tools are listed in `docs/mcp.md` §14.5.

### Who can link, and who sees links

| Action | Needs |
|---|---|
| Link with `blocked_by`, `relates_to` or `duplicate_of` | Edit on `taskId`'s project, View on the target |
| Unlink with `blocked_by`, `relates_to` or `duplicate_of` | Edit on `taskId`'s project. View on the target is not needed. |
| Link or unlink with `blocks` | Edit on `taskId`'s project, and View and Edit on the target, because it changes the target's blockers |
| Add, update or remove an external link | Edit on the task's project |

A target the actor can't see reads "Target task not found". That check comes before the workspace check, so a task in a private project can't be probed. Unlinking a link whose other end the actor can no longer see still removes it, for `relates_to`, `duplicate_of` and `blocked_by`. The activity row then leaves out the target's title and number.

Readers show linked tasks only from projects the viewer can open. The rest are counted. MCP `get_task` counts every hidden link in `links.hiddenCount`, blockers included. The web Links section shows `hiddenLinkCount` as "+N in projects you can't open": hidden related and duplicate links only, because blockers show in the Dependencies section. The existing web `blockedBy` and `blocks` data and the List badge counts are unchanged. A link to a task in the Trash is left out and not counted. A task's own project always counts as open, even when it is archived. Card summaries (`loadLinkSummaries`) apply the same rule, and a duplicate whose original is hidden still shows "Duplicate", without a number.

## Where they show

On the web:

- Status roles in the list's status settings, and the Statuses field of the Create project and Create list dialogs (see above).
- Task detail, panel and full page: a Type select, where "Epic" is disabled for a subtask. On the full page it is a "Type" row after Priority in the properties card, followed by a "Ref" row in the same card. The task panel has no properties card: its Type select sits with the status and priority selects, and its ref stays under the title. People with Edit get the Type select. People without Edit see the type badge with its label instead of a disabled select. The ref shows its value in monospace with "Copy ref". Editors also get "Edit ref" and "Clear ref", and "Add ref" when the task has none. Enter saves. Escape cancels the edit wherever focus is inside the editor, including on the Save button. Saving an empty value works as Clear, and clearing a ref shows the undo toast, like removing a link. A ref that can't be saved shows its reason inline under the field, with the input in its error state: "Enter a ref of up to 200 characters, or use Clear." for an invalid ref, and "Another task in this list already uses this ref." when another task holds it. A person with View only sees "Copy ref" and no other control, and sees nothing when the task has no ref. The type badge and its label sit in the header of the task panel (inbox and deep link) and in the footer of the task page.
- Under the title, a task that is a duplicate shows a small "Duplicate of #N" line, which links to the original when the viewer can open it. When the viewer can't, it reads "Duplicate of a task in a project you can't open", with no link.
- List rows and Board cards: a type badge (none for `task`) and a ref chip (monospace, the first 16 characters and an ellipsis, the full value in a tooltip). Where a List row's name cell is narrower than 28rem, the chip is hidden on every row, because the detail view shows the ref. Where it is shown, it truncates with an ellipsis instead of being cut off, and the tooltip still shows the whole ref. The panel and the task page always show the full ref. The Epic badge uses the warning color. Every List row reserves the space of the type icon, so the titles of plain tasks line up with typed ones.
- List rows and Board cards also show link indicators after the dependency badge: a pull request count, a linked-task count and a "Duplicate" badge. The type badge and these indicators can be reached with the keyboard, and their tooltips open on focus. The pull request count reflects the best state among the task's pull requests, in the order Open, Draft, Merged, Closed, and its tooltip names the state ("1 pull request, open", or "2 pull requests, best is merged"). The linked-task count (tooltip "Linked to N tasks") counts related and duplicate links in both directions that the viewer can see. The "Duplicate" badge has the tooltip "Duplicate of #N", or "Duplicate of a task in a project you can't open" when the original is hidden. In a List row narrower than 28rem the badge becomes an icon. Nothing shows for a task with no links.
- List and Board filters: a "Type" facet and a "Links" facet, in the desktop filters, the combined popover and the mobile filters sheet, with chips, counted in the mobile filter total and saved in the view preferences. The "Links" options are "Has pull request", "Has linked tasks" and "Duplicate". A task matches when it meets any picked option, and a task with no link summary never matches. The search box also matches the ref. The List view can group by "Type", with one group per type in the order Task, Feature, Bug, Chore, Spike, Epic, and empty groups hidden. Dragging a card between type groups changes its type.
- The create-task dialog has a Type select (default Task).
- Task detail, panel and full page: a "Links" section under Dependencies (on the task page it is an accordion item with a count, open when the task has links). Its groups are "Related", "Duplicate of", "Duplicates" and "Pull requests and links", and a group shows only when it has rows. Each task row shows the number, the title (a link to the task), a status pill and the project name. Each external row shows a kind icon, the label or title as a link that opens in a new tab, and the pull request state.
  - With Edit, a pull request row has a state select (Open, Draft, Merged, Closed). Without Edit, the state is a read-only pill. With Edit, every row has a "Remove link" button that removes at once and shows the undo toast "Link removed". Each button and select carries its row in its accessible name, for example "Remove link to #4 Bulk edit" and "Pull request state for northwind/web#415", and on narrow screens the buttons and selects are at least 36px high. Removing a row under "Duplicates" removes the link from the duplicate's side, so it needs Edit on the duplicate's project, and the error toast shows when the viewer lacks it.
  - "Link a task" opens a popover with a kind select ("Relates to" or "Duplicate of") and a task search. The search is the dependency picker's: it looks in the projects the viewer can open, skips the Trash, and matches part of a title or a task number (`#42` or `42`), up to 10 results. "Duplicate of" is disabled when the task already has an original.
  - "Add URL" opens a popover with the URL, an optional title, and a kind select ("Detect", "Pull request", "Branch", "Commit", "Link"). "Detect" is the default and reads the kind from the address. A state select appears when the kind is, or is detected as, a pull request.
  - With nothing to list, an editor sees "No links yet." and the two buttons. A viewer without Edit sees no buttons, and no section at all when there is nothing to show.
  - Linked tasks the viewer can't open show as "+N in projects you can't open", counting the hidden related and duplicate links.
- Not covered in 0.12.0: type badges and link indicators in Sprint rows, My Tasks, Calendar, the search palette and the Agents page. Their data carries `type`, so each needs only a badge later.

The Links section does not list blockers: "Blocks" and "Blocked by" stay in the existing Dependencies section.

Over MCP, every task item carries `type`: `list_my_tasks`, `list_agent_tasks`, `search_tasks`, `list_tasks`, `get_task` and the create and update results. `get_task` adds `externalRef`, `links` and `externalLinks`, and each status carries its `role`. See `docs/mcp.md` §15.

## Activity and notifications

| Event | Meta | Logged on |
|---|---|---|
| `type_changed` | `{ from, to }` | the task |
| `external_ref_changed` | `{ from, to }` | the task |
| `external_ref_cleared_on_restore` | `{ ref }` | the restored task |
| `link_added`, `link_removed` | `{ kind, targetTaskId, target_title, target_number }` | `taskId` only |
| `external_link_added`, `external_link_updated`, `external_link_removed` | `{ kind, url, label }` | the task |
| `dependency_added`, `dependency_removed` | `{ dependsOnTaskId, depends_on_task_title }` | the dependent task |
| `status_changed` | `{ from, to, from_status_name, to_status_name }`. `to` is what the waiting queue reads (0.13.0). | the task. Written by `setTaskStatus`, `bulkUpdateStatus` and the sprint "mark all done", not by list moves |
| `description_updated` | none for a full edit. 0.13.0 partial edits add `{ edit: "append" }` or `{ edit: "section", heading, outcome }` | the task |

Link rows name the other task with `target_title` and `target_number`. Dependency rows name it with `depends_on_task_title` alone. Each writes its name keys only when the other task is in the same project as the task. Otherwise the keys are left out. Rows written before this rule (dependency rows from earlier releases) may still hold them, so the task feed, the project activity and the workspace overview drop the name keys when the viewer can't open the other task's project (`redactHiddenActivityTargets`, `lib/activity-redaction.ts`). A trashed target reads "another task" until it is restored, and the project activity search doesn't match `target_title`, `target_number` or `depends_on_task_title` on `link_*` and `dependency_*` rows. See `docs/bugs/2026-12-05-bug-activity-shows-hidden-task-titles.md`.

`marked_duplicate` follows the same rule: it writes the original's `target_title` and `target_number` only when the original is in the same project as the duplicate. `redactHiddenActivityTargets` strips both keys on read when the viewer can't open the original's project, and the project activity search doesn't match them.

Every write by a non-web actor wraps its meta in `withActorSource`, so an agent's id is stamped on the row. Links, refs, tags and types notify nobody. A notification trigger is an entry in `NOTIFICATION_TRIGGERS`, with no migration: 0.13.0 added `waiting_on_you` that way (in-app, push and email on, sound off). Partial description edits notify newly mentioned people with `mention_description`, as a full edit does.

## Description edits (0.13.0)

A description is a Tiptap document. The column holds an object (MCP writes one) or a JSON string (the web editor saves one), and every reader goes through `asDoc` (`lib/description-sections.ts`). A partial edit changes part of it without the caller sending the rest. The MCP tool is `edit_task_description`. Release 0.13.0 has no web control for it.

The merge rules are pure (`lib/description-sections.ts`). The service (`updateTaskDescription`, `lib/services/task-description-service.ts`) reads the row, merges and writes.

- **Whole-document append.** The blocks go after the last one. A document that is one empty paragraph is replaced instead.
- **Heading key.** Leading `#` characters and spaces are dropped, whitespace is collapsed, the text is trimmed and lowercased. A heading node's text joins its text nodes and the label of each mention. A heading with an empty key, or one over 200 characters, is refused: "The section heading must have 1 to 200 characters of text."
- **Section.** Only top-level blocks count. A section starts after the first heading, of any level, with the given key, and runs to just before the next top-level heading of the same or a higher level (a lower number). A deeper heading stays inside it. Headings inside lists or quotes never start a section.
- **Replace** (the default) swaps the section's blocks and keeps the heading. **Append** adds at the end of the section.
- **Missing section.** The service adds a level-2 heading, with the caller's spelling, and the blocks at the end of the document (replacing a lone empty paragraph). With no blocks to add, nothing is created.
- **Repeated heading.** A first content block that is a heading with the same key is dropped, so an agent that repeats the heading doesn't duplicate it.
- **Safety.** The row is read `FOR UPDATE` and written in one transaction (with `notDeleted()`), so partial edits run one after the other: two appends both keep their text, but if both replace the same section the later one wins. The previous description is saved as the task's snapshot. A merge that equals the stored document writes nothing. The merged document may serialize to at most 1,000,000 characters. A stored value that isn't a document reads "This description can't be edited in parts. Replace it with update_task." The lock covers partial edits only: a full `updateTask` takes no such lock, and a stale web editor can still overwrite a concurrent partial edit.
- **Attachments.** Inline images and files linked only from the removed blocks, and not from anywhere in the new document, are deleted after the commit, storage first. An append deletes nothing, and pending uploads elsewhere are never touched.

## Quiet create (0.13.0)

`createTask` and `createSubtask` take `notify` (default `true`). With `false` they send none of `task_created`, `task_assigned` and `mention_description`, and skip the project-member lookup. The activity row, the refresh, self-assignment and the assignees' rows are unchanged. Only MCP passes it, through `create_task` and `create_subtask`.

## Copying, import, export and the Trash

- `duplicateTask`: copies the type. The copy gets no ref, no `task_link` rows and no external links.
- `duplicateList`: copies the type and the status roles. It copies `task_link` rows whose two ends are both copied, under the same "copy dependencies" option as dependencies. External links and refs are not copied, because they point at the original's pull requests and keys.
- CSV export adds "Type" (after "Priority") and "External Ref" (after "Parent Task").
- CSV import reads an optional Type column (headers `type`, `task type`, `issue type`, `card type`, case-insensitive). A blank value means `task`. An unknown value is a row warning, and the row imports as `task`. `epic` on a row that has a parent is a row error. Imported tasks get no ref. See `docs/import-export.md`.
- Trash: restore clears a clashing ref and logs it. See `docs/trash.md`.

## Agents

Agents use all of this through MCP, within their grants. A named agent can attach existing tags but can't create tags: `set_task_tags` with `createMissing: true` and a name that doesn't exist yet returns "Agents can't create tags. Use list_tags to find existing ones." A session on a personal token acts as the person and may create tags. New link, external link and tag rows record the agent id (`created_by_agent_id` on the two link tables, `agentId` in activity meta). `list_tasks` can filter on agent assignees. `set_task_tags` with `createMissing: true` counts against the create limit (`mcp:create`) as well as the write limit. See `docs/agents.md`.

## Migration 0046

`0046_pm_card_model` adds, in this order:

1. `SET LOCAL lock_timeout = '5s'`.
2. `task.type` (`text`, default `task`, not null) and `task.external_ref` (`text`, null).
3. The partial unique index `task_list_external_ref_unique` on (`list_id`, `external_ref`) where the ref is not null and `deleted_at` is null. It is built before any CHECK that scans the table.
4. The CHECK `task_type_check` on `task`.
5. `list_status.role` with `list_status_role_check` and `list_status_role_type_check`.
6. The tables `task_link` and `task_external_link`, their foreign keys (all cascade on delete) and their indexes: `task_link_target_idx`, `task_link_one_duplicate_of`, `task_external_link_external_id_idx` on (`workspace_id`, `provider`, `external_id`) and `task_external_link_task_external_id_unique` on (`task_id`, `external_id`) where the key is not null. Constraint names: `task_link_unique`, `task_link_kind_check`, `task_link_not_self`, `task_link_relates_to_ordered`, `task_external_link_task_url_unique`, `task_external_link_kind_check`, `task_external_link_state_check`.
7. The role backfill, last.

The two author columns on the link tables (`created_by_agent_id`) have no foreign key, like the other author columns, so deleting an agent keeps its rows.

There are no workspace-wide indexes for `list_tasks`. It runs on `task_workspace_id_idx` (workspace scope) or `task_list_id_idx` (list scope) and sorts the rows it finds. Add an index later if a very large instance needs it.

### Backfill

Ten `UPDATE` statements set a role where a status has no role yet and its name and type match exactly (case-sensitive):

| Name | Type | Role |
|---|---|---|
| Plans | OPEN | `backlog` |
| Todo | OPEN | `todo` |
| On Hold | OPEN | `on_hold` |
| In Progress | ACTIVE | `in_progress` |
| In Review | ACTIVE | `in_review` |
| Review | ACTIVE | `in_review` |
| Waiting on You | ACTIVE | `waiting_on_owner` |
| Blocked | ACTIVE | `blocked` |
| Done | CLOSED | `done` |
| Cancelled | CLOSED | `cancelled` |

A renamed status, or one with a different type (for example "Todo" as ACTIVE), keeps a null role. An admin can set it in the status settings. Because the four old defaults match, existing boards that kept them now land new tasks in Todo and complete into Done with no admin step. While those four statuses keep their default order, the result matches the old "first OPEN, first CLOSED" rule.

### Upgrade notes

- A board with an OPEN status before "Todo" (for example Backlog, then Todo) now lands new tasks in Todo instead of the first OPEN status, because the backfill gives the status named "Todo" the `todo` role. To get the old landing back, clear the role of that status in the status settings.
- Production and other installs upgrading from 0.11.0 run 0046 automatically on start. The migration takes locks on `task` and `list_status` and holds them until the whole file finishes, because the migrator runs it in one transaction. Reads and writes on those tables wait meanwhile, which is short on most instances. It sets a 5-second lock timeout, so when the running app holds a conflicting lock, the migration fails and rolls back with nothing half applied. Stop the app before upgrading, or run the upgrade again at a quieter time.
- A local development database that applied an earlier draft of 0046 must be reset with `pnpm db:reset`. The migration was edited after that draft ran (it gained `task_external_link_task_external_id_unique`, and it no longer creates the two workspace-wide `task` indexes). The reset drops the `public` and `drizzle` schemas and migrates again, so it deletes local data. Installs that never ran a pre-release 0046 are not affected.

## Tests

| Area | Test files |
|---|---|
| Migration 0046 | `db/migrations/pm-card-model-migration.test.ts` |
| Types, refs, templates, link and URL helpers | `lib/task-types.test.ts`, `lib/external-ref.test.ts`, `lib/status-templates.test.ts`, `lib/task-links.test.ts` |
| Landing and done status (SQL and pickers) | `lib/status-landing.test.ts`, `lib/status-templates.test.ts` |
| Status roles and templates (services) | `lib/services/status-service.test.ts`, `lib/services/project-create-service.test.ts`, `app/actions/list-duplicate-limit.test.ts` |
| Status roles and templates (web) | `lib/status-choice.test.ts`, `lib/status-role-options.test.ts` |
| Landing, done and reopen picks in the UI | `lib/status-ui-picks.test.ts` |
| Type and Links filters and ref search in List and Board | `lib/filters/task-filter.test.ts` |
| Task create, update, ref rules, subtask status, `complete_task` | `lib/services/task-service-write.test.ts`, `lib/services/task-service.test.ts`, `lib/services/task-context.test.ts` |
| Ref rules on moves | `app/actions/task-move-ref.test.ts` |
| Trash restore | `lib/trash.test.ts`, `app/actions/trash.test.ts` |
| Tags | `lib/services/tag-service.test.ts`, `lib/tags.test.ts` |
| Links and external links | `lib/services/task-link-service.test.ts`, `app/actions/task-link-scope.test.ts`, `lib/task-dependency-cycle.test.ts`, `app/actions/task-dependency-scope.test.ts` |
| `list_tasks` | `lib/services/task-list-service.test.ts`, `lib/services/cursor.test.ts` |
| CSV export and import | `lib/import-export/export-tasks.test.ts`, `lib/import-export/validate-row.test.ts`, `lib/import-export/column-mapping.test.ts`, `lib/import-export/bulk-import-tasks.test.ts` |
| Activity text | `lib/activity-descriptions.test.ts` |
| MCP tools and the tool count | `lib/mcp/server.test.ts`, `app/api/mcp/route.test.ts` |
| Waiting queue, its notice and count | `lib/services/waiting-queue.test.ts`, `lib/services/task-service-write.test.ts`, `app/actions/task-bulk-waiting.test.ts`, `app/actions/my-tasks-waiting.test.ts`, `app/api/me/waiting-on-me/route.test.ts`, `lib/my-tasks-waiting.test.ts` |
| Description edits | `lib/description-sections.test.ts`, `lib/services/task-description-service.test.ts` |

## Not in 0.12.0

- Epic membership (`epic_id`), `mark_duplicate`, git auto-link and auto-status, per-type card templates and narrower token scopes. They are planned for 0.14.0. (The "waiting on owner" queue shipped in 0.13.0, above.)
- Applying a template to an existing list.
- Type badges, refs and link data in Sprint rows, My Tasks, Calendar and the search palette.
- Webhook upserts. The `external_id` column and its index are there for them.
