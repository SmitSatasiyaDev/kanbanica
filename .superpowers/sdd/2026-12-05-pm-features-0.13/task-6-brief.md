### Task 6: MCP tools

**Files:** Modify `lib/mcp/server.ts`, `lib/mcp/server.test.ts`.

**Interfaces:**
- Consumes:
  - Task 2: `notify`, `statusRoles`, `MyTask.status.role`.
  - Task 3: `listWaitingOnMe`.
  - Task 4: `updateTaskDescription`, the description errors.
  - Task 5: `commentMarkers`, `editComment`, the comment errors, `resolveCommentContext`.
  - `actorAgentId`.
- Limits: `export const CREATE_LIMIT_PER_HOUR = 300;` and `writeBlocked` adds `{ key: \`mcp:create-hour:${actor.userId}\`, limit: CREATE_LIMIT_PER_HOUR, windowMs: 3_600_000 }` when `creates`.
- `commentAuthor(c)` spreads `commentMarkers({ authorId: c.authorId, agentId: c.agentId }, { userId: actor.userId, agentId: actorAgentId(actor) ?? null })` into both the human and the agent shape. Replies use the same function.
- **Final tool signatures** (send this table as written):

| Tool | Annotations | Params | Result |
|---|---|---|---|
| `whoami` (new) | read | none | `{ user: { id, name, email }, agent: { id, name } \| null, session: { id, name, label, parentAgentId } \| null, scope: "read" \| "write", workspaceId: string \| null }` |
| `update_comment` (new) | write, idempotent | `{ commentId: z.string(), text: z.string().trim().min(1).max(50_000).describe("Markdown, as in add_comment. Images already on the comment stay.") }` | `{ commentId, changed, url }` |
| `edit_task_description` (new) | write, not idempotent | `{ taskId: z.string(), append: z.string().trim().min(1).max(100_000).optional().describe("Markdown added at the end."), section: z.object({ heading: z.string().trim().min(1).max(200), content: z.string().max(100_000).describe("Markdown. Empty with mode replace clears the section."), mode: z.enum(["replace", "append"]).optional().describe("Default replace.") }).optional() }` | `{ changed, outcome: "appended" \| "replaced" \| "created", url }` |
| `get_task` (changed) | read | unchanged | `comments[].author` and `replies[].author` gain `isMe`, `isOwner`, `sameOwner` (booleans) |
| `list_my_tasks` (changed) | read | adds `statusRoles: z.array(z.enum(STATUS_ROLES)).min(1).max(9).optional()`, `waitingOnMe: z.boolean().optional()` | items gain `status.role`; with `waitingOnMe`, each item gains `waiting: { since, assignedToMe, movedBy: { type: "human" \| "agent", id, name } \| null }` |
| `create_task` (changed) | write, creates | adds `notify: z.boolean().optional()` | unchanged |
| `create_subtask` (changed) | write, creates | adds `notify: z.boolean().optional()` | unchanged |
| `update_task` (changed) | unchanged | unchanged | unchanged (description text only) |

- Descriptions (exact):
  - `whoami`: "Who this connection acts as. user is the person the token belongs to or acts for (your owner when you are an agent); agent is the named agent of an agent token; session is this connection's agent session, the name your comments and changes show under. In get_task each comment author has isMe (written by this same identity), isOwner (written by user, the person) and sameOwner (another agent or session acting for the same person). scope is read or write; workspaceId is the token's workspace restriction, or null."
  - `update_comment`: "Edit a comment's text. Allowed only for your own comments: those with author.isMe true in get_task. text is Markdown as in add_comment and replaces the text; images already on the comment stay. People newly mentioned with <@userId> are notified. Safe to repeat."
  - `edit_task_description`: "Change part of a task's description without sending all of it. Give exactly one of append (Markdown added at the end) or section. section edits the blocks under the first heading whose text matches heading (any level, case-insensitive), up to the next heading of the same or a higher level: mode replace (default) swaps them and keeps the heading, mode append adds to their end. A missing section is added at the end under a new level-2 heading. Images and files linked only from a replaced part are deleted; appends delete nothing. Edits made at the same time never overwrite each other. <@userId> mentions a teammate (new mentions are notified), and ![alt](attachment:<id>) may link this task's inline images. Needs Edit permission. Not safe to repeat: a second append adds the text again."
  - `update_task`: append "To add to the description or change one section without sending all of it, use edit_task_description."
  - `get_task`: append "Each comment author has isMe, isOwner and sameOwner (see whoami)."
  - `list_my_tasks`: "List tasks assigned to the token's user, soonest due first. Open tasks only unless includeCompleted is true. statusRoles keeps tasks whose status has one of those roles (completed roles count when named). waitingOnMe: true lists the user's waiting queue instead: open tasks in a status with role waiting_on_owner that are assigned to the user or that an agent acting for the user moved there, oldest wait first, each with waiting.since and waiting.movedBy. Use it to answer 'what should I work on' or 'what is waiting on me'. Returns { items, nextCursor }: each task has its id, number (#123 style label in numberLabel), type, status with its role, priority, due date, project, list, workspace and url. Pass nextCursor back as cursor for the next page."
  - `notify` describe (both create tools): "Default true. false creates quietly: no notification to project members, assignees or people mentioned in the description. Activity and live board updates still happen." `create_task`'s sentence "Creating notifies project members, so only create what the user asked for." gains " Pass notify: false to create without notifying anyone."
