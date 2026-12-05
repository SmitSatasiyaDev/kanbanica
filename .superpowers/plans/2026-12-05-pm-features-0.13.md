# Project-Management Features for Agents, 0.13.0 (features 5, 6, 9, 10) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use anthology-superpowers:subagent-driven-development (recommended) or anthology-superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give agents a clear identity on comments (`whoami`, `isMe` / `isOwner` / `sameOwner`, `update_comment`), a "Waiting on owner" queue with its own notification and web section, append and section edits of task descriptions, and quiet creation (`notify: false`). Ships as 0.13.0.

**Architecture:**
- Comment identity markers come from one pure function (`commentMarkers`, `lib/author.ts`). The MCP layer applies it to every comment. The same function decides who may edit a comment over MCP.
- The waiting queue is derived, not stored. A task is in a person's queue when it sits in a status with role `waiting_on_owner` and either the person is a human assignee, or an agent acting for the person made the latest move into that status (read from `activity_log`). One read model (`lib/services/waiting-queue.ts`) feeds `list_my_tasks`, the My Tasks page and the sidebar count.
- Partial description edits are a separate service and tool. `updateTaskDescription` merges Tiptap blocks into the stored document inside one transaction that holds a row lock. The merge rules live in a pure module (`lib/description-sections.ts`).
- All logic is in `lib/services/*` with an `Actor`. MCP tools and web actions only call services.

**Tech Stack:** Next.js 16 App Router, TypeScript, Drizzle ORM 0.45 + PostgreSQL, Vitest (node env), `@modelcontextprotocol/sdk` 1.x, zod 4, daisyUI tokens + `components/ui/` primitives, `@phosphor-icons/react`, SWR.

**Spec:**
- `.superpowers/plans/2026-12-05-pm-features.md`: its feature table, Design decisions, Global Constraints, "Outline: 0.13.0" (D1–D6) and "Preflight rulings". This plan's Rulings replace D1–D6 where they differ.
- `CLAUDE.md`, `docs/mcp.md`, `docs/agents.md`, `docs/permission-model.md`.

---

## Design decisions (Rulings)

Each ruling gives the decision, why, and *the cost if wrong*.

1. **No migration in 0.13.0. 0.14.0 keeps `0047_pm_integrations`.**
   - Options compared for the waiting queue, the only feature that could need one:
     - (a) A stored `task.waiting_on_user_id` column. Every path that changes a status would have to set and clear it: `setTaskStatus`, `bulkUpdateStatus`, `moveTask`, `bulkMoveTasks`, the sprint "mark all done", Trash restore and list duplication. Missing one leaves a stale queue entry.
     - (b) Derived from `activity_log`, which every status path already writes, plus `task_assignee`. The lookup is per waiting task and uses `activity_log_task_id_idx`. The candidate set is small: only tasks in a waiting-role status.
   - (b) wins. The notification trigger is a text value (no migration, per CLAUDE.md). The other features use existing columns.
   - *Cost if wrong:* a column plus a backfill from the same activity rows, as migration 0048.

2. **`whoami` (read, no params).** Returns:
   ```
   { user: { id, name, email },
     agent: { id, name } | null,
     session: { id, name, label, parentAgentId } | null,
     scope: "read" | "write",
     workspaceId: string | null }
   ```
   - `user` is the token's person: the owner, for an agent token.
   - `agent` is `actor.agent`. `session` is `actor.session`.
   - `workspaceId` is the token's workspace restriction.
   - Read-only tokens may call it. *Cost:* none.

3. **Comment markers.** `commentMarkers(comment: { authorId: string; agentId: string | null }, viewer: { userId: string; agentId: string | null })` returns `{ isMe, isOwner, sameOwner }`:
   - The viewer has an agent identity (`viewer.agentId` set):
     - `isMe` = `comment.agentId === viewer.agentId`.
     - `isOwner` = `comment.agentId === null && comment.authorId === viewer.userId`.
     - `sameOwner` = `comment.agentId !== null && comment.authorId === viewer.userId && !isMe`.
   - The viewer has no agent identity (web, or a personal token without a session):
     - `isMe` = `comment.agentId === null && comment.authorId === viewer.userId`.
     - `isOwner` = false.
     - `sameOwner` = `comment.agentId !== null && comment.authorId === viewer.userId`.
   - At most one is true.
   - A session that ran `start_session` after writing, or a new connection, is a new identity. Its earlier comments read `sameOwner`, and `author.via` / `author.session` still describe them.
   - Computed in the MCP layer for `get_task` comments and their replies. Nothing new is stored. *Cost:* none.

4. **`update_comment` and the `editComment` service.**
   - Comment edit logic moves into `comment-service.ts` as `editComment(actor, commentId, body, opts)`. The web `editComment` action becomes a wrapper.
   - Who may edit:
     - Web: unchanged. `comment.authorId === actor.userId`, so a person may edit comments their own agents wrote, as today.
     - MCP: only when `commentMarkers(...).isMe`.
     - Both: `"You can only edit your own comments"` (the existing web string).
   - A deleted comment, or a comment that doesn't exist, reads `"Comment not found"` for every actor. Today the web lets you edit a tombstone; that was a bug.
   - The new body notifies only newly added mentions (old body vs new body) with `mention_comment`, for both web and MCP. Today the web edit notifies nobody, so the outline's "as on the web" was wrong; this makes both paths match create.
   - Same body (JSON-equal) → `changed: false`, no write, no `editedAt` change.
   - `keepImages: true` (MCP): the old body's top-level `noteImage` and `noteFile` nodes are appended after the new content, so a text edit never deletes the screenshots `add_comment` attached.
   - No activity row: the web writes none today, and `editedAt` shows "edited".
   - *Cost:* none.

5. **The waiting queue.** Person P's queue holds tasks that meet all of these:
   - Not trashed (`notDeleted()`), not archived, and the list is not archived.
   - The project is accessible to the actor (`actorAccessibleSpaceIds`, which caps named agents by their grants).
   - The status has `role = 'waiting_on_owner'`.
   - **and** either:
     - P is a human assignee (`task_assignee`), **or**
     - the latest `status_changed` row of the task whose `meta->>'to'` equals the current `status_id` has `user_id = P` **and** came from an agent: `agent_id` is set, or `meta->>'source' = 'mcp'`. A personal token without a session counts as P's agent.
   - A person's own manual move with no agent does not put the task in their own queue. This changes the outline's D3: a person who parks their own card in "Waiting on You" usually means someone else, and assignees still see it.
   - `waiting.since` = the time of that latest move, else `task.updatedAt` (for example after `moveTask`, which writes no `to`).
   - Order: oldest wait first, then id.
   - Scope: every allowed workspace, like My Tasks (`allowedWorkspaces`). `workspaceId` narrows it.
   - *Cost if wrong:* Ruling 1's column.

