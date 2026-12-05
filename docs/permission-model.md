# Permission Model

How Kanbanica decides who can see and change what. This page describes the code as it is today. The code is the source of truth: when this page and the code disagree, the code wins and this page needs a fix.

The product says "project"; the code says "space" (`space` table, `spaceId`). They are the same thing.

## 1. Two levels

Every check combines two things.

1. **Workspace role**, stored on `workspace_member.role`: `OWNER`, `ADMIN`, `MEMBER` or `GUEST`. Only rows with `status = 'ACTIVE'` count (`getWorkspaceMembership`, `lib/permissions.ts`). A pending invite (`INVITED`) grants nothing.
2. **Project permission**, stored on `space_member.permission`: `FULL_ACCESS`, `EDIT` or `VIEW`. The code uses the lowercase form `full_access` / `edit` / `view`, ordered `view < edit < full_access` (`hasPermissionLevel`).

Check the workspace role first, then the project permission for anything inside a project.

### Effective project permission

`getSpacePermission(userId, workspaceId, spaceId)` returns the user's effective level, or `null` for no access:

| Workspace role | Project is | Result |
|---|---|---|
| none (not an ACTIVE member) | any | `null` |
| any | not in `workspaceId` | `null` |
| `OWNER`, `ADMIN` | any | `full_access`, with or without a `space_member` row |
| `MEMBER` | any | the level in their `space_member` row, or `null` if they have none |
| `GUEST` | any | the level in their `space_member` row, or `null` if they have none |

Visibility is a separate question, answered by `canAccessSpace` / `getAccessibleSpaceIds`:

| Workspace role | Projects they can see |
|---|---|
| `OWNER`, `ADMIN` | every project in the workspace |
| `MEMBER` | every public project, plus private projects they have a `space_member` row in |
| `GUEST` | only projects they have a `space_member` row in |

Archived projects are listed separately (`getAccessibleSpaceIds(..., archivedOnly = true)`), and the same membership rules decide who may see them. But the access checks do not all treat them alike. `canAccessSpace` and `requireViewAccess` (`lib/permissions.ts`) only consider non-archived projects. File access (`lib/file-access.ts`) and pinned tasks (`server/pinned-task.ts`) check both the active and the archived list explicitly, so attachments and pins in an archived project stay reachable.

**A `MEMBER` with no `space_member` row in a public project can view it but not edit it.** `getSpacePermission` returns `null` for them, so `requireEditAccess` and `requireFullAccess` refuse. To let them edit, an Owner or Admin adds them to the project with `EDIT` or `FULL_ACCESS` (`addSpaceMember`). This is covered by a test in `lib/permissions.test.ts`.

The creator of a project gets a `FULL_ACCESS` row (`createSpace`). `addSpaceMember` and `changeSpaceMemberPermission` refuse to give `FULL_ACCESS` to a guest. That is the only check: `changeMemberRole` (`app/actions/workspace.ts`) does not touch `space_member` rows. A project creator who is later made a guest therefore keeps `FULL_ACCESS` in that project (`getSpacePermission` reads the row as it is).

### Helpers in `lib/permissions.ts`

| Helper | Use |
|---|---|
| `getWorkspaceMembership` | The caller's ACTIVE workspace row, or `null`. |
| `spaceInWorkspace` | True when the project exists and belongs to the given workspace. |
| `getSpacePermission` | Effective level, or `null` (see above). |
| `getAccessibleSpaceIds`, `canAccessSpace` | Visibility (view level). |
| `requireViewAccess` | `{ error: "Forbidden" }` unless `canAccessSpace`. Reads, comments, exports. |
| `requireEditAccess` | `{ error: "Forbidden" }` unless the level is `edit` or higher. |
| `requireFullAccess` | `{ error: "Forbidden" }` unless the level is `full_access`. |
| `requireSpacePermission` | Same checks for API routes: returns `{ error, status }` with 404 when the project is private or missing (existence stays hidden) and 403 otherwise. |
| `checkSpaceAccess` | Three-way result: `"ok"`, `"forbidden"` (the user can see the project but lacks the level) or `"not_found"` (invisible to them). |

## 2. What each role and permission can do

Workspace-level actions:

