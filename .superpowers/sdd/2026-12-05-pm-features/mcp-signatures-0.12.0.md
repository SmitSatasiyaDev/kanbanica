# Kanbanica 0.12.0 MCP tool signatures

Source: `git show 1d45f99:lib/mcp/server.ts`. The repo has no `v0.12.0` tag, so commit 1d45f99 ("Kanbanica 0.12.0") is the release commit read here.
Baseline: `git show v0.11.0:lib/mcp/server.ts` (33 `define(` calls).
Enum values: `lib/task-types.ts`, `lib/status-templates.ts` and `lib/task-links.ts` at 1d45f99.

**Total: 40 tools** (40 `define(` calls at 0.12.0).
New in 0.12.0: 7. Existing in 0.11.0: 33, of which 7 gained parameters and 26 did not.

## Legend

- Access: `read` = readOnly tool. `write` = write tool, with flags: `idempotent`, `destructive` (destructiveHint true), `creates` (also counts against the stricter create limit), `creates if createMissing=true`, `sessionAdmin` (does not stamp the session as writing), `needsSession`, `agent refused` (agent tokens refused before any rate limit is counted).
- Parameters: `(req)` = required, `?` = optional. `int 1-200 =50` = integer, min-max, default. `string 1-200` = length range. `array max N of ...` = item count limit. `enum a|b` = Zod enum. `day` = string `YYYY-MM-DD`. `[new]` = parameter added in 0.12.0.
- `cursor?` = string max 1000, the nextCursor of the previous page. `position?` = int min 0, 0-based board order, past the end puts it last. `externalRef?` = string 1-200, your own stable key, unique per list; a repeat on create returns the existing card with `created: false`.
- Text after `—` paraphrases `.describe()` text, shortened. Fields without `.describe()` have no note.
- `MAX_BASE64_LENGTH` = 13981032 characters (ceil(10 MB / 3) x 4 + 16). `MAX_FILE_SIZE` = 10485760 bytes.

## New in 0.12.0 (7)

| name | access | parameters |
|---|---|---|
| list_tasks | read | `workspaceId?: string` — only this workspace; `projectId?: string`; `listId?: string` — give exactly one of workspaceId, projectId, listId (checked in the service); `statusIds?: array max 50 of string`; `statusTypes?: array max 3 of enum OPEN\|ACTIVE\|CLOSED` — default OPEN and ACTIVE, ignored with statusIds; `statusRoles?: array max 9 of enum backlog\|todo\|on_hold\|in_progress\|in_review\|waiting_on_owner\|blocked\|done\|cancelled`; `types?: array max 6 of enum task\|feature\|bug\|chore\|spike\|epic`; `parentTaskId?: string` — only its subtasks; `includeSubtasks?: boolean =false` — top-level only by default; `assigneeId?: string` — a userId or "me"; `unassigned?: boolean`; `agentAssigneeId?: string` — an agent id or "me" for this session; `tags?: array max 20 of string 1-50` — any of the names; `externalRef?: string 1-200` — exact match; `updatedSince?: ISO 8601 datetime with offset` — changed at or after this time; `includeArchived?: boolean =false`; `orderBy?: enum updated\|created\|position =updated`; `limit?: int 1-200 =50`; `cursor?` |
| list_tags | read | `workspaceId: string (req)`; `query?: string max 50` — names containing the text; `limit?: int 1-200 =100`; `cursor?` |
| set_task_tags | write, idempotent, creates if createMissing=true | `taskId: string (req)`; `add?: array max 20 of string 1-50`; `remove?: array max 20 of string 1-50`; `createMissing?: boolean =false` — creates unknown names workspace-wide; named agents cannot |
| link_tasks | write, idempotent | `taskId: string (req)`; `targetTaskId: string (req)`; `type: enum blocks\|blocked_by\|relates_to\|duplicate_of (req)` — taskId blocks, waits for, relates to or duplicates the target |
| unlink_tasks | write, idempotent | `taskId: string (req)`; `targetTaskId: string (req)`; `type: enum blocks\|blocked_by\|relates_to\|duplicate_of (req)` — removes a link made with link_tasks |
| add_external_link | write, idempotent | `taskId: string (req)`; `url: string 1-2000 (req)`; `kind?: enum pull_request\|branch\|commit\|url` — detected from GitHub and GitLab URLs when omitted; `title?: string max 200 (trimmed)`; `state?: enum open\|draft\|merged\|closed` — pull requests only |
| remove_external_link | write, idempotent | `taskId: string (req)`; `linkId?: string 1-200`; `url?: string 1-2000` — give exactly one of linkId or url (checked in the handler) |