6. **Trigger `waiting_on_you`.**
   - Defaults: in-app, push and email on; sound off. It goes in `NOTIFICATION_TRIGGERS` (`WAITING_ON_YOU`) and `EMAIL_DEFAULT_ENABLED_TRIGGERS`, not in `OPT_IN_TRIGGERS` or `SOUND_DEFAULT_ENABLED_TRIGGERS`.
   - Settings label `"Waiting on you"`. Inbox filter `{ value: "waiting", label: "Waiting on you", triggers: ["waiting_on_you"] }`.
   - Fired when a status really changes into a waiting-role status:
     - `setTaskStatus` (MCP `set_task_status` and the web `updateTaskStatus`). Recipients: the human assignees, plus `actor.userId` when `actor.source !== "web"`.
     - Web `bulkUpdateStatus`. Recipients: each changed task's human assignees, grouped per recipient with `createBulkNotifications`.
   - Not fired by `moveTask`, `bulkMoveTasks` or sprint actions: a move between lists is not a request.
   - **Self-filter exception:** `CreateNotificationParams.includeActorUser?: boolean`. When true, `actorId` is not dropped from the recipients. Only `setTaskStatus` passes it, as `actor.source !== "web"`. Mute and preference checks still apply.
   - People who get `waiting_on_you` for a move are left out of that move's `task_status_changed` fan-out, so nobody gets two notifications.
   - Title: `` `${name} is waiting on you: "${taskTitle}"` ``, where `name` is:
     - `actorDisplayName(actor)` for web actors and for actors with an agent identity;
     - `` `${actor.name ?? actor.email} (agent)` `` for MCP actors without one.
   - Bulk title for one task is the same. For several: `` `${actorName} is waiting on you for ${n} tasks` ``, with the body being the first 5 titles joined by `", "` plus `"…"` past 5.
   - *Cost:* none.

7. **`list_my_tasks` gains `statusRoles` and `waitingOnMe`.**
   - `statusRoles` filters assigned tasks by `list_status.role`. When given, the default "not CLOSED" filter is dropped and the roles decide (as F6 does for `list_tasks`).
   - `waitingOnMe: true` returns the Ruling 5 queue instead. `includeCompleted` is ignored. Its cursor kind is `waiting`.
   - Both together → `"Use waitingOnMe or statusRoles, not both."`.
   - Items gain `status.role`. Waiting items also gain `waiting: { since, assignedToMe, movedBy: { type: "human" | "agent", id, name } | null }`.
   - "Me" is `actor.userId`, so an agent sees what waits on its owner. *Cost:* none.

8. **Web surfaces for the queue.**
   - My Tasks shows a `"Waiting on you"` group first; those tasks are left out of the groups below.
   - The sidebar "My Tasks" item shows the queue count as its badge, read from `GET /api/me/waiting-on-me` → `{ count }`. It refreshes every 30 s and on realtime `data_changed`.
   - Not on the Workspace Overview. *Cost:* none.

9. **Partial description edits are a new tool `edit_task_description`, not new `update_task` params.**
   - Options:
     - (a) `update_task` + `descriptionAppend` / `descriptionSection` (the outline). `update_task` carries `idempotentHint: true`, and an append is not idempotent, so the hint would become false for every call. Combining a locked partial edit with an unlocked field update in one call allows half-done results.
     - (b) A separate tool that is not idempotent and does one thing, with `update_task` pointing to it.
   - (b) wins; this replaces the outline's D4 tool placement.
   - Section rules (pure, `lib/description-sections.ts`):
     - **Heading key:** strip leading `#` characters and spaces, collapse whitespace, trim, lowercase. A heading node's text joins its `text` nodes and `@label` for mentions.
     - **Section:** only top-level blocks count. It starts after the first `heading` node (any level) whose key equals the given key and runs to just before the next top-level heading with `level <= ` its own. Headings inside lists or quotes never start a section.
     - **`replace` (default):** swaps the section body and keeps the heading.
     - **`append`:** inserts at the end of the section body.
     - **Missing section:** adds `{ type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: <normalized heading, original case> }] }` plus the blocks at the end of the document (outcome `created`).
     - When the first content block is a heading with the same key, it is dropped, so an agent that repeats the heading doesn't duplicate it.
     - **Whole-document append:** adds the blocks at the end. A document that is only one empty paragraph is replaced instead of appended to.
   - *Cost if wrong:* moving the params onto `update_task` later is additive.

10. **Description edit safety.**
    - `updateTaskDescription` runs everything in one `db.transaction`:
      1. Select `description` and `title` with `.for("update")`.
      2. Merge.
      3. Upsert the snapshot (as `updateTask` does).
      4. Update the description.
    - Two concurrent appends serialize, and neither is lost.
    - Inline attachments to delete = inline ids in the **removed** blocks minus inline ids anywhere in the new document. Only rows with `isInline` and no `commentId` on this task count. They are deleted after the commit, storage first. Appends delete nothing, and pending uploads elsewhere are never touched.
    - Size cap: the merged document must serialize (JSON) to at most `1_000_000` characters, else `DESCRIPTION_TOO_LONG_ERROR`. This is checked before any write.
    - A stored description `toTiptapDoc` can't parse into `{ type: "doc", content: [] }` shape → `DESCRIPTION_UNREADABLE_ERROR`. `null` / empty → `{ type: "doc", content: [] }`.
    - A heading whose key is empty after normalization → `SECTION_HEADING_ERROR`.
    - Activity: `description_updated` with `withActorSource(actor, { edit: "append" } | { edit: "section", heading, outcome })`. Texts:
      - `"added to the description"`
      - `` `updated the "${heading}" section of the description` `` (replaced or appended)
      - `` `added a "${heading}" section to the description` `` (created)
    - Newly added mentions → `mention_description`, as in `updateTask`. `refreshWorkspace` after the write. *Cost:* none.