| Action | Owner | Admin | Member | Guest |
|---|---|---|---|---|
| See the workspace | yes | yes | yes | yes |
| Create, edit, archive, restore, delete projects (`app/actions/space.ts`) | yes | yes | no | no |
| Add, change and remove project members | yes | yes | no | no |
| Workspace settings: general, members, limits, theme | yes | yes | no | no |
| Invite, resend, cancel; manage the invite link | yes | yes | no | no |
| Change a member's role | yes | see note | no | no |
| Remove a member | yes | yes | no | no |
| Trash: view, restore, delete forever (`app/actions/trash.ts`) | yes | yes | no | no |
| Permanently delete a list (`deleteList`) | yes | yes | no | no |
| Workspace-wide custom fields | yes | yes | no | no |
| Workspace card templates (Settings → Card templates) | yes | yes | no | no |
| Connect GitHub repositories, rotate their secrets, set the card key prefix (Settings → Integrations, General) | yes | yes | no | no |
| Transfer ownership, delete the workspace | yes | no | no | no |
| Create and read tags (`createTag`, `getWorkspaceTags`) | yes | yes | yes | yes |
| Create a channel | yes | yes | yes | yes |
| Use an MCP API token | yes | yes | yes | no |
| Create and manage agents | yes | yes | no | no |
| See the Agents page | yes | yes | yes | no |

Notes:

- **Role changes** (`changeMemberRole`): nobody can change the Owner's role. An Admin can't change another Admin's role and can't grant `ADMIN`. Only the Owner can promote to `ADMIN` or change an Admin.
- **Removing a member** (`removeMember`): the Owner and yourself can't be removed. An Admin can remove another Admin.
- **Inviting** (`inviteMember`): an Admin may invite at any role, including `ADMIN`.
- **Tags** are workspace-wide. `createTag` and `deleteTag` check only that the caller is an ACTIVE workspace member. Putting a tag on a task needs Edit on the task's project.
- **Channels** have their own rules, see section 5.
- **The Security settings page** (transfer ownership, delete workspace) is Owner-only. The rest of Workspace Settings is Owner/Admin.

Project-level actions. "Edit" includes everything "View" allows, and "Full access" includes both:

| Level | Can do |
|---|---|
| **View** | See the project, its lists, tasks, sprints and activity. Export tasks to CSV. Comment, react and edit your own comments. Delete your own comments if you hold a `space_member` row: `deleteComment` uses `getSpacePermission`, so a Member with no row in a public project can comment but can't delete their own comment. Watch a task yourself. Pin a task for yourself. Upload attachments and inline comment images, unless you are a Guest. |
| **Edit** | Create, update, move, duplicate and archive tasks and subtasks. Change status. Assign people, and add other people as watchers. Remove an agent from a task. Add tags, checklists, dependencies and custom field values (over MCP too, with `set_custom_field`). Put a task in an epic, move it to another epic or take it out. Set a task's type and external ref. Mark a task as a duplicate (`mark_duplicate`) and archive or unarchive it (`archive_task`, `unarchive_task`). Link tasks (relates to, duplicate of, blocks, blocked by) and add external links (pull requests, branches, commits, URLs). Track time. Add a task to a sprint one at a time (`addTaskToSprint`; moving tasks in bulk with `bulkMoveTasksToSprint` needs Full access). Import tasks from CSV. Reorder tasks. Moving a task also needs Edit on the target project. |
| **Full access** | Delete tasks (they go to the Trash). Create, edit, archive and duplicate lists. Manage list statuses and set status roles. Create, start, close and delete sprints; remove tasks from a sprint; edit sprint settings and story points. Manage space-scoped custom fields. Manage the project's card templates (Project Settings → Card templates). Delete other people's comments. Edit other people's time entries. Open the project settings pages. |
| Owner/Admin only | Everything in the workspace table above. Owners and Admins hold `full_access` in every project without a `space_member` row. |

Other rules that matter:

- A task attachment can be deleted by its uploader or by an Owner/Admin (`app/api/attachments/[id]/route.ts`).
- Anyone who can view a task can read its comments. Commenting needs View, not Edit.
- **Editing a comment** (`editComment`, `lib/services/comment-service.ts`) needs View on the task's project and an author match, and the match differs by caller. On the web, the comment's author column (`comment.author_id`) must be yours, so a person edits the comments their own agents wrote as well, because an agent's comment keeps its owner in that column. Over MCP, `commentMarkers(...).isMe` must be true: the comment carries the caller's own agent id (a session or a named agent), or, for a personal token without a session, it was written by the person as a person. A session can't edit its owner's human comment or a sibling session's. The refusal text is "You can only edit your own comments" (over MCP: "You can only edit your own comments: those with author.isMe true in get_task."). A deleted or missing comment reads "Comment not found" for every caller, and a comment in a project the caller can't open reads "Unauthorized" on the web and "Comment not found" over MCP. Deleting other people's comments still needs Full access.
- **Editing a description in parts** (`edit_task_description`) needs Edit, like `update_task`. Only MCP has it.
- **Epics.** Putting a task in an epic, moving it or removing it needs Edit on the task's project and View on the epic's project (the web create and update actions, and `epicId` on `create_task` and `update_task` over MCP). A subtask can't be in an epic. The epic may be in another project. A viewer sees an epic only when they can open its project: an epic in a project they can't open, or in the Trash, reads as "no epic", and its title and number are dropped from the activity feeds and the activity search. A named agent without a grant on the epic's project gets "Epic not found". Details: `docs/task-model.md` § Epics.
- **Custom field values** are set with Edit on the task's project, on the web and over MCP (`set_custom_field`, `customFields` on create). Defining and archiving fields is unchanged: Full access for a project field, Owner or Admin for a workspace field.
- **Card templates.** Reading the templates that apply to a project needs View. Saving or deleting a project template needs Full access on the project, and a workspace template needs Owner or Admin. Only web actors can write: an MCP token or an agent gets "Forbidden", whatever its scope. A template applies to everyone who creates a card in that project, whatever their role or whether they are a person or an agent, and a refusal names only what the template requires.
- **GitHub repositories.** Connecting, removing, regenerating a secret, ending the old secret, the auto-status switch and the card key prefix need Owner or Admin, from the web only (`actorWorkspaceRole`; an agent or session never has a workspace role here). The platform switch is a platform admin's (Orbit → Settings → GitHub webhooks). The webhook route itself has no session: it is the one named exception to "API routes check session first" and proves the sender with an HMAC under the binding's own secret. What it writes is limited to the binding's workspace and shows as "GitHub" (`system:github`). See `docs/git-integration.md`.
- **Links.** Linking needs View on the target; `blocks` needs Edit on the target; links to projects you can't open are hidden. In detail: a link needs Edit on the task you link from, View on the other task, and both tasks in one workspace. Removing a `relates_to`, `duplicate_of` or `blocked_by` link needs only Edit on the task you remove it from. `blocks` (and removing it) also needs Edit on the target, because it changes the target's blockers. Adding, updating or removing an external link needs Edit on its task. A target the caller can't see reads "Target task not found", before the workspace check. Linked tasks in projects the viewer can't open are left out of `get_task` and the task detail. MCP `get_task` counts every hidden link in `links.hiddenCount`, blockers included. The web Links section shows `hiddenLinkCount` as "+N in projects you can't open": hidden related and duplicate links only, because blockers show in Dependencies. The activity rows of a link or dependency name the other task only when it is in the same project (link rows with `target_title` and `target_number`, dependency rows with `depends_on_task_title`), and the feeds drop those keys for a target the viewer can't open. Details: `docs/task-model.md`.
- Over MCP, Guests are excluded and read-scope tokens are refused on every mutation (see section 9).

## 3. The binding rule

Before the hardening release, many actions trusted the `workspaceId`, `spaceId` or `listId` that the browser sent. A user with rights in one workspace could name that workspace together with an id from another. The fix is one rule:

> **Derive a resource's location from its own database row. Ignore any workspace, space or list id the caller sends.**

How it is applied:

1. **Project membership is bound to the workspace.** `getSpacePermission` and `getAccessibleSpaceIds` both check that the project belongs to `workspaceId`. Membership in workspace A never gives access to a project in workspace B, even if the ids are mixed.
2. **Resolvers find where a resource lives** and do no permission check. They are in `lib/services/resource-context.ts`:

   | Resolver | Resolves |
   |---|---|
   | `resolveSpaceContext` | project |
   | `resolveListContext` | list |
   | `resolveStatusContext` | list status |
   | `resolveSprintContext` | sprint |
   | `resolveTagContext` | tag (workspace only) |
   | `resolveChannelContext` | channel (workspace only) |
   | `resolveChecklistContext`, `resolveChecklistItemContext` | checklist and item, through their task |
   | `resolveDependencyContext` | dependency, through its task |

   Task and comment resolvers live in `lib/services/task-context.ts` (`resolveTaskContext`, `resolveCommentContext`).