## Changed in 0.12.0 (7)

Existing tools that gained parameters. Added parameters are marked `[new]`.

| name | access | parameters |
|---|---|---|
| create_task | write, creates | `listId: string (req)`; `title: string 1-500 (req)`; `description?: string max 100000` — Markdown; `type?: enum task\|feature\|bug\|chore\|spike\|epic =task [new]`; `priority?: enum NONE\|LOW\|MEDIUM\|HIGH\|URGENT`; `startDate?: day`; `dueDate?: day`; `statusId?: string` — a status of this list; `assigneeIds?: array max 20 of string` — userIds, notified; `externalRef?: string 1-200 [new]` — stable key, unique per list; `tags?: array max 20 of string 1-50 [new]` — names from list_tags, must exist; `assignSelf?: boolean =true` — assign to this agent session |
| create_subtask | write, creates | `parentTaskId: string (req)`; `title: string 1-500 (req)`; `description?: string max 100000` — Markdown; `statusId?: string [new]` — default: list Todo-role status, else first open status; `type?: enum task\|feature\|bug\|chore\|spike\|epic =task [new]` — describe says any type except epic; `priority?: enum NONE\|LOW\|MEDIUM\|HIGH\|URGENT`; `startDate?: day`; `dueDate?: day`; `assigneeIds?: array max 20 of string`; `externalRef?: string 1-200 [new]`; `tags?: array max 20 of string 1-50 [new]`; `assignSelf?: boolean =true` |
| update_task | write, idempotent | `taskId: string (req)`; `title?: string 1-500`; `description?: string max 100000` — replaces the whole description; empty string clears it; `type?: enum task\|feature\|bug\|chore\|spike\|epic [new]`; `priority?: enum NONE\|LOW\|MEDIUM\|HIGH\|URGENT`; `startDate?: day or null` — null clears; `dueDate?: day or null` — null clears; `externalRef?: string 1-200 or null [new]` — unique per list; null clears |
| create_project | write, creates, agent refused | `workspaceId: string (req)`; `name: string 1-100 (req)`; `color?: string matching #RRGGBB` — default #3B82F6; `isPrivate?: boolean =false` — only invited people see it; `copyStatusesFrom?: string` — a projectId in the same workspace; `statusTemplate?: enum default\|full_workflow [new]` — default: Todo, In Progress, Review, Done; full_workflow: nine statuses; not together with copyStatusesFrom |
| create_list | write, creates | `projectId: string (req)`; `name: string 1-100 (req)`; `statusTemplate?: enum default\|full_workflow [new]` — same rules as create_project; `copyStatusesFrom?: string [new]` — a projectId in the same workspace |
| create_status | write, creates | `listId: string (req)`; `name: string 1-100 (req)`; `color: string max 20 (req)` — description says hex like #3B82F6; `type: enum OPEN\|ACTIVE\|CLOSED (req)`; `dashboardCategory?: enum OPEN\|WORKING\|REVIEW\|COMPLETED`; `role?: enum backlog\|todo\|on_hold\|in_progress\|in_review\|waiting_on_owner\|blocked\|done\|cancelled [new]` — must fit the type; `position?: int min 0` — 0-based board order |
| update_status | write, idempotent | `statusId: string (req)`; `name?: string 1-100`; `color?: string max 20`; `type?: enum OPEN\|ACTIVE\|CLOSED`; `dashboardCategory?: enum OPEN\|WORKING\|REVIEW\|COMPLETED`; `role?: enum backlog\|todo\|on_hold\|in_progress\|in_review\|waiting_on_owner\|blocked\|done\|cancelled, or null [new]` — null clears it; `position?: int min 0` — 0-based board order |

## Unchanged in 0.12.0 (26)

Same parameters as 0.11.0. Description or output text may still have changed; see the notes below the table.