11. **`notify: false` on create silences every notification the create would send:** `task_created`, `task_assigned` and `mention_description`, on `createTask` and `createSubtask`.
    - Options:
      - (a) The outline: skip only `task_created`. That trigger is already opt-in (off by default), and `createSubtask` never sends it, so the flag would change almost nothing.
      - (b) Silence all of them.
    - (b) wins: the caller asked for quiet bulk creation. Assignees still see the task in My Tasks.
    - The activity row, refresh and self-assignment are unchanged. With `false`, the `spaceRecipientUserIds` lookup is skipped. The web never passes it, so its select order is unchanged.
    - *Cost if wrong:* re-enabling assignee notices is one condition.

12. **Hourly create cap.** Every `creates: true` MCP tool also consumes `mcp:create-hour:${actor.userId}`: `CREATE_LIMIT_PER_HOUR = 300`, window `3_600_000` ms. It sits next to the 30-per-minute bucket, fails closed the same way, and uses the same `rateLimited(retryAfter)` message. *Cost:* none.

13. **Base and tool count.**
    - Branch `feat/pm-agent-workflow` from the `feat/pm-card-model` tip; rebase onto `main` after `v0.12.0`.
    - Tasks 1–5 and 7 start now: they don't touch 0.12.0's unfinished MCP and UI files.
    - Task 6 starts after 0.12.0's Task 6 is merged.
    - Tool count = the base's `"tool count is N"` (40 expected) + 3.

## Global Constraints

- Follow `CLAUDE.md` and the 0.12.0 plan's Global Constraints.
- Services take an `Actor`. Access goes only through `lib/services/actor-access.ts` / `authorizeWithGate`. Location always comes from the resource's own row (`resolveTaskContext`, `resolveCommentContext`).
- Every `task` read ANDs `notDeleted()`.
- Every mutation calls `refreshWorkspace` (via `revalidateTask` / `taskRevalidatePaths`).
- Every non-web `writeActivityLog` wraps meta in `withActorSource`.
- `createNotifications` / `createBulkNotifications` are the only notification paths.
- **Web select order is unchanged** (`test/authz-mock.ts` queue). New fields go into existing selects. A new select comes after every existing select and runs only when its new input is present (waiting role, `notify: false`, `keepImages`).
- MCP error text reaching the model comes only from `SAFE_ERRORS` or fixed strings in `lib/mcp/server.ts`. Read-scope tokens are refused on every write tool (`define` already does this; tests pin it).
- Pure, client-safe modules (no `db` import): `lib/description-sections.ts`, `lib/author.ts`, `lib/my-tasks-waiting.ts`.
- Exact copy (errors):
  - `"Use waitingOnMe or statusRoles, not both."`
  - `"Pass exactly one of append or section."`
  - `DESCRIPTION_TOO_LONG_ERROR = "The description would be over 1,000,000 characters. Shorten it, or replace it with update_task."`
  - `DESCRIPTION_UNREADABLE_ERROR = "This description can't be edited in parts. Replace it with update_task."`
  - `SECTION_HEADING_ERROR = "The section heading must have 1 to 200 characters of text."`
  - `COMMENT_NOT_FOUND_ERROR = "Comment not found"`
  - `COMMENT_EDIT_OWN_ERROR = "You can only edit your own comments"`
  - MCP text for it: `"You can only edit your own comments: those with author.isMe true in get_task."`
- Exact copy (UI and notifications): `"Waiting on you"`; row sub-lines `"Moved here by {name} · {relative}"` and `"Waiting since {relative}"`; sidebar badge `aria-label` / `title` `"{n} waiting on you"`; the titles in Ruling 6.
- UI: only `components/ui/` primitives, daisyUI tokens, `rounded-xl` surfaces, `rounded-md` controls. Group icon `HourglassMediumIcon` in `text-warning`. `pnpm lint:tokens` passes. US English.
- Docker, from the worktree root: `docker run --rm -v "$PWD":/w -v kanbanica_node_modules:/w/node_modules -w /w node:26-bookworm-slim bash -c 'npm i -g pnpm@12.15.0 >/dev/null 2>&1 && pnpm install --frozen-lockfile >/dev/null && <CMD>'`. "Run in Docker: `<CMD>`" means that. Build env vars as in the 0.12.0 plan.
- `pnpm exec biome check <touched files>` reports no new findings. Commits end with the session's attribution line. The PR targets `main`.

## Review Focus

1. **Two agents append to one description at the same moment** (parallel subagents). Expected: both texts are present. Test: Task 4, `task-description-service.test.ts` `"reads the task row FOR UPDATE inside one transaction and writes there"`.
2. **A section replace drops an image that the rest of the document still links, or the heading appears twice, or a deeper heading sits inside the section.** Expected: the image is kept, the first match wins, and the deeper heading stays in the section. Tests: Task 4 `"an image linked elsewhere in the doc is kept"`; `description-sections.test.ts` `"a deeper heading stays inside the section"` and `"finds the first heading by text, any level, case-insensitive, ignoring leading #"`.
3. **The owner moves a task out of "Waiting on You" and back by hand after an agent put it there.** Expected: the latest move decides; the owner's own manual move doesn't keep it in their queue unless they are assigned. Test: Task 3 `"the latest move into the current status decides the mover"`.
4. **A session calls `update_comment` on its owner's human comment, or on a sibling session's comment.** Expected: refused with the own-comments message; the web owner can still edit their agent's comment. Test: Task 5 `"MCP session can't edit the owner's comment or a sibling session's"` and `"web person can still edit comments their agent wrote"`.
5. **An assignee who also watches the task gets both "status changed" and "waiting on you".** Expected: only `waiting_on_you`. Tests: Task 2 `"waiting recipients don't also get task_status_changed"` and `task-bulk-waiting.test.ts` `"leaves them out of the status-changed notification"`.

---

## Order and parallelism

| Task | Title | Depends on | Runs in parallel with | UI |
|---|---|---|---|---|
| 1 | Notification plumbing (`waiting_on_you`, `includeActorUser`, label, inbox filter) | base | 3, 4, 5, 7 | |
| 2 | Task service writes (waiting trigger, `notify`, `statusRoles`) | 1 | 3, 4, 5, 7 | |
| 3 | Waiting queue read model, web action, count route | base | 1, 2, 4, 5 | |
| 4 | Description sections and `updateTaskDescription` | base | 1, 2, 3, 5, 7 | |
| 5 | Comment markers and the `editComment` service | base | 1, 2, 3, 4, 7 | |
| 6 | MCP tools | 2, 3, 4, 5 + 0.12.0 Task 6 | 7 | |
| 7 | My Tasks "Waiting on you" section and sidebar count | 3 | 2, 4, 5, 6 | UI |
| 8 | Docs and CLAUDE.md block | 6, 7 | none | |
| 9 | Release 0.13.0 | all | none | |

