# Kanbanica 0.13.0 MCP tool signatures

Source: `git show v0.13.0:lib/mcp/server.ts` (43 `define(` calls).
Baseline: `git show v0.12.0:lib/mcp/server.ts` (40 `define(` calls). The `v0.12.0` tag resolves to 8f79ed2; its `lib/mcp/server.ts` is identical to release commit 1d45f99 ("Kanbanica 0.12.0").
Diff used: `git diff v0.12.0 v0.13.0 -- lib/mcp/server.ts`.
Enum values: `lib/status-templates.ts` (STATUS_ROLES, STATUS_TYPES, DASHBOARD_CATEGORIES, STATUS_TEMPLATE_IDS) and `lib/task-types.ts` (TASK_TYPES). Neither file changed between v0.12.0 and v0.13.0.
Edit outcome values: `lib/description-sections.ts` (SectionOutcome).

**Total: 43 tools** (43 `define(` calls at 0.13.0; 40 at 0.12.0).
New in 0.13.0: 3. Existing in 0.12.0: 40, of which 3 gained parameters, 2 changed description or output only, and 35 did not.

## Legend

- Access: `read` = readOnly tool. `write` = write tool, with flags: `idempotent`, `destructive` (destructiveHint true), `creates` (also counts against the stricter create limit), `creates if createMissing=true`, `sessionAdmin` (does not stamp the session as writing), `needsSession`, `agent refused` (agent tokens refused before any rate limit is counted). A write without `idempotent` carries no idempotentHint.
- Parameters: `(req)` = required, `?` = optional. `int 1-200 =50` = integer, min-max, default. `string 1-200` = length range. `array max N of ...` = item count limit. `enum a|b` = Zod enum. `[new]` = parameter added in 0.13.0.
- `cursor?` = string max 1000, the nextCursor of the previous page.
- Text after `—` paraphrases `.describe()` text, shortened. Fields without `.describe()` have no note.
- Runtime checks in handlers (exactly-one rules, "Nothing to update") are marked in the rows where they apply.

## New in 0.13.0 (3)

| name | access | parameters |
|---|---|---|
| whoami | read, needsSession | none. Refused with the session attach error when the connection's session could not be attached. Output: `{ user: { id, name, email }, agent: { id, name } \| null, session: { id, name, label, parentAgentId } \| null, scope, workspaceId }`. |
| update_comment | write, idempotent | `commentId: string (req)`; `text: string 1-50000, trimmed (req)` — Markdown as in add_comment; replaces the text; images already on the comment stay. Allowed only for your own comments (author.isMe true in get_task). Newly mentioned `<@userId>` people are notified. Output: `{ commentId, changed, url }`. |
| edit_task_description | write (no idempotent flag: a second append adds the text again) | `taskId: string (req)`; `append?: string 1-100000, trimmed` — Markdown added at the end; `section?: object` — `heading: string 1-200, trimmed (req)`; `content: string max 100000 (req)` — Markdown; empty with mode replace clears the section; `mode?: enum replace\|append =replace` — default replace. Exactly one of append or section (checked in the handler: "Pass exactly one of append or section."). Output: `{ changed, outcome, url }`; outcome is `created\|replaced\|appended\|unchanged` (unchanged when nothing was written). |

## Changed in 0.13.0 (5)

Parameters changed. Full parameter list; `[new]` marks parameters added in 0.13.0.