| name | access | parameters |
|---|---|---|
| list_workspaces | read | none |
| list_my_tasks | read | `workspaceId?: string` — only this workspace; `includeCompleted?: boolean =false`; `limit?: int 1-200 =50`; `cursor?` |
| list_agent_tasks | read, needsSession | `includeCompleted?: boolean =false`; `limit?: int 1-200 =50`; `cursor?` |
| search_tasks | read | `workspaceId: string (req)`; `query: string 2-200 (req)` — at least 2 characters; `projectId?: string` — only this project; `includeArchived?: boolean =false`; `limit?: int 1-100 =25`; `cursor?` |
| get_task | read | `taskId?: string`; `workspaceId?: string` — used together with number; `number?: int min 1` — the 123 in #123; `commentsCursor?: string max 1000` — commentsNextCursor of a previous result. Give taskId, or workspaceId and number (checked in the handler). |
| get_attachment | read | `attachmentId: string (req)` |
| list_task_statuses | read | `taskId: string (req)` |
| list_statuses | read | `listId: string (req)` |
| list_projects | read | `workspaceId?: string` — only this workspace; `includeArchived?: boolean =false`; `cursor?`; `limit?: int 1-200 =50` |
| list_lists | read | `projectId: string (req)`; `includeArchived?: boolean =false`; `cursor?`; `limit?: int 1-200 =50` |
| list_members | read | `workspaceId: string (req)`; `query?: string max 100` — part of a name or email; `cursor?`; `limit?: int 1-200 =50` |
| list_notifications | read, agent refused | `unreadOnly?: boolean =true`; `workspaceId?: string` — only this workspace; `cursor?`; `limit?: int 1-200 =50` |
| get_current_sprint | read | `projectId: string (req)`; `cursor?`; `limit?: int 1-200 =50` — tasks per page |
| set_task_status | write, idempotent | `taskId: string (req)`; `statusId: string (req)` — a status of the task list |
| complete_task | write, idempotent | `taskId: string (req)` |
| assign_task | write, idempotent | `taskId: string (req)`; `userId?: string` — defaults to the token user; `unassign?: boolean =false` — remove instead of add |
| assign_agent | write, idempotent | `taskId: string (req)`; `unassign?: boolean =false` — remove instead of add |
| start_work | write, idempotent | `taskId: string (req)`; `note?: string max 280` |
| stop_work | write, idempotent | `taskId: string (req)` |
| add_comment | write | `taskId: string (req)`; `text: string max 50000 (req)` — Markdown, may be empty only when images are given; `images?: array max 5 of object {dataBase64: string max 13981032 (req), raw base64 without data: prefix; alt?: string max 200}`; `parentCommentId?: string` — reply to this comment |
| upload_attachment | write | `taskId: string (req)`; `fileName: string 1-255 (req)` — cleaned to letters, digits, dots, dashes and underscores; `dataBase64: string max 13981032 (req)` — raw base64, no data: prefix |
| reorder_statuses | write, idempotent | `listId: string (req)`; `statusIds: array 1-200 of string (req)` — every status id of the list, exactly once, in the new order |
| delete_status | write, destructive | `statusId: string (req)` — refused while any task uses the status |
| mark_notifications_read | write, idempotent, agent refused | `ids?: array max 200 of string`; `all?: boolean` — mark every unread notification; `workspaceId?: string` — with all only |
| start_session | write, sessionAdmin | `name?: string max 60`; `label?: string max 200` |
| end_session | write, idempotent, sessionAdmin | none |

## Notes

- Description-only or output-only changes in 0.12.0 (no parameter change): search_tasks (output adds type, externalRef), get_task (description; output adds type, externalRef, status.role, links, externalLinks), list_my_tasks (output adds type), list_agent_tasks (output adds type), list_task_statuses (description; output adds role), list_statuses (description; output adds role), complete_task (description), reorder_statuses (output adds role).
- The Changed group also has output changes (for example create_task, create_subtask and update_task now return type, externalRef and archived; create_task and create_subtask also return created; update_status returns roleCleared). They are not listed in full here.
- Limits and enums are read from the Zod schemas. Runtime checks in handlers (exactly-one rules, "Nothing to update") are marked in the notes where they apply.