3. **Authorizers combine a resolver with `checkSpaceAccess`**: `authorizeSpace`, `authorizeList`, `authorizeStatus`, `authorizeSprint`, `authorizeTask`, `authorizeChecklist`, `authorizeChecklistItem`, `authorizeDependency`. Each takes `(userId, id, minLevel)` and returns `{ ctx }` or `{ denied: "not_found" | "forbidden" }`. Use `isDenied` and `deniedError` to turn a denial into an `{ error }` message.
4. **Resolvers return `null` for a workspace that is not `ACTIVE`** (for example one being deleted), so nothing inside it can be used.
5. **Batch endpoints filter ids** with `taskIdsInSpace(taskIds, spaceId)`, which keeps only non-trashed tasks that live in the given project. It uses `effectiveTaskSpaceId` (the list's project, falling back to `task.spaceId`) because subtasks and Sprint-view tasks can have a null `task.spaceId`. The reorder, bulk sprint-move and custom-field batch actions use it.

### `resolveTaskContext`

`resolveTaskContext(taskId, actor?)` (`lib/services/task-context.ts`) returns `{ taskId, workspaceId, spaceId, listId, statusId, title }`, or `null` when:

- the task is missing or in the Trash,
- it has no resolvable project (a subtask with no list and no space takes its parent's project),
- its workspace is not `ACTIVE`, or
- an `actor` is given and the actor's token is restricted to another workspace, or an MCP actor is not an ACTIVE member of the task's workspace or is only a Guest there.

Server actions call it first and then ignore the ids the client sent (their `_workspaceId` / `_spaceId` parameters are unused). Task, comment, attachment and time-entry logic goes in `lib/services/*` and is called with an `Actor` (`webActor(session)` or a token actor, `lib/services/actor.ts`) so the web and MCP paths share the same rules.

Through the services, a caller who can't see a task gets "Task not found", the same as for a task that doesn't exist, so ids can't be probed there. Not every action behaves that way: several return "Forbidden" for an existing task the caller can't access. For example, `archiveTask` goes through `requireEditAccess` (`app/actions/task.ts`), which answers "Forbidden", so those actions do reveal that the id exists.

### Page guards

A page can render without its layout running again, so each guarded page calls its own check (`lib/page-guards.ts`):

| Guard | Used by | Behaviour |
|---|---|---|
| `requireWorkspaceAdminPage(workspaceId)` | Workspace settings: general, members, limits | Not signed in: `/login`. Not Owner/Admin: redirect to `/<workspaceId>`. |
| `requireSpaceSettingsPage(workspaceId, spaceId)` | Project settings: general, members, sprints, custom fields | Not signed in: `/login`. No workspace membership, or a project not in this workspace: 404. Below Full access: redirect to `/<workspaceId>`. |
| `requireListSettingsPage(workspaceId, spaceId, listId)` | List settings: general, statuses | Not signed in: `/login`. Below Full access: redirect to the list. |

`app/page-auth-guards.test.ts` fails if one of these pages stops calling its guard. The workspace settings layout (Owner/Admin) and the Security page (Owner only) also check on their own.

### Page titles

`generateMetadata` runs outside the layouts' guards, so it must not read a project, list, sprint or task name itself. Use the helpers in `lib/page-metadata.ts`: `spacePageTitle`, `listPageTitle`, `sprintPageTitle`, `taskPageTitle` and `spaceSettingsTitle`. Each checks the session and access first and returns `null` otherwise, and the page then falls back to its generic title. `app/page-auth-guards.test.ts` also checks that those pages use the helpers and don't query the database in `generateMetadata`.

### Files

`GET /api/files/[...key]` serves a stored file only when `canReadStoredFile` (`lib/file-access.ts`) says so. It takes the workspace and project from the database row, never from the key. A denied file returns 404, the same as a missing one.

| Key prefix | Who can read |
|---|---|
| `avatars/` | Any signed-in user |
| `attachments/` | Anyone who can see the task's project, archived projects included. Files on a trashed task: Owner/Admin only. |
| `channels/` | ACTIVE workspace members; a Guest only for channels they belong to; an unsent upload only by its uploader |
| anything else | nobody |

## 4. Guests

A guest is a workspace member with limited reach.

- **Projects:** only those they have a `space_member` row in, normally at `VIEW` or `EDIT`. A guest can't be granted `FULL_ACCESS` afterwards, but a project creator who is made a guest keeps the `FULL_ACCESS` row they already had (see section 1). The workspace layout loads only the accessible projects.
- **Channels:** only channels they are a `channel_member` of. The workspace layout doesn't load channels for a guest, so channel names never reach their browser through the sidebar. `getChannels`, `getChannelDetails`, `getChannelMembers`, `getChannelMessages`, `sendChannelMessage` and `deleteChannelMessage` return "Channel not found" for any other channel.
- **Mentions:** a mention in a channel message notifies a guest only if the guest is a member of that channel (`sendChannelMessage`). Other mentioned members are notified as before.
- **Uploads:** guests can't upload task attachments or comment images (`checkUploadAccess` in `lib/services/attachment-service.ts`).
- **Adding people to a channel:** guests can't (`addChannelMember`).
- **MCP:** guests get no API token access (section 9).
- **Landing page:** a guest with no accessible active project sees a "no access" state, not the onboarding flow (`lib/workspace-landing.ts`).
- **Seats:** guests count against the guest limit, not the member limit (section 7).

## 5. Channels

Channels belong to a workspace (`channel`), and people belong to a channel through `channel_member` with role `ADMIN` or `MEMBER`. Every ACTIVE workspace member except a guest sees all channels of the workspace; a guest sees only the channels they belong to (section 4). The actions are in `app/actions/channel.ts`.

A **channel manager** is a workspace Owner or Admin, or a channel `ADMIN`.

| Action | Manager | Other workspace member | Guest |
|---|---|---|---|
| Create a channel (the creator becomes channel `ADMIN`) | yes | yes | yes |
| Delete a channel | yes | no | only if they are a channel `ADMIN` |
| Add a person as `MEMBER` | yes | yes | no |
| Add a person as `ADMIN`, or change an existing member's role | yes | no | no |
| Remove another person | yes | no | only if they are a channel `ADMIN` |
| Leave a channel (remove yourself) | yes | yes | yes |
| Send a message | yes | yes | only in their channels |
| Delete a message | any message, if workspace Owner/Admin; otherwise your own | your own | your own, in their channels |

Details:

- A person you add must be an ACTIVE member of the same workspace.
- A non-manager adding someone who is already in the channel changes nothing (`onConflictDoNothing`).
- A channel `ADMIN` who is not a workspace Owner/Admin can delete only their own messages, not others'.
- `sendChannelMessage` and `deleteChannelMessage` don't call `refreshWorkspace`; the membership actions do (see CLAUDE.md, Real-time Sync).

## 6. Membership changes

### Removing a member

`removeMember` (`app/actions/workspace.ts`) needs Owner/Admin and can't remove the Owner or yourself. In one transaction it deletes the `workspace_member` row, the person's `space_member` rows for the workspace's projects, and their `channel_member` rows for its channels. Without this, old project and channel access would come back if they rejoined.

Migration `0043` cleaned up rows left by earlier removals and copied them to `space_member_orphans_backup_0043` and `channel_member_orphans_backup_0043`. Those two tables are not in the Drizzle schema, keep user ids, and are not cleared by account deletion. Restore and drop instructions are in `DEPLOYMENT.md` § 8, "Upgrading to the hardening release".

### Transferring ownership

`transferOwnership` is Owner-only, needs the workspace name typed to confirm, and the target must be an ACTIVE member of this workspace. The target becomes `OWNER` and the old owner becomes `ADMIN`, in one transaction. If the target is a `GUEST`, the move takes a member seat, so the first statement of the transaction is `requireMemberCapacity(tx, workspaceId, "members", 1)` and a full workspace refuses. Other transfers stay in the member bucket and aren't gated.

An account can't be deleted while it is the only ACTIVE owner of a workspace; the user must transfer ownership first. See `docs/authentication.md`.

### Project members

`addSpaceMember`, `changeSpaceMemberPermission` and `removeSpaceMember` need Owner/Admin and check `spaceInWorkspace`. The target must be an ACTIVE workspace member, and a guest can't get `FULL_ACCESS`. Each one notifies the person affected.

For project-wide notifications (archive, restore) use `spaceRecipientUserIds` (`lib/space-recipients.ts`). Public projects have no `space_member` rows for ordinary members, so querying that table alone would notify nobody. It derives recipients from the same rules as `getAccessibleSpaceIds`, and returns nobody for a project outside `workspaceId`.

## 7. Seats and limits

All limits are per workspace, nullable, and `null` means unlimited. Each is enforced by one gate that locks the `workspace` row (`SELECT ... FOR UPDATE`), so concurrent requests can't both slip under a limit. A refused request writes nothing.

| Limit | Column | Valid values | Gate |
|---|---|---|---|
| Members (Owner + Admin + Member) | `workspace.maxMembers` | 1 to 100,000 | `requireMemberCapacity(tx, workspaceId, "members", n)` |
| Guests | `workspace.maxGuests` | 0 to 100,000 (0 = no guests) | `requireMemberCapacity(tx, workspaceId, "guests", n)` |
| Tasks | `workspace.maxTasks` | 1 to 10,000,000 | `requireTaskCapacity(tx, workspaceId, n)` |

Owner/Admin set them under Settings, Limits (`updateWorkspaceMemberLimits`, `updateWorkspaceTaskLimit`). Lowering a limit below current usage is allowed: nothing is removed, and new seats or tasks stay blocked until usage drops. Gates are in `lib/workspace-limits.ts`; the pure constants and messages are in `lib/member-limit.ts` and `lib/task-limit.ts`.

**Members and guests.** Usage is ACTIVE rows plus *unexpired* `INVITED` rows (`getWorkspaceMemberUsage`). A pending invite reserves a seat, so accepting an invite is deliberately not gated. Removing a member, or cancelling or declining an invite, frees the seat. Errors carry `code: "MEMBER_LIMIT_REACHED"` or `"GUEST_LIMIT_REACHED"`. Call the gate as the first statement of any transaction that adds or revives a seat. Today that is:

- `inviteMember`
- `joinViaLink`
- `resendInvite`, only when the invite had already expired
- `changeMemberRole`, only when moving between members and guests (the destination bucket is checked)
- `transferOwnership`, only when the target is a guest

The owner row created at onboarding is exempt.

**Invite link.** One shared link per workspace (`workspace.inviteLinkToken`). It grants `MEMBER` or `GUEST` only (`inviteLinkRole`, `setInviteLinkRole`). Expiry (`inviteLinkExpiresAt`), a maximum number of uses (`inviteLinkMaxUses`) and a use counter (`inviteLinkUses`) control it, and `getInviteLinkState` (`lib/invite-link.ts`) returns `disabled`, `active`, `expired` or `exhausted` (expired wins). The defaults (no expiry, no maximum) leave a link unlimited. Only `joinViaLink` consumes it, and in its transaction the order is fixed: `requireMemberCapacity`, then `consumeInviteLinkUse` (`lib/invite-link-server.ts`), then the member insert. Capacity runs first and writes nothing, so a full workspace never burns a use. An existing member who opens the link again succeeds without consuming a use. Regenerating or enabling the link resets the token, uses, expiry and maximum, and keeps the role. Disabling clears the token. How a person reaches the join step (sign-in, the `/join/[token]` confirmation) is in `docs/authentication.md`.

**Tasks.** Usage is every `task` row in the workspace: active, completed, archived, trashed and subtasks. A deleted task moves to the Trash and only frees capacity once it is permanently deleted. Every task-creating path calls `requireTaskCapacity` first; it also reserves the `taskSeq` numbers. A batch that doesn't fit is rejected whole, with `code: "TASK_LIMIT_REACHED"`. Details and the import flow: `docs/import-export.md` § Workspace task limit.

## 8. Pinned tasks, Trash and export

- **Pinned tasks.** Pinning needs View on the task's project (`app/api/tasks/[taskId]/pin/route.ts`), and a user can hold at most 50 pins per workspace. `getPinnedTasks` (`server/pinned-task.ts`) lists only pins in projects the user can currently open, archived projects included. Pins in projects they've lost access to are hidden, not deleted, and reappear if access returns.
- **Trash.** Deleting a task needs Full access on its project and moves it to the Trash. The Trash page and every action in `app/actions/trash.ts` are Owner/Admin only (`requireTrashAdmin`). Full detail: `docs/trash.md`.
- **Export.** Exporting a list, a selection or a project needs View (`requireViewAccess`). **Import** needs Edit.

## 9. MCP API tokens

Personal API tokens (`lib/api-token.ts`) act as their owner and never exceed the owner's access.

- A token can't reach a workspace where its owner is a `GUEST`. This is checked per workspace, so one person can be a guest in one workspace and have token access in another. It is enforced when the token is created (`tokenEligibleWorkspaces`) and again on every call (`resolveTaskContext`, `allowedWorkspaces`), so demoting a member to guest takes effect on existing tokens.
- A token restricted to one workspace never reaches another.
- A token has one of four scopes, a ladder: `read < comment < tasks < write` (see Token scopes below). A read-scope token is refused on every mutation.
- A banned owner's tokens stop working at once (`banned` and `banExpires` are read on every call).
- Project permission is checked the same way as for the web, through the same services.
- Project, list and status changes go through `lib/services/project-create-service.ts` and `lib/services/status-service.ts`, the same code as the web actions, so the levels and safeguards are identical.

### Token scopes (0.14.0)

A scope limits which tools a token may call. It never adds access: every call still needs the owner's own project permission, and an agent token is also capped by its grants. `lib/token-scopes.ts` holds the ladder, and `define()` in `lib/mcp/server.ts` checks it once, first, for every tool.

| Scope | Label | Tools it adds |
|---|---|---|
| `read` | Read only | The 18 read tools: lists, `search_tasks`, `get_task`, `get_attachment`, `list_tasks`, `list_tags`, `list_custom_fields`, `list_card_templates`, `list_notifications`, `get_current_sprint`, `whoami` and the rest |
| `comment` | Read and comment | `add_comment` (also with images), `update_comment`, `mark_notifications_read`, `start_session`, `end_session` |
| `tasks` | Read and edit tasks | Creating and changing tasks, status, assignees, tags, links, external links, custom fields, `edit_task_description`, `mark_duplicate`, archive and unarchive, `upload_attachment`, `start_work`, `stop_work`, `assign_agent` |
| `write` | Full access | `create_project`, `create_list`, and the status tools including `delete_status` |

- The full tool-by-tool map is in `docs/mcp.md` §17.2, and a test pins it.
- A token that is below the tool's scope is refused before the agent refusals, the session check and every rate limit. A `read` token gets "This token is read-only." and a `comment` or `tasks` token gets "This token's scope doesn't allow this tool."
- A stored scope that is not one of the four reads as `read`, so a bad value fails closed.
- Existing tokens and agents keep their meaning: `read` is Read only, and `write` is now Full access (every tool it could call before).
- A `comment` token can store images through `add_comment` (up to five per comment, 10 MB each), while `upload_attachment` needs `tasks`. It is the one way a `comment` token puts files on a task.
- Web sessions are not affected. Their actors are always `write`, and the web uses its own permission checks.
- A named agent's scope is set in Workspace Settings → Agents, with the same four choices, and is read from the agent row on every request. A session's scope is its token's (stored for display only).

Full detail: `docs/mcp.md` and `docs/mcp-user-guide.md`.

## 9a. Agents

An agent acts for one owner, who is a workspace Owner or Admin. Its level on a project is the smaller of two values: the owner's live level and the agent's grant on that project.

Grant levels match the project levels. A project without a grant is invisible to the agent. Its tools answer "not found", and the project doesn't appear in its lists. A grant on a project the owner can't see gives nothing.

The owner's level is checked on every call, with the MCP rules on top. The owner must hold an active, non-guest membership in an active workspace, and must not be banned.

Some changes cut access off:

- Removing the owner from the workspace revokes the agent's tokens for that workspace, in the same transaction as the removal. Rejoining doesn't restore them.
- Demoting the owner to guest makes the agent's tools answer "not found" until the owner is a member again.
- Banning the owner refuses the agent's token until the ban ends.
- Deleting the owner's account deletes every `api_token` row for the owner, agent tokens included.
- Deleting a project removes its grants.
- A revoked or expired token is refused, and so is the token of a deleted agent.
- Turning API access off refuses every token, agent tokens included.

Named agents can't create projects or read notifications. Named agents can't create tags: `set_task_tags` with `createMissing: true` returns "Agents can't create tags. Use list_tags to find existing ones." when a name in `add` doesn't exist yet. They may attach tags that exist. A session on a personal token acts as the person and may create tags. Agents aren't members, so nobody can mention them, and people can't assign them: agents assign themselves (below).

Services check access only through `lib/services/actor-access.ts`. A web actor gets the answer `lib/permissions` gives today. An agent gets the owner's answer, capped by its grant. See `docs/agents.md`.

### Sessions (0.11.0)

Every MCP connection runs as an agent session. A session's access is exactly its token's. `actor.session` is identity only: it decides whose name is stamped on a comment, change or notification, and never what a call can reach.

- A session on a personal token gets what that person gets, with the MCP rules on top. The refusals for projects and the inbox check `actor.agent`, so a session on a personal token isn't refused them.
- A session on a named agent's token gets the owner's level capped by that agent's grant, the same as the agent without a session. A project without a grant answers "not found".
- A session has no grants of its own. To limit what an agent can reach, give it a named agent's token.
- Agents assign themselves with `create_task`, `start_work` and `assign_agent`, and each needs Edit on the project, as `assign_task` does for people. `stop_work` needs only View. A token below the `tasks` scope is refused on all of them, so a `comment` token can name its session but can't start work.
- A person with Edit on the project can remove an agent from a task. People can't add one.
- A session or named agent can edit only its own comments (`isMe`), with View on the project. Its edit leaves no activity row; the comment's "edited" mark is the only trace. `whoami` and the `isMe`, `isOwner` and `sameOwner` markers on `get_task` authors change nothing about access: they only tell the agent which comments are its own.
- `list_my_tasks` with `waitingOnMe` and the waiting queue read only projects the caller can open, capped by the agent's grants. See `docs/agents.md`.
- The Agents page is open to active members who are not guests. It shows only tasks in projects the viewer can open, whichever agent worked on them, so an agent's reach never widens what the viewer sees. A task in a private project the viewer can't open is absent from every section.

## 10. Rules for new code

- Start from the resource's own row (`resolve*Context`, `authorize*`), not from ids the client sent.
- Use the lowest level that fits: View to read, Edit to change task content, Full access to change structure (lists, statuses, sprints, custom fields, deletes).
- Return "not found" when a resource is invisible to the caller, and "forbidden" only when the caller can see it but lacks the level.
- A new page under `settings/` calls its guard from `lib/page-guards.ts`. A new `generateMetadata` uses `lib/page-metadata.ts`.
- A new path that adds a seat or a task goes through `requireMemberCapacity` or `requireTaskCapacity`.
- Every API route checks the session first and returns 401 if it is missing. The one exception is the GitHub webhook route, which has no session and proves its sender by HMAC (`docs/git-integration.md`).
- A new MCP tool declares its `minScope` (`read`, `comment`, `tasks` or `write`) and is added to the scope map in `lib/mcp/server.test.ts`. A tool is read-only exactly when its scope is `read`.
- Service permission checks go through `lib/services/actor-access.ts` with the `Actor`, never `lib/permissions` with `actor.userId`. Checks on another user, such as an assignee or a mention, keep the user id.

## Where it is tested

| Area | Test files |
|---|---|
| Project permission helpers | `lib/permissions.test.ts` |
| Token scopes | `lib/token-scopes.test.ts`, `lib/api-token.test.ts`, `lib/mcp/server.test.ts`, `app/actions/api-token.test.ts`, `app/actions/agent.test.ts` |
| Epics, card templates, GitHub bindings | `lib/services/epic-service.test.ts`, `lib/services/card-template-service.test.ts`, `app/actions/card-template-scope.test.ts`, `lib/services/git-binding-service.test.ts`, `app/actions/git-integration-scope.test.ts` |
| Agent access cap | `lib/services/actor-access.test.ts`, `lib/agents.test.ts`, `lib/api-token.test.ts` |
| Agent sessions, assignment and the Agents page | `lib/agent-sessions.test.ts`, `lib/services/agent-assignment-service.test.ts`, `lib/services/agents-overview.test.ts`, `lib/page-guards.test.ts` |
| Resolvers and authorizers | `lib/services/resource-context.test.ts`, `lib/services/task-context.test.ts` |
| Links, external links and tags | `lib/services/task-link-service.test.ts`, `app/actions/task-link-scope.test.ts`, `lib/services/tag-service.test.ts` |
| Comment editing and markers | `lib/services/comment-service.test.ts`, `lib/author.test.ts`, `app/actions/comment-edit.test.ts` |
| Waiting queue and description edits | `lib/services/waiting-queue.test.ts`, `lib/services/task-description-service.test.ts` |
| Page guards and titles | `lib/page-guards.test.ts`, `lib/page-metadata.test.ts`, `app/page-auth-guards.test.ts` |
| Per-action binding | `app/actions/*-scope.test.ts` (space, list, sprint, task, checklist, custom field, channel, tag, dependency, bulk) |
| Channels | `app/actions/channel-access.test.ts` |
| Member removal, ownership transfer | `app/actions/workspace-remove-member.test.ts`, `app/actions/workspace-transfer-ownership.test.ts` |
| Seats, invite link | `app/actions/workspace-member-limits.test.ts`, `app/actions/workspace-invite-link.test.ts`, `lib/workspace-limits.test.ts`, `lib/invite-link-server.test.ts` |
| Files | `lib/file-access.test.ts` |
| Notification recipients | `lib/space-recipients.test.ts` |