| name | access | parameters |
|---|---|---|
| list_my_tasks | read | `workspaceId?: string` — only this workspace; `includeCompleted?: boolean =false`; `statusRoles?: array min 1 max 9 of enum backlog\|todo\|on_hold\|in_progress\|in_review\|waiting_on_owner\|blocked\|done\|cancelled [new]` — only tasks whose status has one of these roles; replaces the open-tasks default; not with waitingOnMe; `waitingOnMe?: boolean [new]` — true: the waiting queue instead of the assigned list (includeCompleted ignored); not with statusRoles (checked in the handler: "Use waitingOnMe or statusRoles, not both."); `limit?: int 1-200 =50`; `cursor?` |
| create_task | write, creates | `listId: string (req)`; `title: string 1-500 (req)`; `description?: string max 100000` — Markdown; `type?: enum task\|feature\|bug\|chore\|spike\|epic` — default task; `priority?: enum NONE\|LOW\|MEDIUM\|HIGH\|URGENT`; `startDate?: day`; `dueDate?: day`; `statusId?: string` — a status of this list; `assigneeIds?: array max 20 of string` — userIds from list_members, notified unless notify is false; `externalRef?: string 1-200` — stable key, unique per list; `tags?: array max 20 of string 1-50` — names from list_tags, must exist; `assignSelf?: boolean =true` — assign to this agent session; `notify?: boolean =true [new]` — false creates quietly: no notification to project members, assignees or people mentioned in the description; activity and live board updates still happen. |
| create_subtask | write, creates | `parentTaskId: string (req)`; `title: string 1-500 (req)`; `description?: string max 100000` — Markdown; `statusId?: string` — a status of the parent's list; default the list's Todo-role status, else its first open status; `type?: enum task\|feature\|bug\|chore\|spike\|epic` — any type except epic (checked in the handler); default task; `priority?: enum NONE\|LOW\|MEDIUM\|HIGH\|URGENT`; `startDate?: day`; `dueDate?: day`; `assigneeIds?: array max 20 of string` — notified unless notify is false; `externalRef?: string 1-200` — a repeat under the same parent returns the existing subtask with created: false; `tags?: array max 20 of string 1-50` — names from list_tags, must exist; `assignSelf?: boolean =true`; `notify?: boolean =true [new]` — same meaning as on create_task. |

Description or output changed (no parameter change):

- get_task (read): description adds "Each comment author has isMe, isOwner and sameOwner (see whoami)." Output `comments[].author` and `comments[].replies[].author` gain `isMe`, `isOwner`, `sameOwner` (booleans, from the caller identity): isMe = written by this same identity; isOwner = written by a person, seen from an agent identity; sameOwner = another agent or session acting for the same person.
- update_task (write, idempotent): description adds "To add to the description or change one section without sending all of it, use edit_task_description." Parameters and output unchanged.

## Unchanged in 0.13.0 (35)

Same parameters as 0.12.0, and no description or output change in the `server.ts` diff: list_workspaces, list_agent_tasks, search_tasks, get_attachment, list_task_statuses, list_statuses, list_projects, list_lists, list_members, list_notifications, get_current_sprint, list_tasks, list_tags, set_task_status, complete_task, assign_task, assign_agent, start_work, stop_work, add_comment, upload_attachment, reorder_statuses, delete_status, set_task_tags, link_tasks, unlink_tasks, add_external_link, remove_external_link, mark_notifications_read, start_session, end_session, create_project, create_list, create_status, update_status.

## Notes

- list_my_tasks output changed: each item status gains `role` (`{ id, name, type, role }`). With `waitingOnMe: true`, each item also carries `waiting: { since, assignedToMe, movedBy }`, where movedBy is `{ type: human or agent, id, name }` or null. Items otherwise keep the 0.12.0 fields.
- create_task, create_subtask and update_task output is unchanged (cardView).
- Not a signature change: a new per-user create bucket, `CREATE_LIMIT_PER_HOUR = 300` (`mcp:create-hour:`), sits beside the 30-per-minute create bucket. It applies to every tool with `creates` (create_task, create_subtask, create_project, create_list, create_status, and set_task_tags with createMissing true). A refused call still counts in both buckets. Refusal text is unchanged: "Rate limit reached, try again in N seconds".
- Not a signature change: new fixed error texts for comment and description edits (COMMENT_NOT_FOUND_ERROR, COMMENT_TEXT_ERROR, DESCRIPTION_TOO_LONG_ERROR, DESCRIPTION_UNREADABLE_ERROR, SECTION_HEADING_ERROR), and a rewritten own-comments message for COMMENT_EDIT_OWN_ERROR. Exact texts are in the `SAFE_ERRORS` map of `lib/mcp/server.ts`.
- Enum values are unchanged in 0.13.0, so the 0.12.0 enum lists still apply.