File ownership:
- **Task 1:** `lib/notifications/types.ts`, `create-notification.ts`, `filters.ts` and their tests; `app/(app)/[workspaceId]/notifications/settings/page.tsx`.
- **Task 2:** `lib/services/task-service.ts`, `app/actions/task.ts`, `lib/services/task-service-write.test.ts`, `lib/services/task-service.test.ts`, `app/actions/task-bulk-waiting.test.ts`.
- **Task 3:** `lib/services/waiting-queue.ts`, `lib/services/cursor.ts`, `app/actions/my-tasks.ts`, `app/api/me/waiting-on-me/route.ts` and their tests.
- **Task 4:** `lib/description-sections.ts`, `lib/services/task-description-service.ts`, `lib/activity-descriptions.ts` and their tests.
- **Task 5:** `lib/author.ts`, `lib/services/comment-service.ts`, `lib/services/task-context.ts` (`resolveCommentContext` only), `app/actions/comment.ts` and their tests.
- **Task 6:** `lib/mcp/server.ts`, `lib/mcp/server.test.ts`.
- **Task 7:** `components/my-tasks/my-tasks-view.tsx`, `components/workspace/workspace-shell.tsx`, `lib/my-tasks-waiting.ts` (+ test).

One PR, `feat/pm-agent-workflow`.

---

### Task 1: Notification plumbing

**Files:**
- Modify: `lib/notifications/types.ts`, `lib/notifications/types.test.ts`
- Modify: `lib/notifications/create-notification.ts`, `lib/notifications/create-notification.test.ts`
- Modify: `lib/notifications/filters.ts`
- Modify: `app/(app)/[workspaceId]/notifications/settings/page.tsx` (`TRIGGER_LABELS.waiting_on_you = "Waiting on you"`)

**Interfaces (Produces):**
- `NOTIFICATION_TRIGGERS.WAITING_ON_YOU = "waiting_on_you"`; added to `EMAIL_DEFAULT_ENABLED_TRIGGERS`.
- `CreateNotificationParams.includeActorUser?: boolean`. When true, the recipient filter keeps `actorId`; everything else is unchanged.
- The `filters.ts` entry from Ruling 6, placed after `"assigned"`.

- [ ] **Step 1: Write the failing tests.**
  - `types.test.ts`:
    - Rename `"enables email by default for exactly the 7 documented..."` to 8, keeping the same assertion.
    - Add `"waiting_on_you defaults: in-app, push and email on, sound off"`.
  - `create-notification.test.ts`:
    - `"includeActorUser keeps the actor as a recipient"`: insert values hold the actor's id.
    - `"without includeActorUser the actor is still dropped"`.
- [ ] **Step 2: Run to see them fail.** Run in Docker: `pnpm vitest run lib/notifications`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run.** Run in Docker: `pnpm vitest run lib/notifications && pnpm typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(notifications): waiting on you trigger and the actor-recipient option`.

**Acceptance:** the trigger appears in Notification settings and the Inbox filter; no other behavior changes.

---

### Task 2: Task service writes (waiting trigger, `notify`, `statusRoles`)

**Files:**
- Modify: `lib/services/task-service.ts` (`setTaskStatus`, `createTask`, `createSubtask`, `listMyTasks`, `MyTask`)
- Modify: `app/actions/task.ts` (`bulkUpdateStatus` only)
- Tests: `lib/services/task-service-write.test.ts`, `lib/services/task-service.test.ts`, create `app/actions/task-bulk-waiting.test.ts`. `task-bulk-scope.test.ts`, `task-scope.test.ts` and `sprint-scope.test.ts` must pass unchanged.

**Interfaces:**
- Consumes: Task 1 (`waiting_on_you`, `includeActorUser`); 0.12.0 `StatusRole`, `list_status.role`.
- Produces:
  - `CreateTaskInput.notify?: boolean` and `CreateSubtaskInput.notify?: boolean` (default true; Ruling 11).
  - `listMyTasks(actor, opts & { statusRoles?: StatusRole[] })`.
  - `MyTask.status.role: StatusRole | null`.
  - `export function waitingActorName(actor: Actor): string` (Ruling 6 name rule).
- `setTaskStatus` changes:
  - The existing `newStatus` select also reads `role`.
  - When `statusChanged && newStatus.role === "waiting_on_owner"`, after the existing watchers select:
    1. One select `taskAssignee.userId where taskId`.
    2. `waitingIds` = assignees ∪ (`actor.source !== "web"` ? [`actor.userId`] : []).
    3. `createNotifications({ triggerType: "waiting_on_you", recipientIds: waitingIds, includeActorUser: actor.source !== "web", actorAgentId: actorAgentId(actor), entityType: "TASK", entityId: taskId, title, muteCheckEntityIds: [taskId] })`.
    4. The watcher fan-out drops `waitingIds`.
- `bulkUpdateStatus` changes:
  - `statusRow` select adds `role`.
  - When the role is `waiting_on_owner` and `changed.length > 0`: one select of `(taskId, userId)` from `taskAssignee` for the changed ids, after the watcher select.
  - `createBulkNotifications` with `waiting_on_you` and the Ruling 6 bulk titles.
  - Each task's status-changed recipients drop that task's assignees.

- [ ] **Step 1: Write the failing tests.**
  - `task-service-write.test.ts`:
    - `"moving into a waiting_on_owner status notifies human assignees with waiting_on_you"`
    - `"an agent's move also notifies its owner with includeActorUser"`: the title equals `` `Bot (agent) is waiting on you: "Fix login"` ``.
    - `"an MCP move without a session names the person as an agent"`: `` `Rohit (agent) is waiting on you: "Fix login"` ``.
    - `"a web person's move passes includeActorUser false"`
    - `"waiting recipients don't also get task_status_changed"`
    - `"a status without the role makes no assignee select"`
    - `"re-setting the same waiting status sends nothing"`
    - `"createTask with notify false sends no notification and skips the project member lookup"`
    - `"createTask with notify false still logs task_created and refreshes"`
    - `"createSubtask with notify false sends nothing"`
  - `task-service.test.ts`:
    - `"listMyTasks returns status.role"`
    - `"statusRoles filters by role and drops the not-CLOSED default"`
  - `task-bulk-waiting.test.ts`:
    - `"bulkUpdateStatus into a waiting status sends waiting_on_you to assignees, grouped"`
    - `"leaves them out of the status-changed notification"`
    - `"a status without the role makes no extra select"`