- Tool-level checks:
  - `edit_task_description`: not exactly one of `append` / `section` → `errorResult("Pass exactly one of append or section.")`.
  - `list_my_tasks`: `waitingOnMe && statusRoles` → `errorResult("Use waitingOnMe or statusRoles, not both.")`.
  - `update_comment`: `resolveCommentContext(commentId, actor)` null → `errorResult("Comment not found")`. Convert with `convertText(text, "comment", { mentions: (ids) => resolveTaskMentionTargets(actor, ctx.taskId, ids) })`, then `editComment(actor, commentId, doc, { keepImages: true })`. A service `"Unauthorized"` → `"Comment not found"`.
  - `edit_task_description`: `resolveTaskContext` (`"Task not found"`). Convert in `"description"` mode with mentions (`resolveProjectUsers`) and attachments (`listDescriptionAttachments`), and pass `doc.content` as blocks.
- `SAFE_ERRORS` gains:
  - `DESCRIPTION_TOO_LONG_ERROR`, `DESCRIPTION_UNREADABLE_ERROR`, `SECTION_HEADING_ERROR`, `COMMENT_NOT_FOUND_ERROR` → themselves.
  - `COMMENT_EDIT_OWN_ERROR` → `"You can only edit your own comments: those with author.isMe true in get_task."`
- Tool count = base N + 3.

- [ ] **Step 1: Write the failing tests** (`server.test.ts`, services mocked):
  - `"tool count is N + 3"`
  - `"whoami returns user, agent, session, scope and workspaceId"`, run for a personal token without a session, a named agent and a session.
  - `"whoami works with a read-only token"`
  - `"update_comment and edit_task_description are refused for read-only tokens"`
  - `"edit_task_description is not marked idempotent"`
  - `"get_task comment authors and replies carry isMe, isOwner and sameOwner"`
  - `"update_comment converts the text, passes keepImages and returns changed"`
  - `"update_comment maps Unauthorized to Comment not found and the own-comments message"`
  - `"edit_task_description needs exactly one of append or section"`
  - `"edit_task_description passes converted blocks with mentions and attachments"`
  - `"list_my_tasks passes statusRoles and returns status.role"`
  - `"list_my_tasks waitingOnMe calls listWaitingOnMe and returns waiting"`
  - `"list_my_tasks refuses waitingOnMe with statusRoles"`
  - `"create_task and create_subtask pass notify"`
  - `"create tools consume the hourly bucket; other writes don't"`
  - `"every new service message is in SAFE_ERRORS"`
- [ ] **Step 2: Run to see them fail.** Run in Docker: `pnpm vitest run lib/mcp/server.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run.** Run in Docker: `pnpm vitest run lib/mcp && pnpm typecheck && pnpm test`. Expected: PASS.
- [ ] **Step 5: Manual check** (local instance, Claude Code with a personal token):
  - `whoami` shows the session.
  - Post a comment, then `get_task` shows `isMe: true`. `update_comment` it; editing a teammate's comment is refused.
  - `edit_task_description`: append twice, then `section` `"Plan"` replace, then a missing section is created.
  - `set_task_status` to Waiting on You: the owner gets the notification, and `list_my_tasks` `waitingOnMe` lists the task.
  - `create_task` with `notify: false`: nobody is notified.
- [ ] **Step 6: Commit** `feat(mcp): whoami, comment identity, description edits, waiting queue and quiet create`.

**Acceptance:** features 5, 6, 9 and 10 are usable over MCP with the table above, verbatim.

---