- [ ] **Step 2: Run to see them fail.** Run in Docker: `pnpm vitest run lib/services/task-service-write.test.ts lib/services/task-service.test.ts app/actions/task-bulk-waiting.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** to the interfaces above.
- [ ] **Step 4: Run.** Run in Docker: `pnpm vitest run lib app/actions && pnpm typecheck && pnpm test`. Expected: PASS, with the scope tests unchanged.
- [ ] **Step 5: Commit** `feat(tasks): waiting on you notification, quiet create and status-role filter`.

**Acceptance:** a move into a waiting status tells the right people once; `notify: false` creates silently.

---

### Task 3: Waiting queue read model

**Files:**
- Create: `lib/services/waiting-queue.ts`, `lib/services/waiting-queue.test.ts`
- Modify: `lib/services/cursor.ts` (kind `waiting`), `lib/services/cursor.test.ts`
- Modify: `app/actions/my-tasks.ts` (add `getWaitingOnMe`)
- Create: `app/api/me/waiting-on-me/route.ts`, `app/api/me/waiting-on-me/route.test.ts`

**Interfaces (Produces):**
```ts
// cursor.ts
waiting: z.object({ w: z.string().regex(/^\d{1,16}$/), id: idString }) // epoch ms, task id

// waiting-queue.ts
export type WaitingMover = { type: "human" | "agent"; id: string; name: string };
export type WaitingTask = {
  id: string; seqNumber: number; title: string; type: TaskType;
  priority: "NONE" | "LOW" | "MEDIUM" | "HIGH" | "URGENT";
  dueDateStart: string | null; dueDateEnd: string | null;
  status: { id: string; name: string; color: string; type: "OPEN" | "ACTIVE" | "CLOSED"; role: StatusRole | null };
  list: { id: string; name: string };
  space: { id: string; name: string; color: string | null; logoEmoji: string | null };
  workspace: { id: string; name: string };
  tags: { id: string; name: string; color: string }[];
  waiting: { since: string /* ISO */; assignedToMe: boolean; movedBy: WaitingMover | null };
};
export function listWaitingOnMe(actor: Actor, opts: { workspaceId?: string; limit?: number | null; cursor?: string }):
  Promise<{ ok: true; tasks: WaitingTask[]; nextCursor: string | null } | TaskServiceError>;
export function countWaitingOnMe(actor: Actor, opts?: { workspaceId?: string }): Promise<number>;

// app/actions/my-tasks.ts
export async function getWaitingOnMe(): Promise<{ tasks: WaitingTask[] } | { error: string }>; // limit null

// route: GET → 401 { error: "Unauthorized" } without a session; else { count }
```

**Algorithm** (the shared core; count stops at step 7):
1. Decode `cursor` with kind `waiting`; failure → `INVALID_CURSOR_ERROR`.
2. `allowedWorkspaces(actor, opts.workspaceId)`. None → empty result.
3. Union of `actorAccessibleSpaceIds` per workspace. Empty → empty result, with no task query.
4. Candidates: one select.
   - Joins and filters: inner joins `listStatus` (`role = 'waiting_on_owner'`), `list` (not archived), `space` (`list.spaceId`, in the ids), `workspace`; plus `notDeleted()` and `task.isArchived = false`.
   - Fields: the `WaitingTask` row fields, `assignedToMe: sql<boolean>` EXISTS on `task_assignee` for `actor.userId`, and `updatedMs: sql<string>` `floor(extract(epoch from task.updated_at)*1000)::bigint::text`.
5. None → empty result.
6. Movers: one `db.selectDistinctOn([activityLog.taskId], …)`.
   - Source: `activityLog` inner join `task` on `task.id = activity_log.task_id and activity_log.meta->>'to' = task.status_id`; left join `user` on `activityLog.userId`; left join `agent` on `activityLog.agentId`.
   - Filter: `taskId in candidates and eventType = 'status_changed'`.
   - Order: `taskId, createdAt desc, id desc`.
   - Fields: `userId`, `agentId`, `source` (`meta->>'source'`), `createdMs` (same epoch-ms text), `userName`, `agentName`.
7. Keep a candidate when `assignedToMe || (mover && mover.userId === actor.userId && (mover.agentId || mover.source === "mcp"))`.
8. `sinceMs = mover?.createdMs ?? updatedMs`. Sort by (`Number(sinceMs)`, id) ascending. Drop rows not after the cursor. Take `limit + 1` (no slicing for `limit: null`).
9. `movedBy`:
   - Agent row: `{ type: "agent", id: agentId, name: agentName ?? DELETED_AGENT_LABEL }`.
   - Human row: `{ type: "human", id: userId, name: userName ?? DELETED_USER_LABEL }`.
   - No row: null.
10. Tags for the page only (one select; none for an empty page).

- [ ] **Step 1: Write the failing tests.**
  - `waiting-queue.test.ts`:
    - `"assigned human sees a task in a waiting_on_owner status"`
    - `"an agent's move puts the task in its owner's queue"`
    - `"a person's own manual move doesn't"`
    - `"an MCP move without a session counts as the owner's agent"`
    - `"the latest move into the current status decides the mover"`
    - `"a task without a move row uses updatedAt as since"`
    - `"orders oldest wait first and pages with a waiting cursor"`
    - `"a my_tasks cursor is Invalid cursor"`
    - `"a named agent only sees granted projects"`
    - `"no accessible projects: no task query"`
    - `"countWaitingOnMe counts the same set"`
  - `cursor.test.ts`: `"waiting cursors round-trip and reject non-digit w"`.
  - `route.test.ts`:
    - `"401 without a session"`
    - `"returns the count for the web actor"`
- [ ] **Step 2: Run to see them fail.** Run in Docker: `pnpm vitest run lib/services/waiting-queue.test.ts lib/services/cursor.test.ts app/api/me/waiting-on-me`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run.** Run in Docker: `pnpm vitest run lib/services app && pnpm typecheck && pnpm test`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(tasks): waiting on owner queue`.

**Acceptance:** one read model answers "what waits on me" for MCP, the page and the badge.

---

### Task 4: Description sections and `updateTaskDescription`

**Files:**
- Create: `lib/description-sections.ts`, `lib/description-sections.test.ts`
- Create: `lib/services/task-description-service.ts`, `lib/services/task-description-service.test.ts`
- Modify: `lib/activity-descriptions.ts`, `lib/activity-descriptions.test.ts`

**Interfaces (Produces):**
```ts
// lib/description-sections.ts (pure)
export type DocNode = { type: string; attrs?: Record<string, unknown>; content?: DocNode[]; text?: string; marks?: unknown[] };
export type Doc = { type: "doc"; content: DocNode[] };
export const MAX_DESCRIPTION_JSON_LENGTH = 1_000_000;
export const DESCRIPTION_TOO_LONG_ERROR: string; export const DESCRIPTION_UNREADABLE_ERROR: string; export const SECTION_HEADING_ERROR: string;
export function normalizeHeading(raw: string): string;          // display form; "" when no text
export function headingKey(raw: string): string;                // normalizeHeading(raw).toLowerCase()
export function headingText(node: DocNode): string;
export function asDoc(stored: unknown): Doc | null;              // null/"" → empty doc; unparseable → null
export function appendBlocks(doc: Doc, blocks: DocNode[]): Doc;
export type SectionOutcome = "replaced" | "appended" | "created";
export function editSection(doc: Doc, heading: string, blocks: DocNode[], mode: "replace" | "append"):
  { doc: Doc; outcome: SectionOutcome; removed: DocNode[] };

// lib/services/task-description-service.ts
export type DescriptionEdit =
  | { kind: "append"; blocks: DocNode[] }
  | { kind: "section"; heading: string; blocks: DocNode[]; mode: "replace" | "append" };
export function updateTaskDescription(actor: Actor, taskId: string, edit: DescriptionEdit):
  Promise<{ ok: true; changed: boolean; outcome: SectionOutcome } | { error: string }>;
```
- Service order:
  1. `READ_ONLY_ERROR`.
  2. `resolveTaskContext` (`"Task not found"`).
  3. `actorRequireEditAccess`.
  4. `SECTION_HEADING_ERROR` when `headingKey` is empty.
  5. The transaction from Ruling 10. A missing row → `"Task not found"`.
  6. After the commit: attachment deletes (storage, then rows), `writeActivityLog`, mention notifications, `refreshWorkspace(ctx.workspaceId, taskRevalidatePaths(ctx), { taskId })`.
- `changed: false` (JSON-equal result) writes nothing and returns the outcome it would have had.

- [ ] **Step 1: Write the failing tests.**
  - `description-sections.test.ts`:
    - `"appendBlocks adds after the last block"`
    - `"appendBlocks replaces a lone empty paragraph"`
    - `"finds the first heading by text, any level, case-insensitive, ignoring leading #"`
    - `"a section ends at the next heading of the same or a higher level"`
    - `"a deeper heading stays inside the section"`
    - `"replace keeps the heading and returns the old body as removed"`
    - `"append adds at the end of the section"`
    - `"a missing section is added as an H2 at the end"`
    - `"a leading heading in the content with the same key is dropped"`
    - `"headings inside lists or quotes are not section starts"`
    - `"heading text joins text nodes and mention labels"`
    - `"asDoc: null is empty, an unparseable string is null"`
  - `task-description-service.test.ts`:
    - `"read-only is refused"`
    - `"view-only is refused"`
    - `"reads the task row FOR UPDATE inside one transaction and writes there"`
    - `"append writes the merged doc, snapshots the old one and logs description_updated with withActorSource"`
    - `"a replaced section's inline image no longer linked is deleted after commit, storage first"`
    - `"an image linked elsewhere in the doc is kept"`
    - `"appends delete nothing"`
    - `"an identical result writes nothing and returns changed false"`
    - `"over 1,000,000 characters is refused before any write"`
    - `"an unparseable description is refused"`
    - `"newly mentioned users get mention_description"`
    - `"refreshes the workspace"`
  - `activity-descriptions.test.ts`: the three Ruling 10 texts, plus `"updated the description"` for meta without `edit`.
- [ ] **Step 2: Run to see them fail.** Run in Docker: `pnpm vitest run lib/description-sections.test.ts lib/services/task-description-service.test.ts lib/activity-descriptions.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run.** Run in Docker: `pnpm vitest run lib && pnpm typecheck && pnpm test`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(tasks): append and section edits of task descriptions`.

**Acceptance:** partial edits never lose concurrent text and never delete an image that the result still links.

---

### Task 5: Comment markers and the `editComment` service

**Files:**
- Modify: `lib/author.ts`, `lib/author.test.ts` (create if missing)
- Modify: `lib/services/task-context.ts` (`resolveCommentContext` select adds `agentId`, `body`; `CommentContext` gains them), `lib/services/task-context.test.ts`
- Modify: `lib/services/comment-service.ts`, `lib/services/comment-service.test.ts`
- Modify: `app/actions/comment.ts` (`editComment` becomes a wrapper); create `app/actions/comment-edit.test.ts`

**Interfaces (Produces):**
```ts
// lib/author.ts
export type CommentMarkers = { isMe: boolean; isOwner: boolean; sameOwner: boolean };
export function commentMarkers(comment: { authorId: string; agentId: string | null },
  viewer: { userId: string; agentId: string | null }): CommentMarkers; // Ruling 3

// comment-service.ts
export const COMMENT_NOT_FOUND_ERROR = "Comment not found";
export const COMMENT_EDIT_OWN_ERROR = "You can only edit your own comments";
export function editComment(actor: Actor, commentId: string, body: unknown, opts?: { keepImages?: boolean }):
  Promise<{ ok: true; changed: boolean; taskId: string; workspaceId: string } | CommentServiceError>;
```
- Order:
  1. `READ_ONLY_ERROR`.
  2. `resolveCommentContext(commentId, actor)`; null or `isDeleted` → `COMMENT_NOT_FOUND_ERROR`.
  3. `actorCanAccessSpace`, else `"Unauthorized"`.
  4. Author rule (Ruling 4) → `COMMENT_EDIT_OWN_ERROR`.
  5. `keepImages` merge.
  6. Equal body → `changed: false`.
  7. Then today's web sequence verbatim: update, link new inline images, delete orphaned inline images (storage first), then the `mention_comment` diff, then `revalidateTask`.
- Web wrapper: session → `webActor`; it returns `{ ok: true }` or `{ error }`, with the same signature as today.

- [ ] **Step 1: Write the failing tests.**
  - `author.test.ts`:
    - `"an agent's own comment is isMe only"`
    - `"the owner's human comment is isOwner for an agent viewer"`
    - `"a sibling session's comment is sameOwner"`
    - `"another person's comment has all three false"`
    - `"a viewer without agent identity: own human comment isMe, own agent comments sameOwner"`
  - `task-context.test.ts`: `"resolveCommentContext returns agentId and body from the same select"`.
  - `comment-service.test.ts`:
    - `"MCP session can edit its own comment"`
    - `"MCP session can't edit the owner's comment or a sibling session's"`
    - `"web person can still edit comments their agent wrote"`
    - `"a deleted comment reads Comment not found"`
    - `"an invisible task reads Unauthorized"`
    - `"read-only is refused"`
    - `"keepImages carries the old noteImage and noteFile nodes"`
    - `"the same body: changed false, no write"`
    - `"newly mentioned users get mention_comment; existing mentions don't"`
    - `"orphaned inline images are deleted storage first"`
    - `"refreshes the task"`
  - `comment-edit.test.ts`:
    - `"Unauthorized without a session"`
    - `"passes the web actor and body to the service"`
- [ ] **Step 2: Run to see them fail.** Run in Docker: `pnpm vitest run lib/author.test.ts lib/services/task-context.test.ts lib/services/comment-service.test.ts app/actions/comment-edit.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run.** Run in Docker: `pnpm vitest run lib app/actions && pnpm typecheck && pnpm test`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(comments): identity markers and a shared edit service`.

**Acceptance:** one rule decides "my comment" for MCP; web editing behaves as before, plus mention notices.

---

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

### Task 7 (UI): My Tasks "Waiting on you" section and sidebar count

**Files:**
- Create: `lib/my-tasks-waiting.ts`, `lib/my-tasks-waiting.test.ts`
- Modify: `components/my-tasks/my-tasks-view.tsx`, `components/workspace/workspace-shell.tsx`

**Interfaces:**
- Consumes: `getWaitingOnMe`, `WaitingTask` (Task 3); `GET /api/me/waiting-on-me` (Task 3); `useRealtimeRefetch`.
- Produces: `export function splitWaitingFirst<T extends { id: string }>(waiting: T[], tasks: T[]): { waiting: T[]; rest: T[] }`, where `rest` excludes waiting ids.
- My Tasks:
  - Fetch `getMyTasks` and `getWaitingOnMe` together. Refetch both on `useRealtimeRefetch`.
  - When there are waiting tasks and no `focus` param: render the group `"Waiting on you"` (icon `HourglassMediumIcon` `text-warning`, count) before the other groups. The search filter applies to it.
  - Each row is `TaskRow` with a muted sub-line `"Moved here by {name} · {relative}"`; it adds `AgentBadge` when `movedBy.type === "agent"`, and uses `"Waiting since {relative}"` when there is no mover. `{relative}` comes from date-fns `formatDistanceToNow(..., { addSuffix: true })`.
  - The header count is the distinct total.
- Sidebar:
  - `useSWR<{ count: number }>("/api/me/waiting-on-me", fetcher, { refreshInterval: 30_000 })` plus `useRealtimeRefetch(() => mutate())`.
  - My Tasks `badge: count > 0 ? count : null`.
  - The link gets `aria-label` and `title` `"{n} waiting on you"` when `n > 0`.
- [ ] **Step 1: Write the failing test.** `my-tasks-waiting.test.ts`:
  - `"waiting tasks come first and leave the rest"`
  - `"no waiting tasks leaves the list as is"`
- [ ] **Step 2: Run to see it fail.** Run in Docker: `pnpm vitest run lib/my-tasks-waiting.test.ts`. Expected: FAIL.
- [ ] **Step 3: Build** the helper, the section, then the badge.
- [ ] **Step 4: Static checks.** Run in Docker: `pnpm typecheck && pnpm lint:tokens && pnpm exec biome check <touched files> && pnpm test`. Expected: PASS.
- [ ] **Step 5: Manual check** (BrowserOS neo, local instance):
  - An agent moves a task to Waiting on You: the section shows it within 30 s (or live), and the badge counts it.
  - Moving it out clears both.
  - A `?focus=` link hides the section.
  - Dark mode, narrow width.
- [ ] **Step 6: Commit** `feat(my-tasks): waiting on you section and sidebar count`.

**Acceptance:** a person sees what agents are waiting on, first, on any page through the badge.

---

### Task 8: Docs and CLAUDE.md

**Files:** `docs/mcp.md`, `docs/mcp-user-guide.md`, `docs/agents.md`, `docs/task-model.md`, `docs/permission-model.md`. The lead applies the CLAUDE.md block.

**Content:**
- **`docs/mcp.md`**:
  - New "## 16. Agent workflow tools (0.13.0)": the tool table from Task 6 verbatim, Rulings 2–12, and the tool count N + 3.
  - Update §5.1.
- **`docs/mcp-user-guide.md`**: new "## Working with your owner": `whoami`; reading `isMe` / `isOwner`; moving a card to Waiting on You when input is needed and `list_my_tasks` `waitingOnMe`; `edit_task_description` for notes; `notify: false` for bulk creation.
- **`docs/agents.md`**: "Comment identity" (Ruling 3), "Waiting on owner" (Rulings 5–6), and `update_comment` in "What agents can do".
- **`docs/task-model.md`**: the waiting-role behavior and description sections.
- **`docs/permission-model.md`**: comment edit rule (web vs MCP).

**Proposed CLAUDE.md block:**
- In "### Notifications", after the defaults bullet:
  ```markdown
  - **Self-filter exception:** `createNotifications({ includeActorUser: true })` keeps the actor's own user as a recipient. Only `waiting_on_you` from a non-web actor uses it (an agent moving a task to a `waiting_on_owner`-role status tells its owner). Recipients of `waiting_on_you` are left out of that move's `task_status_changed`.
  ```
- In "### Agents as Authors":
  ```markdown
  - **Comment identity:** `commentMarkers` (`lib/author.ts`) decides `isMe` / `isOwner` / `sameOwner`. Over MCP only `isMe` comments can be edited (`editComment` in `comment-service.ts`); on the web a person edits comments whose author column is theirs, including their agents'.
  ```
- In "### Card Type, Refs, Links and Status Roles":
  ```markdown
  - **Waiting queue:** derived, never stored (`lib/services/waiting-queue.ts`): open tasks in a `waiting_on_owner`-role status where the person is a human assignee or an agent acting for them made the latest move into that status. Every status write must keep logging `status_changed` with `to`.
  - **Description edits:** partial edits go through `updateTaskDescription` (`lib/services/task-description-service.ts`), which merges under a row lock; pure rules in `lib/description-sections.ts`. Never merge description content outside that lock.
  - **Quiet create:** `notify: false` on `createTask` / `createSubtask` silences every create notification; activity and refresh still run.
  ```
- [ ] **Step 1: Write** the docs, checking every name, message and path against the merged code.
- [ ] **Step 2: Check.** Run in Docker: `pnpm docs:check`. Expected: PASS.
- [ ] **Step 3: Commit** `docs(agents): agent workflow tools, waiting queue and description edits`.

---

### Task 9: Release 0.13.0

**Files:** `package.json`, `CHANGELOG.md`, `README.md` (generated block).

- [ ] **Step 1:** Confirm `v0.12.0` is tagged, the branch is rebased on `main`, and `package.json` reads `0.12.0`. Confirm `db/migrations` gained no file in this branch.
- [ ] **Step 2:** Set `"version": "0.13.0"`. Add `## [0.13.0] - <release day>`:
  - `### Added`:
    - `whoami`; comment author markers `isMe` / `isOwner` / `sameOwner`; `update_comment`.
    - `edit_task_description` (append and section edits).
    - A "Waiting on you" queue: My Tasks section, sidebar count, `list_my_tasks` `waitingOnMe` and `statusRoles`, and the "Waiting on you" notification.
    - `notify: false` on `create_task` and `create_subtask`.
  - `### Changed`:
    - Editing a comment on the web notifies newly mentioned people.
    - Editing a deleted comment is refused.
    - People who get "Waiting on you" for a move no longer also get "status changed".
    - MCP create tools are also capped at 300 per hour per user.
  - `### Upgrade notes`: no migration.
- [ ] **Step 3:** Run in Docker: `pnpm docs:sync && pnpm docs:check && pnpm typecheck && pnpm lint:tokens && pnpm test`, then `pnpm build` with the build env vars. Expected: all PASS.
- [ ] **Step 4: Commit** `Kanbanica 0.13.0`. Open the PR to `main`. After the merge, block with `timeout 170 gh run watch <id> || echo still running` until `release.yml` tags `v0.13.0`.

**Acceptance:** CI is green on `main`; the tag `v0.13.0` and its GitHub Release exist.

## Preflight rulings

Scan: `.superpowers/sdd/2026-12-05-pm-features-0.13/preflight.md` (20 findings). Every recommended ruling is accepted. Where a ruling conflicts with a task brief, the ruling wins.

- F1: Keep Ruling 11 (b): `notify: false` silences task_assigned, task_created and mention_description. This is a deliberate change to spec D6. create_task / create_subtask copy: "assigneeIds (... they are notified unless notify is false)"; the `notify` describe says assignees and mentions are included. T9 adds a changelog line under Changed.
- F2: No `status_changed` rows on list moves (completion counts read them). A list move ends agent attribution; the card stays for human assignees. CLAUDE.md line: "`setTaskStatus` and `bulkUpdateStatus` log `status_changed` with `to`; a list move writes none, so it ends the agent-moved queue entry." T3 adds the test "a task moved to another list leaves the agent queue unless assigned".
- F3: `agent-assignment-service.ts` and its test belong to T2 (done).
- F4: Accept the D1, D3, D4, D5 deltas as the plan has them (D3: a person's own manual move does not queue; D4: separate edit_task_description, count N+3; D5: error text as plan; D1: session.parentAgentId additive).
- F5: T3 filters to the actor in SQL: keep a task when EXISTS task_assignee for the actor, or when the latest status_changed row whose `to` = status_id has user_id = actor.userId and (agent_id is not null or meta->>'source' = 'mcp'). Movers, since and movedBy run on the narrowed set; count uses the same SQL.
- F6: One node_modules volume per task (`kanbanica-13t<N>-node-modules`), never the shared one, when running tasks in parallel.
- F7: T4: `notDeleted()` on the locked select; test "a task trashed after resolve is refused".
- F8: T6 edits the merged 0.12 tool text, never pastes over it; keep `type` and the 0.12 sentences, append 0.13 clauses; one count test (43) whose name keeps "33 in 0.11.0, 40 in 0.12.0"; update the two exact rate-limit assertions.
- F9: Moot: 0.12 T9 was merged into the T7 base (ef94d4d).
- F10: T8 depends on 0.12 T10 too. T8 adds the docs/mcp.md §11.4 row `mcp:create-hour:<userId>` 300/hour and the "Rate limits" paragraph update; the lead adds a CLAUDE.md "My Tasks (global)" line for the Waiting section and sidebar badge.
- F11: Keep 300/hour. Document that rejected calls count and that the cap covers all five create tools.
- F12: T7 refetches silently (loading only on first load, keep previous data, key TaskGroup by group key so collapse state survives). Manual check: live for the open workspace; other workspaces after reload or visit.
- F13: Keep "My Tasks" in the link's accessible name: `title="{n} waiting on you"` on the badge plus sr-only text "{n} waiting on you" inside the link (or aria-label "My Tasks, {n} waiting on you").
- F14: `whoami` gets `needsSession: true`, with a test.
- F15: T3 used a local db mock (accepted).
- F16: TaskRow gets optional `subLine?: React.ReactNode` under the breadcrumb; Group gets optional `renderSubLine`; `splitWaitingFirst<W extends {id:string}, T extends {id:string}>(waiting: W[], tasks: T[]): { waiting: W[]; rest: T[] }`; the waiting group is inside `groups` (Prev/Next), and the empty state and header count use the distinct union.
- F17: Accept the queue edge cases; document them in docs/agents.md ("an agent that creates a card directly in Waiting on You is not queued; move it with set_task_status"); add the session-title test for waiting_on_you (final wave).
- F18: Keep body on resolveCommentContext. Add a toast on `res.error` at the web editComment call site (task-activity-feed.tsx) — final wave, same release.
- F19: T6 threads a `viewer` through commentAuthor/commentView and their callers. No activity row for agent comment edits (Ruling 4); docs/agents.md says the web "edited" mark is the only trace.
- F20: T4: no-op compares the parsed stored doc; 200-char heading bound enforced in the service; a created section on a document that is one empty paragraph replaces that paragraph; CLAUDE.md says "merge under the lock", not "all description writes are locked".
- R1: No attribution lines in commits.
