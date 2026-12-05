# Project-Management Features for Agents (0.12.0, with outlines for 0.13.0 and 0.14.0) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use anthology-superpowers:subagent-driven-development (recommended) or anthology-superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give agents (and people) a real card model: a settable card type, typed card links and PR/branch/commit links, a 9-status workflow template with status roles, idempotent creation by external ref, a status on new subtasks, tag tools and a filterable `list_tasks`. Ships as 0.12.0. The end of this file outlines 0.13.0 and 0.14.0.

**Architecture:**
- Card type and external ref are first-class `task` columns (`type`, `external_ref`), shown and filtered in List, Board and task detail.
- "Blocks / blocked by" keep the existing `task_dependency` table and UI. Two new tables hold the rest: `task_link` (relates to, duplicate of) and `task_external_link` (pull request, branch, commit, plain URL).
- Every list status may carry a semantic `role` (`backlog`, `todo`, ..., `done`, `cancelled`). Roles decide where new tasks land, which status `complete_task` picks, and (in 0.13/0.14) the waiting queue, mark-duplicate and git auto-status. The new "Full workflow" template writes the owner's 9 statuses with their roles.
- All logic lives in `lib/services/*` with an `Actor`. The MCP tools and the web actions call the same services. `list_tasks` is one keyset-paged service query over the actor's accessible projects.

**Tech Stack:** Next.js 16 App Router, TypeScript, Drizzle ORM 0.45 + PostgreSQL (`check()` constraints), Vitest (node env), `@modelcontextprotocol/sdk` 1.x, zod 4, daisyUI tokens + `components/ui/` primitives, `@phosphor-icons/react`.

**Spec:** the 16 requested features (the Anthology board-rules research of 2026-12-05, sections 3.7 and 5, read as requirements only) + `CLAUDE.md`, `docs/mcp.md`, `docs/mcp-user-guide.md`, `docs/permission-model.md`, `docs/agents.md`, the 0.10.0 plan `.superpowers/plans/2026-12-05-agents-as-authors.md` and the 0.11.0 plan `.superpowers/plans/2026-12-05-agents-view-and-sessions.md`.

The requested features, in the requester's priority order, and their release:

| # | Feature | Release |
|---|---------|---------|
| 1 | Settable card type (feature/bug/task/chore/spike/epic); at least tag write and list tools | 0.12.0 |
| 2 | `list_tasks` filtered by list, status, type, parent, assignee (incl. agent assignees) | 0.12.0 |
| 3 | Typed card links (blocks, relates, duplicate-of) and external links (PR, branch, commit URL) | 0.12.0 |
| 4 | Preset 9-status template for `create_project` / `create_list`, next to `copyStatusesFrom` | 0.12.0 |
| 5 | Agent identity per comment (`whoami`, `isOwner` / `isMe`) | 0.13.0 |
| 6 | "Waiting on owner" queue | 0.13.0 |
| 7 | `externalRef` on `create_task`, unique per list | 0.12.0 |
| 8 | `statusId` on `create_subtask` | 0.12.0 |
| 9 | Append and section edits of descriptions | 0.13.0 |
| 10 | `notify: false` on create | 0.13.0 |
| 11 | Mark-as-duplicate, archive over MCP | 0.14.0 |
| 12 | Custom field writes over MCP | 0.14.0 |
| 13 | Git auto-link and auto-status | 0.14.0 |
| 14 | Per-type card templates with required fields | 0.14.0 |
| 15 | Narrower token scopes | 0.14.0 |
| 16 | Deeper subtasks if cheap, else epic-as-parent | 0.14.0 |

The owner's status template, verbatim (name, type, color, dashboard category):

| # | Name | Type | Color | Dashboard category |
|---|------|------|-------|--------------------|
| 1 | Plans | OPEN | #A78BFA | OPEN |
| 2 | Todo | OPEN | #94A3B8 | OPEN |
| 3 | On Hold | OPEN | #F97316 | OPEN |
| 4 | In Progress | ACTIVE | #3B82F6 | WORKING |
| 5 | In Review | ACTIVE | #EAB308 | REVIEW |
| 6 | Waiting on You | ACTIVE | #EC4899 | REVIEW |
| 7 | Blocked | ACTIVE | #EF4444 | REVIEW |
| 8 | Done | CLOSED | #22C55E | COMPLETED |
| 9 | Cancelled | CLOSED | #6B7280 | COMPLETED |

"Todo" is where new tasks land by default; "Plans" is the idea stage.

---

## Design decisions (Rulings)

Each: **Ruling**, why, *cost if wrong*.

1. **Card type is a first-class column `task.type`, not a built-in custom field and not a tag.**
   - Options compared:
     - (a) Column: one indexed value per task, a fixed set, cheap to filter in SQL, one zod enum for MCP, a fixed icon per type.
     - (b) Built-in custom field: custom fields are scoped per workspace/project/list and can be archived, deleted or renamed by admins, so an agent can't rely on the field or its option ids. The values are opaque option ids, and cards show no custom-field badges.
     - (c) Tags: free text, many per task, renameable. "Exactly one type" can't be enforced.
   - (a) wins. Tags still get write and list tools (Ruling 5), because the requester asked for them and agents use tags for areas.
   - *Cost if wrong:* per-workspace custom types would need a `task_type` table plus a backfill from the column.

2. **Type values are lowercase: `task`, `feature`, `bug`, `chore`, `spike`, `epic`, stored as `text` with a CHECK constraint, not a `pgEnum`.**
   - Lowercase matches the requester's words, so MCP `type: "bug"` reads naturally. `priority` stays uppercase, as it is today.
   - Why not a `pgEnum`: the Drizzle migrator runs all pending migrations in one transaction, and Postgres refuses to use a value added by `ALTER TYPE ... ADD VALUE` in the same transaction. Text plus CHECK can gain a value later in one migration.
   - The same text-plus-CHECK rule applies to `list_status.role`, `task_link.kind`, `task_external_link.kind` and `task_external_link.state`.
   - *Cost:* none.

3. **Default type `task`, NOT NULL. Cards show no badge for `task`; every other type gets an icon badge. `epic` is allowed only on top-level tasks.**
   - Existing rows become `task`, so old boards look unchanged.
   - A subtask can't be an epic: `"A subtask can't be an epic."`. Epic-as-parent comes in 0.14.0 (outline, Ruling E16).
   - *Cost:* none.

4. **Status roles: nullable `list_status.role`, one of 9 values:** `backlog`, `todo`, `on_hold`, `in_progress`, `in_review`, `waiting_on_owner`, `blocked`, `done`, `cancelled`.
   - A role must fit the status type:
     - `backlog`, `todo`, `on_hold` → OPEN.
     - `in_progress`, `in_review`, `waiting_on_owner`, `blocked` → ACTIVE.
     - `done`, `cancelled` → CLOSED.
     - A CHECK constraint enforces this in the database too.
   - Several statuses in one list may share a role. Readers take the first by board order.
   - Changing a status's type clears a role that no longer fits (`roleCleared: true` in the result). Setting a role that doesn't fit the type is an error.
   - Why: agents need meaning, not names. Roles drive the landing status (Ruling 7) and `complete_task` (Ruling 8) now, and the waiting queue, `mark_duplicate` and git auto-status later. They also tell "cancelled" apart from "done".
   - *Cost if wrong:* a role that should be unique per list needs a partial unique index; no data changes.

5. **Tags over MCP: `list_tags` and `set_task_tags` (by name, case-insensitive).**
   - `set_task_tags` with `createMissing: true` creates unknown names. The rules mirror `createTag`: any ACTIVE member may create a tag.
   - Named agents (`actor.agent`) may attach existing tags but not create them: `"Agents can't create tags. Use list_tags to find existing ones."`. Tags are workspace-wide, and a named agent's grants are per project (the same reason as "Agents can't create projects.").
   - Sessions from personal tokens act as the person and may create tags.
   - Tag names are 1 to 50 characters over MCP.
   - Adding or removing tags writes `tag_added` / `tag_removed` with `withActorSource`. There are no notifications.
   - The web tag actions stay unchanged.
   - *Cost:* none.

6. **Card links: "blocks" and "blocked by" stay in `task_dependency` (its rows, cycle check, UI and List/Board badge are unchanged). A new table `task_link` holds `relates_to` and `duplicate_of`.**
   - Why not widen `task_dependency`: every existing reader (List page blocker badge, detail `blockedBy` / `blocks`, `duplicateList`, cycle check) would have to add a type filter, and missing one would show a "related" task as a blocker. Its enum can't gain a value in the same migration transaction either (Ruling 2). A separate table is additive and leaves blockers untouched.
   - `relates_to` is symmetric and stored once, normalized (`task_id < target_task_id` by string order), so `unique(task_id, target_task_id, kind)` stops mirror duplicates.
   - `duplicate_of` is directional: `task_id` is the duplicate and `target_task_id` the original.
     - A task is a duplicate of at most one task (partial unique index).
     - The target can't itself be a duplicate, which stops chains and cycles: `"That task is itself a duplicate. Link to the original task instead."`.
     - Linking again to the same target changes nothing. Linking to another target fails: `"This task is already marked as a duplicate of another task. Unlink it first."`.
   - MCP `link_tasks` / `unlink_tasks` take `type: "blocks" | "blocked_by" | "relates_to" | "duplicate_of"`:
     - `blocks` means the target is blocked by `taskId`: a `task_dependency` row (task = target, dependsOn = `taskId`).
     - `blocked_by` means a row (task = `taskId`, dependsOn = target).
   - Linking twice is idempotent (`changed: false`) for every type. That differs from the web `addDependency`, which keeps its "This dependency already exists" error.
   - At most 100 `task_link` rows touch one task (either end): `"A task can have at most 100 links."`.
   - *Cost:* two link tables to read in `get_task`. One loader (`loadTaskLinks`) hides that.

7. **Landing status: a task created without a `statusId` lands in the first status with role `todo` (board order), else the first OPEN status, else the first status.**
   - One query (`landingStatusId` in `lib/status-landing.ts`). It applies to MCP `create_task` and `create_subtask`, the web create paths, and the "no matching status name" fallback of `moveTask` and `bulkMoveTasks`.
   - With the Full workflow template, new tasks land in Todo, not Plans.
   - Lists without roles behave exactly as today: the first OPEN status.
   - Why: the owner's template puts Plans before Todo, so "first OPEN" would land work in the idea stage. A role keeps the owner's order verbatim. A per-list "default status" column would be a second concept beside roles.
   - *Cost if wrong:* a per-list default-status picker on top of the same resolver.

8. **`complete_task` moves the task to the first status with role `done`, else the first CLOSED status** (one query, `doneStatusId`). Cancelled no longer wins by board order.
   - *Cost:* none. Lists without roles behave as today.

9. **Templates: `statusTemplate: "default" | "full_workflow"` on `create_project` and `create_list` (MCP and web).**
   - `default` is today's Todo, In Progress, Review, Done, now with roles `todo`, `in_progress`, `in_review`, `done`.
   - `full_workflow` is the owner's 9 statuses (table above), `orderIndex` 1000 to 9000, roles `backlog`, `todo`, `on_hold`, `in_progress`, `in_review`, `waiting_on_owner`, `blocked`, `done`, `cancelled`.
   - Passing both `statusTemplate` and `copyStatusesFrom` fails: `"Pass copyStatusesFrom or statusTemplate, not both."`.
   - `create_list` also gains `copyStatusesFrom` (projectId, same rules as `create_project`).
   - Copying statuses (`copyStatusesFrom`, `duplicateList`) copies roles.
   - There is no "apply a template to an existing list" in 0.12.0. A list's statuses are edited one by one, and agents can't change them without Full Access anyway.
   - Labels:
     - `"Default (Todo, In Progress, Review, Done)"`.
     - `"Full workflow (Plans, Todo, On Hold, In Progress, In Review, Waiting on You, Blocked, Done, Cancelled)"`.
   - Templates write their own `orderIndex` values, so they don't depend on the 0.10.0 status-ordering work (`reorder_statuses` / position), whatever form it takes.
   - *Cost:* none.

10. **Role backfill for existing lists, by exact match only.** Migration 0046 sets roles where name and type match the old defaults exactly (case-sensitive):
    - `Todo`/OPEN → `todo`
    - `In Progress`/ACTIVE → `in_progress`
    - `Review`/ACTIVE → `in_review`
    - `Done`/CLOSED → `done`

    Anything renamed stays null. Why: agents can find "done" and "todo" on existing boards with no admin step. *Cost if wrong:* a role an admin didn't choose, editable in list settings. Behavior only changes where the role differs from "first OPEN / first CLOSED", which can't happen for these four names in default order.

11. **`externalRef` (`task.external_ref`): the caller's own stable key, unique per list among tasks not in the Trash.**
    - Rules:
      - Exact and case-sensitive. 1 to 200 characters after trimming, with no character below U+0020 and no U+007F.
      - Partial unique index on (`list_id`, `external_ref`) where `external_ref is not null and deleted_at is null`.
      - It needs a list: `"externalRef needs a task that is in a list."`.
    - On create (task or subtask), when a non-trashed task in that list already has the ref, the call returns that task with `created: false`. It writes nothing, sends no notification and does no self-assignment.
    - Race safety:
      - The workspace row lock that `requireTaskCapacity` already takes serializes creates per workspace. A second ref check inside the transaction, after the gate, closes the race.
      - When it finds a match, the transaction is rolled back by a thrown sentinel, so no task number is burned.
      - A unique violation on the index from any other path maps to the same outcome.
    - Archived tasks still hold their ref, and a repeat returns them with `archived: true`.
    - `update_task` may set, change or clear it. A conflict fails: `"Another task in this list already uses that external ref."`.
    - Moving a task with a ref into a list where the ref is taken is refused with the same message. `bulkMoveTasks` refuses the whole batch.
    - Restoring from the Trash never fails on a ref: a restored task whose ref is taken by a live task (or by another task restored in the same call with a smaller id) gets its ref cleared.
    - Copies made by `duplicateTask` / `duplicateList` get no ref.
    - CSV export writes an "External Ref" column. CSV import ignores refs.
    - `search_tasks` and the List/Board search box also match the ref (substring, case-insensitive); `list_tasks` matches it exactly.
    - Why per list, not per project: the requester asked for per list. Create calls name a list, and the move rule keeps it consistent.
    - *Cost if wrong:* widening to per project is an index swap plus a dedupe check.

12. **External links (`task_external_link`): http and https URLs only, at most 2000 characters, no user name or password in the URL.**
    - `kind` is `pull_request`, `branch`, `commit` or `url`. It is inferred from the URL when not given:
      - GitHub `/<o>/<r>/pull/<n>`, `/commit/<sha>`, `/tree/<branch>`.
      - GitLab `/-/merge_requests/<n>`, `/-/commit/<sha>`, `/-/tree/<branch>`.
      - Anything else is `url`.
    - `state` (`open`, `draft`, `merged`, `closed`) is allowed only on `pull_request`.
    - Adding the same URL to the same task again updates `title` / `state` / `kind` (upsert, `created: false`).
    - At most 50 per task. A derived `label` (`owner/repo#12`, `owner/repo@abc1234`, `owner/repo:branch`, `group/proj!7`, or host plus path) is computed on read, not stored.
    - A branch is given as its web URL. A bare branch name is not accepted.
    - *Cost:* none. 0.14.0 adds `external_id` for webhook upserts.

13. **Link permissions.**
    - Linking or unlinking needs Edit on `taskId`'s project, View on the target, and both tasks in one workspace (`"Tasks in different workspaces can't be linked."`). Cross-project links are allowed, as dependencies already are.
    - `blocks` also needs Edit on the target, because it changes the target's blockers (the web rule for dependencies is "Edit on the dependent task").
    - External links need Edit.
    - A target the actor can't see reads `"Target task not found"`. That check comes before the workspace check, as in `addDependency`.
    - *Cost:* none.

14. **Link visibility on read.** `get_task` and the task detail list linked tasks only from projects the viewer can open (`actorAccessibleSpaceIds`). The rest are counted in `hiddenCount` ("+N in projects you can't open").
    - This applies to the new `links` object (blockers included). The existing web `blockedBy` / `blocks` data and the List badge counts are unchanged.
    - *Cost:* one access query per detail load, after every existing select.

15. **`list_tasks` covers one list, one project, or a whole workspace (exactly one of `listId`, `projectId`, `workspaceId`).**
    - It returns only tasks in projects the actor can view, capped by named-agent grants.
    - Defaults:
      - Top-level tasks only, unless `includeSubtasks: true` or `parentTaskId` is given.
      - Status types OPEN and ACTIVE, with tasks without a status counted as OPEN, unless `statusIds` or `statusTypes` is given.
      - Archived tasks are left out.
      - Order: newest update first.
    - `orderBy: "position"` (board order: status order, then task order) needs `listId`.
    - Keyset cursors carry their own order kind, so a cursor can't be replayed with another order.
    - Page size default 50, max 200.
    - `assigneeId: "me"` is the token's user. `agentAssigneeId: "me"` is this session or named agent (0.11.0 `task_agent_assignee`).
    - `tags` match any of the given names. `externalRef` matches exactly. `updatedSince` is an ISO date-time.
    - *Cost:* none.

16. **Where the new concepts show.**
    - Task detail (side panel and full page): Type select, Ref (copy, edit, clear), and a "Links" section (Related, Duplicate of, Duplicates, Pull requests and links).
    - List rows and Board cards:
      - The type badge (not for `task`).
      - A ref chip (monospace, first 16 characters, full value in a tooltip).
      - Link indicators: PR count colored by the best state, linked-task count, and a "Duplicate" badge.
    - List and Board filters:
      - "Type" facet.
      - "Links" facet: "Has pull request", "Has linked tasks", "Duplicate".
      - The search box also matches the ref.
    - List view gains "Group by: Type". The create-task modal gains a Type select.
    - Not in 0.12.0: Sprint views, My Tasks, Calendar, the search palette, Agents page. Their data has `type`, so each is one badge later.
    - MCP outputs carry `type` on every task item (`list_my_tasks`, `search_tasks`, `list_tasks`, `get_task`, create and update results).
    - *Cost:* none.

17. **Activity and notifications.**
    - New activity events:
      - `type_changed` `{ from, to }`
      - `external_ref_changed` `{ from, to }`
      - `link_added` / `link_removed` `{ kind, targetTaskId, target_title, target_number }` (on `taskId` only)
      - `external_link_added` / `external_link_updated` / `external_link_removed` `{ kind, url, label }`
      - `external_ref_cleared_on_restore` `{ ref }`
    - Blocks keep `dependency_added` / `dependency_removed`.
    - Every non-web write wraps meta in `withActorSource`.
    - No new notification trigger: links, refs, tags and types notify nobody.
    - *Cost:* a trigger later is a `NOTIFICATION_TRIGGERS` entry, no migration.

18. **Copying.**
    - `duplicateTask` copies `type`. Copies get no ref, no `task_link` rows and no external links.
    - `duplicateList` copies `type`, status roles and `task_link` rows whose both ends are copied (as it already does for dependencies). External links and refs are not copied: they point at the original's PRs and keys.
    - CSV export adds "Type" (after "Priority") and "External Ref" (after "Parent Task"). Import reads an optional Type column (aliases `type`, `task type`, `issue type`, `card type`; case-insensitive; default `task`; `epic` on a subtask row is an error).
    - *Cost:* none.

19. **Migration `0046_pm_card_model`, mostly additive.** It adds two `task` columns with a CHECK, three `task` indexes (`task_list_external_ref_unique` partial unique, `task_workspace_type_idx`, `task_workspace_updated_idx`), `list_status.role` with two CHECKs, and the two new tables. The only data change is the hand-appended role backfill (Ruling 10). `task_workspace_updated_idx` backs `list_tasks` paging across a workspace. *Cost:* a short write lock on `task` while three indexes build. Self-hosted task tables are small.

20. **Base branch.**
    - Branch `feat/pm-card-model` from `main` after `v0.11.0` is tagged. Until then, branch from the tip of `feat/agents-view-and-sessions` and rebase.
    - The migration number is 0046 when 0.11.0's `0045_agents_view_and_sessions` is the last one. If another migration lands first, delete the generated SQL, snapshot and journal entry, rebase, and rerun `pnpm db:generate --name pm_card_model`. The migration test finds its file by the `_pm_card_model` suffix.
    - The MCP tool count rises by 7 from whatever the base has (32 after 0.11.0 per its plan, one more if 0.10.0's `reorder_statuses` landed). Read the base's `"tool count is N"` test and use N + 7.
    - *Cost:* none.

## Global Constraints

- Follow `CLAUDE.md` on the base branch. Task, link, tag and status logic lives in `lib/services/*` and takes an `Actor`. MCP tools and server actions only call services. A location always comes from the resource's own row (`resolveTaskContext`, `resolveListContext`, `resolveSpaceContext`), never from client ids.
- Permission checks in services only go through `lib/services/actor-access.ts` / `authorizeWithGate`. Never pass `actor.userId` to a `lib/permissions` access function.
- **Web actors run the same DB selects in the same order as before** (`test/authz-mock.ts` feeds `db.select` from an ordered queue). A new select in an existing function goes after every existing select and runs only when its new input is present (a ref, a type, a template). Exception: `landingStatusId` / `doneStatusId` replace one or two selects with one. Task 3 updates only the fixtures that queued the old two-step fallback.
- Every new value set is `text` + `check()` (Ruling 2). Constraint and index names are exactly as given in Task 1.
- IDs via `crypto.randomUUID()` (new tables). New tables have `created_at` / `updated_at` (`timestamptz`, not null, default now), and `updated_at` is set by hand on each write.
- Every mutation calls `refreshWorkspace(workspaceId, taskRevalidatePaths(ctx), { taskId })` after it writes. A link refreshes both tasks' paths when they differ.
- MCP error text reaching the model comes only from `SAFE_ERRORS` or fixed strings in `lib/mcp/server.ts`.
- Pure, client-safe modules (no `db` import): `lib/task-types.ts`, `lib/status-templates.ts`, `lib/task-links.ts`, `lib/external-ref.ts`.
- Exact copy (errors):
  - `"A subtask can't be an epic."`
  - `"Unknown task type."`
  - `"externalRef must be 1 to 200 characters, with no line breaks or control characters."`
  - `"Another task in this list already uses that external ref."`
  - `"externalRef needs a task that is in a list."`
  - `"Pass copyStatusesFrom or statusTemplate, not both."`
  - `"The roles backlog, todo and on_hold need an OPEN status."`
  - `"The roles in_progress, in_review, waiting_on_owner and blocked need an ACTIVE status."`
  - `"The roles done and cancelled need a CLOSED status."`
  - `"One or more tags don't exist. Use list_tags, or pass createMissing: true."`
  - `"Agents can't create tags. Use list_tags to find existing ones."`
  - `"Tag names are 1 to 50 characters."`
  - `"A task can't be linked to itself."`
  - `"Target task not found"`
  - `"Tasks in different workspaces can't be linked."`
  - `"Adding this dependency would create a circular reference"` (existing string, reused)
  - `"This task is already marked as a duplicate of another task. Unlink it first."`
  - `"That task is itself a duplicate. Link to the original task instead."`
  - `"A task can have at most 100 links."`
  - `"url must be an http or https URL of at most 2000 characters, with no user name or password."`
  - `"state is only for pull_request links."`
  - `"A task can have at most 50 external links."`
  - `"External link not found"`
  - `"Give exactly one of workspaceId, projectId or listId."`
  - `"orderBy position needs listId."`
  - `"Use assigneeId or unassigned, not both."`
- Exact copy (UI):
  - Type labels: `"Task"`, `"Feature"`, `"Bug"`, `"Chore"`, `"Spike"`, `"Epic"`.
  - Detail field labels: `"Type"`, `"Ref"`. Ref tooltips: `"Copy ref"`, `"Edit ref"`, `"Clear ref"`.
  - Links section:
    - Title `"Links"`. Groups `"Related"`, `"Duplicate of"`, `"Duplicates"`, `"Pull requests and links"`.
    - Buttons `"Add link"`, `"Add URL"`. Link kinds `"Relates to"`, `"Duplicate of"`.
    - External kinds `"Pull request"`, `"Branch"`, `"Commit"`, `"Link"`. PR states `"Open"`, `"Draft"`, `"Merged"`, `"Closed"`.
    - Empty `"No links yet."`. Remove tooltip `"Remove link"`. Undo toast `"Link removed"`. Hidden `"+N in projects you can't open"`.
  - Card badge `"Duplicate"`.
  - Filters:
    - `"Type"`.
    - `"Links"` with `"Has pull request"`, `"Has linked tasks"`, `"Duplicate"`.
    - Group-by option `"Type"`.
  - Status settings:
    - `"Role"`, option `"None"`.
    - Help: `"Agents and automations use the role to find the right status, for example where new tasks land (Todo) and where finished work goes (Done)."`
  - Role labels: `"Backlog"`, `"Todo"`, `"On hold"`, `"In progress"`, `"In review"`, `"Waiting on owner"`, `"Blocked"`, `"Done"`, `"Cancelled"`.
  - Statuses field label `"Statuses"`. Template labels as in Ruling 9.
- UI: only `components/ui/` primitives (Select, Popover, Input, Button, Badge, Tooltip, Dialog), daisyUI tokens (`text-base-content/60` muted, `bg-elevated` surfaces), `rounded-xl` surfaces, `rounded-md` controls. No `window.confirm`. Copy says "project", never "space". `pnpm lint:tokens` passes. US English everywhere.
- Type colors (tokens):
  - `feature` `text-success`
  - `bug` `text-error`
  - `chore` and `task` `text-base-content/60`
  - `spike` `text-info`
  - `epic` `text-primary`
- Type icons (Phosphor): `task` CheckSquare, `feature` Sparkle, `bug` Bug, `chore` Wrench, `spike` Flask, `epic` Lightning.
- Tests, typecheck, lint and build run in Docker, mounting only the worktree root, from that root:
  `docker run --rm -v "$PWD":/w -v kanbanica_node_modules:/w/node_modules -w /w node:26-bookworm-slim bash -c 'npm i -g pnpm@12.15.0 >/dev/null 2>&1 && pnpm install --frozen-lockfile >/dev/null && <CMD>'`
  "Run in Docker: `<CMD>`" below means that command. For `pnpm build` add `-e DATABASE_URL=postgresql://build:build@localhost:5432/build -e APP_SECRET=build-time-placeholder-value-000000000000 -e NEXT_TELEMETRY_DISABLED=1` before the image name. `pnpm db:generate` needs no database.
- `pnpm lint` is advisory. For touched files, `pnpm exec biome check <files>` reports no new findings.
- Commits end with the attribution line from the session's system reminder. The PR targets `main`.

## Review Focus

1. **Two `create_task` calls with the same `externalRef` at the same moment** (an agent retry after a timeout). Expected: one task exists, the second call returns it with `created: false`, and no task number is burned. Test: Task 3, `task-service-write.test.ts` "a ref found inside the transaction rolls back and returns the existing task" and "a unique violation on the ref index returns the existing task".
2. **A link to, or a link from, a task in a private project the caller can't open.** Expected: `link_tasks` answers "Target task not found". `get_task` on the other end omits it and counts it in `hiddenCount`. Tests: Task 4, `task-link-service.test.ts` "an invisible target reads Target task not found" and "loadTaskLinks hides targets outside the viewer's projects and counts them".
3. **Restoring from the Trash a task whose ref was reused, or two trashed tasks with one ref restored together.** Expected: the restore succeeds, the restored task's ref is cleared, and an `external_ref_cleared_on_restore` row is written. Test: Task 3, `lib/trash.test.ts` "restore clears a ref that a live task holds" and "two restored tasks with one ref keep it on the smaller id".
4. **A person changes a status's type on the web while it has a role.** Expected: the role is cleared and the save succeeds, never a database CHECK error. Test: Task 2, `status-service.test.ts` "a type change clears a role that no longer fits".
5. **`list_tasks` with a named agent's token and a `listId` in a project outside its grants, or `workspaceId` with mixed grants.** Expected: "List not found" for the list. Workspace results only from granted projects. Test: Task 5, `task-list-service.test.ts` "a named agent never sees ungranted projects".

---

## Order and parallelism

| Task | Title | Depends on | Runs in parallel with | UI |
|------|-------|------------|-----------------------|----|
| 1 | Schema, migration 0046, pure constants, landing/done helpers, cursor kinds, activity events | base branch | none (first) | |
| 2 | Status roles and templates (services, web actions, list duplication) | 1 | 3, 4, 5 | |
| 3 | Task model in services: type, ref, subtask status, landing, done role, moves, restore, CSV | 1 | 2, 4, 5 | |
| 4 | Tag and link services, web link actions, links in task detail data | 1 | 2, 3, 5 | |
| 5 | `list_tasks` service | 1 | 2, 3, 4 | |
| 6 | MCP tools | 2, 3, 4, 5 | 9 | |
| 7 | Type and ref on task views, Type filter, group by Type | 3 | 6, 9 | UI |
| 8 | Links on task views, link indicators, Links filter | 4, 7 (same files) | 6, 9 | UI |
| 9 | Templates and roles UI (create project, create list, status settings) | 2 | 6, 7, 8 | UI |
| 10 | Docs and CLAUDE.md block | 6 | 7, 8, 9 | |
| 11 | Release 0.12.0 | all | none (last) | |

File sets:
- Task 2 owns `lib/services/status-service.ts`, `lib/services/project-create-service.ts`, `app/actions/list.ts`, `app/actions/space.ts`.
- Task 3 owns `lib/services/task-service.ts` (except the tail of `loadTaskDetail`), `lib/services/task-context.ts`, `app/actions/task.ts`, `lib/trash.ts`, `lib/import-export/*`.
- Task 4 owns `lib/services/tag-service.ts`, `lib/services/task-link-service.ts`, `app/actions/task-link.ts`, `app/actions/task-dependency.ts`. It edits only the final block of `loadTaskDetail`; rebase on Task 3 if both are open.
- Task 5 owns `lib/services/task-list-service.ts`.
- Task 6 owns `lib/mcp/server.ts` and `lib/mcp/server.test.ts`.
- Tasks 7 and 8 both edit the List page loader, `list-view.tsx`, `board-view.tsx`, `task-list-row.tsx`, `lib/filters/task-filter.ts`, `task-detail-panel.tsx` and `task-detail-page.tsx`, so they run in order.
- Task 9 owns `components/workspace/create-space-modal.tsx`, `components/list/create-list-modal.tsx`, `components/list/list-statuses-settings.tsx` and their callers.

One PR, `feat/pm-card-model`.

---

### Task 1: Schema, migration 0046, pure constants, landing/done helpers, cursor kinds, activity events

**Files:**
- Modify: `db/schema/task.ts` (columns, checks, indexes, tables `taskLink`, `taskExternalLink`), `db/schema/list.ts` (`role`, checks), `db/schema/index.ts` (exports if not automatic)
- Generate: `db/migrations/0046_pm_card_model.sql` + `meta/0046_snapshot.json` + journal entry; append the backfill by hand
- Create: `db/migrations/pm-card-model-migration.test.ts`
- Create: `lib/task-types.ts`, `lib/status-templates.ts`, `lib/task-links.ts`, `lib/external-ref.ts` (pure) with a `*.test.ts` each
- Create: `lib/status-landing.ts`, `lib/status-landing.test.ts`
- Modify: `lib/services/status-service.ts` (re-export the moved types and seeds; `statusRowsFor` writes `role`), `lib/services/status-service.test.ts` and `lib/services/project-create-service.test.ts` (row fixtures gain `role`)
- Modify: `lib/services/cursor.ts` (kinds `tags`, `tasks_updated`, `tasks_created`, `tasks_position`)
- Modify: `lib/activity-log.ts` (event union), `lib/activity-descriptions.ts`, `lib/activity-descriptions.test.ts`

**Interfaces (Produces):**
- `task` gains:
  - `type: text("type").$type<TaskType>().notNull().default("task")`
  - `externalRef: text("external_ref")`
  - `check("task_type_check", sql\`${t.type} in ('task','feature','bug','chore','spike','epic')\`)`
  - `uniqueIndex("task_list_external_ref_unique").on(t.listId, t.externalRef).where(sql\`${t.externalRef} is not null and ${t.deletedAt} is null\`)`
  - `index("task_workspace_type_idx").on(t.workspaceId, t.type)`
  - `index("task_workspace_updated_idx").on(t.workspaceId, t.updatedAt, t.id)`
- `listStatus` gains:
  - `role: text("role").$type<StatusRole>()` (nullable)
  - `check("list_status_role_check", role is null or role in (the 9 values))`
  - `check("list_status_role_type_check", role is null or (role in ('backlog','todo','on_hold') and type = 'OPEN') or (role in ('in_progress','in_review','waiting_on_owner','blocked') and type = 'ACTIVE') or (role in ('done','cancelled') and type = 'CLOSED'))`
- `taskLink` / `task_link`:
  - Columns:
    - `id` text PK
    - `workspaceId` FK `workspace.id` cascade
    - `taskId` FK `task.id` cascade
    - `targetTaskId` `target_task_id` FK `task.id` cascade
    - `kind` text not null (`"relates_to" | "duplicate_of"`)
    - `createdBy` `created_by` text not null
    - `createdByAgentId` `created_by_agent_id` text nullable, no FK
    - `createdAt`, `updatedAt`
  - Constraints and indexes:
    - `unique("task_link_unique").on(taskId, targetTaskId, kind)`
    - `uniqueIndex("task_link_one_duplicate_of").on(taskId).where(kind = 'duplicate_of')`
    - `index("task_link_target_idx").on(targetTaskId)`
    - `check("task_link_kind_check", kind in ('relates_to','duplicate_of'))`
    - `check("task_link_not_self", task_id <> target_task_id)`
- `taskExternalLink` / `task_external_link`:
  - Columns:
    - `id` text PK
    - `workspaceId` FK cascade
    - `taskId` FK `task.id` cascade
    - `kind` text not null
    - `url` text not null
    - `title` text nullable
    - `state` text nullable
    - `provider` text nullable (`"github" | "gitlab"`)
    - `createdBy` text not null
    - `createdByAgentId` text nullable
    - `createdAt`, `updatedAt`
  - Constraints:
    - `unique("task_external_link_task_url_unique").on(taskId, url)`
    - `check("task_external_link_kind_check", kind in ('pull_request','branch','commit','url'))`
    - `check("task_external_link_state_check", state is null or (kind = 'pull_request' and state in ('open','draft','merged','closed')))`
- Hand-appended backfill, after the generated statements:
  ```sql
  UPDATE "list_status" SET "role" = 'todo' WHERE "role" IS NULL AND "name" = 'Todo' AND "type" = 'OPEN';
  UPDATE "list_status" SET "role" = 'in_progress' WHERE "role" IS NULL AND "name" = 'In Progress' AND "type" = 'ACTIVE';
  UPDATE "list_status" SET "role" = 'in_review' WHERE "role" IS NULL AND "name" = 'Review' AND "type" = 'ACTIVE';
  UPDATE "list_status" SET "role" = 'done' WHERE "role" IS NULL AND "name" = 'Done' AND "type" = 'CLOSED';
  ```
- `lib/task-types.ts`:
  ```ts
  export const TASK_TYPES = ["task", "feature", "bug", "chore", "spike", "epic"] as const;
  export type TaskType = (typeof TASK_TYPES)[number];
  export const DEFAULT_TASK_TYPE: TaskType = "task";
  export const TASK_TYPE_LABELS: Record<TaskType, string>; // "Task", "Feature", "Bug", "Chore", "Spike", "Epic"
  export function isTaskType(value: unknown): value is TaskType;
  export const EPIC_SUBTASK_ERROR = "A subtask can't be an epic.";
  export const INVALID_TYPE_ERROR = "Unknown task type.";
  ```
- `lib/status-templates.ts` (`StatusType`, `DashboardCategory`, `StatusSeed` move here; `status-service.ts` re-exports them):
  ```ts
  export const STATUS_ROLES = ["backlog", "todo", "on_hold", "in_progress", "in_review", "waiting_on_owner", "blocked", "done", "cancelled"] as const;
  export type StatusRole = (typeof STATUS_ROLES)[number];
  export const ROLE_STATUS_TYPE: Record<StatusRole, StatusType>;
  export const STATUS_ROLE_LABELS: Record<StatusRole, string>;            // Global Constraints copy
  export const ROLE_TYPE_ERRORS: Record<StatusType, string>;              // the three role errors
  export function roleFitsType(role: StatusRole, type: StatusType): boolean;
  export type StatusSeed = { name: string; color: string; type: StatusType; dashboardCategory: DashboardCategory; orderIndex: number; role: StatusRole | null };
  export const STATUS_TEMPLATE_IDS = ["default", "full_workflow"] as const;
  export type StatusTemplateId = (typeof STATUS_TEMPLATE_IDS)[number];
  export const DEFAULT_STATUSES: readonly StatusSeed[];       // today's four, roles todo/in_progress/in_review/done
  export const FULL_WORKFLOW_STATUSES: readonly StatusSeed[]; // the owner's nine, orderIndex 1000..9000, roles per Ruling 9
  export const STATUS_TEMPLATES: Record<StatusTemplateId, { label: string; seeds: readonly StatusSeed[] }>;
  export const TEMPLATE_AND_COPY_ERROR = "Pass copyStatusesFrom or statusTemplate, not both.";
  ```
- `lib/external-ref.ts`:
  ```ts
  export const EXTERNAL_REF_MAX_LENGTH = 200;
  export const EXTERNAL_REF_INVALID_ERROR: string; // Global Constraints copy
  export const EXTERNAL_REF_TAKEN_ERROR: string;
  export const EXTERNAL_REF_NEEDS_LIST_ERROR: string;
  export function normalizeExternalRef(raw: string): string | null; // trimmed, or null when empty, over 200 or holding a char < U+0020 or U+007F
  ```
- `lib/task-links.ts`:
  ```ts
  export const LINK_TYPES = ["blocks", "blocked_by", "relates_to", "duplicate_of"] as const; export type LinkType;
  export const TASK_LINK_KINDS = ["relates_to", "duplicate_of"] as const; export type TaskLinkKind;
  export const EXTERNAL_LINK_KINDS = ["pull_request", "branch", "commit", "url"] as const; export type ExternalLinkKind;
  export const PR_STATES = ["open", "draft", "merged", "closed"] as const; export type PrState;
  export const MAX_TASK_LINKS_PER_TASK = 100;
  export const MAX_EXTERNAL_LINKS_PER_TASK = 50;
  export const EXTERNAL_URL_MAX_LENGTH = 2000;
  export type ParsedExternalUrl = { url: string; kind: ExternalLinkKind; provider: "github" | "gitlab" | null; label: string };
  export function parseExternalUrl(raw: string): ParsedExternalUrl | null; // Ruling 12; url = new URL(raw.trim()).toString()
  export function externalLinkLabel(url: string, kind: ExternalLinkKind): string;
  // plus every link error string from Global Constraints as named constants:
  // LINK_SELF_ERROR, LINK_TARGET_NOT_FOUND, LINK_CROSS_WORKSPACE_ERROR, LINK_CYCLE_ERROR,
  // DUPLICATE_ALREADY_ERROR, DUPLICATE_CHAIN_ERROR, LINK_LIMIT_ERROR, EXTERNAL_URL_ERROR,
  // PR_STATE_KIND_ERROR, EXTERNAL_LINK_LIMIT_ERROR, EXTERNAL_LINK_NOT_FOUND
  ```
- `lib/status-landing.ts` (server):
  ```ts
  type StatusDb = Pick<typeof db, "select">;
  export function landingStatusId(database: StatusDb, listId: string): Promise<string | null>;
  // one select: order by case when role = 'todo' then 0 when type = 'OPEN' then 1 else 2 end, order_index, id; limit 1
  export function doneStatusId(database: StatusDb, listId: string): Promise<string | null>;
  // one select where type = 'CLOSED': order by case when role = 'done' then 0 else 1 end, order_index, id; limit 1
  ```
- `cursor.ts` shapes:
  - `tags: { n: string(max 500), i }`
  - `tasks_updated: { u: instantString, id }`
  - `tasks_created: { c: instantString, id }`
  - `tasks_position: { s: sortInt, o: sortInt, id }`
- `ActivityEventType` gains:
  - `type_changed`
  - `external_ref_changed`
  - `external_ref_cleared_on_restore`
  - `link_added`, `link_removed`
  - `external_link_added`, `external_link_updated`, `external_link_removed`
- `describeEvent` texts:
  - "changed the type from Bug to Feature"
  - "set the ref to plan.md#T3", "changed the ref from A to B", "cleared the ref"
  - "cleared the ref plan.md#T3 when restoring (another task uses it)"
  - "linked #12 Fix login (relates to)", "marked this as a duplicate of #12 Fix login"
  - "removed the link to #12 Fix login"
  - "added a pull request owner/repo#7", "updated the link owner/repo#7", "removed the link owner/repo#7"

- [ ] **Step 1: Write the failing tests.**
  - Migration test (journal entry `tag.endsWith("_pm_card_model")`):
    - `"adds task.type with default task and its check"`.
    - `"adds task.external_ref and the partial unique index on list and ref"`: the SQL holds `WHERE "task"."external_ref" is not null and "task"."deleted_at" is null`.
    - `"adds list_status.role with both checks"`.
    - `"creates task_link and task_external_link with cascading FKs and no FK on created_by_agent_id"`.
    - `"backfills exactly four role updates"`: four `UPDATE "list_status"` statements, each with its name and type, and no other `UPDATE` / `DELETE`.
    - `"is otherwise additive"`: no `DROP`.
  - `task-types.test.ts`: `isTaskType("bug")` true, `isTaskType("Bug")` false, labels for all six.
  - `status-templates.test.ts`:
    - `"full_workflow is the owner's nine statuses in order"`: deep-equals the table (names, types, colors, categories, `orderIndex` 1000 to 9000, roles).
    - `"every seed's role fits its type"`.
    - `"default keeps today's four names and colors and adds roles"`.
  - `external-ref.test.ts`:
    - `"trims"`.
    - `"rejects empty, 201 characters, a newline, a tab and U+007F"`.
    - `"accepts 200 characters and unicode letters"`.
  - `task-links.test.ts` `parseExternalUrl`:
    - GitHub PR `https://github.com/o/r/pull/12` → `pull_request`, label `o/r#12`.
    - Commit → `commit`, label `o/r@abc1234`.
    - `tree/feat/x` → `branch`, label `o/r:feat/x`.
    - GitLab MR → `pull_request`, label `group/proj!7`.
    - `https://example.com/a` → `url`.
    - Refuses `javascript:alert(1)`, `ftp://x`, `https://u:p@github.com/o/r`, 2001 characters.
  - `status-landing.test.ts` (db select spy):
    - `"landing orders todo role first, then OPEN, in one select"`.
    - `"done orders done role first among CLOSED, in one select"`.
    - `"returns null for a list with no statuses"`.
  - `activity-descriptions.test.ts`: one assertion per new event text above.
- [ ] **Step 2: Run to see them fail.** Run in Docker: `pnpm vitest run db/migrations/pm-card-model-migration.test.ts lib/task-types.test.ts lib/status-templates.test.ts lib/external-ref.test.ts lib/task-links.test.ts lib/status-landing.test.ts lib/activity-descriptions.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement the schema, then generate.** Run in Docker: `pnpm db:generate --name pm_card_model`. Expected: `0046_pm_card_model.sql`, journal idx 46. Append the four `UPDATE` statements (each followed by `--> statement-breakpoint`). Read the SQL against Ruling 19.
- [ ] **Step 4: Implement** the pure modules, helpers, cursor kinds, event types and descriptions. Move `StatusSeed`, `DEFAULT_STATUSES` and the type aliases into `lib/status-templates.ts`. Re-export them from `status-service.ts` so no import changes elsewhere, and update seed fixtures in the two service tests to include `role`.
- [ ] **Step 5: Run.** Run in Docker: `pnpm vitest run db/migrations lib && pnpm typecheck && pnpm test`. Expected: PASS.
- [ ] **Step 6: Commit** `feat(tasks): schema and migration 0046 for card type, refs, links and status roles`.

**Acceptance:** the migration applies to a 0.11.0 database. Existing default statuses get roles. Nothing else behaves differently yet, except that new lists' statuses carry roles.

---

### Task 2: Status roles and templates (services, web actions, list duplication)

**Files:**
- Modify: `lib/services/status-service.ts`, `lib/services/status-service.test.ts`
- Modify: `lib/services/project-create-service.ts`, `lib/services/project-create-service.test.ts`
- Modify: `app/actions/list.ts` (`createList`, `createListStatus`, `updateListStatus`, `duplicateList`), `app/actions/list-scope.test.ts` (must pass unchanged), `app/actions/list-duplicate.test.ts` (create if missing)
- Modify: `app/actions/space.ts` (`createSpace`), `app/actions/space-create.test.ts`

**Interfaces:**
- Consumes: Task 1 (`StatusRole`, `roleFitsType`, `ROLE_TYPE_ERRORS`, `STATUS_TEMPLATES`, `TEMPLATE_AND_COPY_ERROR`, `list_status.role`, `task_link`).
- Produces:
  - `StatusView` = `StatusSeed & { id }`, so `role` is included everywhere statuses are returned (`listStatuses`, `createStatus`, `updateStatus`, `createProject`, `createList`).
  - `createStatus(actor, listId, input: { name; color; type; dashboardCategory?; role?: StatusRole | null })`. A role that doesn't fit the type returns `{ error: ROLE_TYPE_ERRORS[type] }` before any write.
  - `updateStatus(actor, statusId, patch: { name?; color?; type?; dashboardCategory?; role?: StatusRole | null })` → `{ ok: true; status: StatusView; listId; roleCleared: boolean }`.
    - The resulting type is `patch.type ?? current type`.
    - When `patch.role` is given and doesn't fit the resulting type: `ROLE_TYPE_ERRORS[resultingType]`.
    - When `patch.role` is absent and the current role doesn't fit the resulting type: write `role = null` and return `roleCleared: true`.
    - The current role is read in the existing locked `currentStatusType` select, extended to `{ type, role }`. No new select.
  - `statusSeedsFromProject` copies `role`.
  - `CreateProjectInput.statusTemplate?: StatusTemplateId | null`. Both given → `TEMPLATE_AND_COPY_ERROR`, before any query. Seeds = copied ?? `STATUS_TEMPLATES[statusTemplate ?? "default"].seeds`.
  - `createList(actor, projectId, input: CreateListInput & { statusTemplate?: StatusTemplateId | null; copyStatusesFrom?: string | null })`.
    - Both given → `TEMPLATE_AND_COPY_ERROR`.
    - `copyStatusesFrom` → `statusSeedsFromProject(actor, ctx.workspaceId, id)`, run after the authorization and `nextListOrderIndex`, only when given.
  - Web actions:
    - `createList(_ws, spaceId, data: { name; color?; description?; statusTemplate?: StatusTemplateId; copyStatusesFrom?: string })`.
    - `createSpace(..., data)` gains `statusTemplate?: StatusTemplateId | null`.
    - `createListStatus(..., data)` and `updateListStatus(..., data)` gain `role?: StatusRole | null`. `updateListStatus` returns `{ ok: true; roleCleared: boolean }`.
  - `duplicateList`: the status copy includes `role`. The task copy includes `type` and sets `externalRef: null`. After the dependency copy, copy `task_link` rows whose `taskId` and `targetTaskId` are both in the copied set, remapped to the new ids (normalize `relates_to` again with the new ids), with `createdBy` = the duplicating user. External links are not copied.

- [ ] **Step 1: Write the failing tests.**
  - `status-service.test.ts`:
    - `"createStatus stores a fitting role"`.
    - `"createStatus refuses done on an OPEN status with the OPEN-type message"`.
    - `"a type change clears a role that no longer fits"`: ACTIVE `in_review` → CLOSED; the update sets `role: null`, `roleCleared: true`.
    - `"a type change keeps a role that still fits"`.
    - `"an explicit role that doesn't fit the new type is refused"`.
    - `"role null clears it"`.
    - `"listStatuses returns role"`.
    - `"statusSeedsFromProject copies roles"`.
  - `project-create-service.test.ts`:
    - `"full_workflow writes the nine seeds with roles"`.
    - `"default writes four seeds with roles"`.
    - `"statusTemplate and copyStatusesFrom together are refused before any query"`.
    - `"createList applies a template"`.
    - `"createList copies statuses from a visible project"`.
    - `"createList refuses an invisible copy source with COPY_SOURCE_NOT_FOUND"`.
  - `space-create.test.ts`: `"createSpace passes statusTemplate through"`.
  - `list-duplicate.test.ts`:
    - `"duplicateList copies roles and task types"`.
    - `"copies task_link rows between copied tasks only"`.
    - `"copies carry no externalRef"`.
- [ ] **Step 2: Run to see them fail.** Run in Docker: `pnpm vitest run lib/services/status-service.test.ts lib/services/project-create-service.test.ts app/actions/space-create.test.ts app/actions/list-duplicate.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** to the interfaces above.
- [ ] **Step 4: Run.** Run in Docker: `pnpm vitest run lib/services app/actions && pnpm typecheck && pnpm test`. Expected: PASS, with `app/actions/list-scope.test.ts` and `space-scope.test.ts` unchanged.
- [ ] **Step 5: Commit** `feat(statuses): status roles and the full workflow template`.

**Acceptance:** a project or list created with `full_workflow` has the owner's nine statuses with roles. Roles survive copying and duplication. A type change never leaves a mismatched role.

---

### Task 3: Task model in services (type, ref, subtask status, landing, done role, moves, restore, CSV)

**Files:**
- Modify: `lib/services/task-service.ts`, `lib/services/task-service-write.test.ts`, `lib/services/task-service.test.ts`
- Modify: `lib/services/task-context.ts` (`TaskContext.externalRef`, same select), `lib/services/task-context.test.ts`
- Modify: `app/actions/task.ts` (`createTask` / `updateTask` data types, `createSubtask` passthrough, `moveTask`, `bulkMoveTasks`, `duplicateTask`), `app/actions/task-scope.test.ts` and `app/actions/task-bulk-scope.test.ts` (must pass unchanged), `app/actions/task-move-ref.test.ts` (create)
- Modify: `lib/trash.ts`, `lib/trash.test.ts`
- Modify: `lib/import-export/export-tasks.ts`, `column-mapping.ts`, `validate-row.ts`, `bulk-import-tasks.ts`, `csv-template.ts` and their tests

**Interfaces:**
- Consumes: Task 1 (`TaskType`, `isTaskType`, `EPIC_SUBTASK_ERROR`, `INVALID_TYPE_ERROR`, `normalizeExternalRef`, the ref errors, `landingStatusId`, `doneStatusId`, the new events).
- Produces (`task-service.ts`):
  ```ts
  export type CreateTaskInput = { /* existing */ type?: TaskType; externalRef?: string | null };
  export type CreateSubtaskInput = { /* existing */ statusId?: string; type?: TaskType; externalRef?: string | null; tagIds?: string[] };
  export type CreateResult = { taskId: string; created: boolean } | { error: string; code?: string };
  export type UpdateTaskPatch = { /* existing */ type?: TaskType; externalRef?: string | null };
  export function findTaskIdByRef(database: Pick<typeof db, "select">, listId: string, ref: string): Promise<{ id: string; isArchived: boolean } | null>;
  export function isExternalRefConflict(error: unknown): boolean; // Postgres 23505 on constraint task_list_external_ref_unique
  // TaskCard gains: type: TaskType; externalRef: string | null; archived: boolean
  // MyTask gains: type: TaskType
  // SearchTaskResult gains: type: TaskType; externalRef: string | null
  // listTaskStatuses rows gain: role: StatusRole | null
  ```
  - Validation, before any write, for every actor:
    - `type` must satisfy `isTaskType`, else `INVALID_TYPE_ERROR`.
    - A subtask (`createSubtask`, or `updateTask` on a task with `parentTaskId`) with `type: "epic"` → `EPIC_SUBTASK_ERROR`.
    - `externalRef` → `normalizeExternalRef`, null → `EXTERNAL_REF_INVALID_ERROR`.
    - No list → `EXTERNAL_REF_NEEDS_LIST_ERROR`.
  - `createTask` / `createSubtask` with a ref, after the access, list and status checks:
    - `findTaskIdByRef` outside the transaction. Found → `{ taskId, created: false }`.
    - Inside the transaction, right after `requireTaskCapacity`, the same lookup on `tx`. Found → throw an `ExistingRefFound` sentinel (module-private class carrying the id), caught outside the transaction → `{ taskId, created: false }`. The rollback undoes the task-number reservation.
    - On `isExternalRefConflict(error)` from the insert: re-run `findTaskIdByRef` → `{ taskId, created: false }`.
    - Every new task returns `created: true`.
    - A `created: false` result writes no activity row, sends no notification and adds no 0.11.0 self-assignment.
  - `createSubtask` with `statusId`:
    - Must be a status of the subtask's list (the parent's `listId`), else `"Status not found"`.
    - A listless parent with a `statusId` → `"Status not found"`.
    - Without `statusId` → `landingStatusId`.
    - `tagIds` validated like `createTask` (workspace tags only) and inserted in the same transaction.
  - `createTask` / `createSubtask` without `statusId` use `landingStatusId(db, listId)`. Null → `"List has no statuses"`. The old `defaultStatusId` is removed. Fixtures that queued its two-step fallback get one row.
  - `updateTask`:
    - The existing `existing` select also reads `type`, `externalRef`, `parentTaskId` and `listId` (same query).
    - A changed `type` → `type_changed` `{ from, to }`.
    - A changed `externalRef`: when non-null, a conflict lookup (after the existing selects) excluding this task → `EXTERNAL_REF_TAKEN_ERROR`. Write it, then log `external_ref_changed` `{ from, to }`.
    - `isExternalRefConflict` on the update → `EXTERNAL_REF_TAKEN_ERROR`.
    - Non-web actors wrap meta in `withActorSource`.
  - `completeTask` uses `doneStatusId(db, ctx.listId)`.
  - `queryTaskSearch`'s text match adds `OR ${task.externalRef} ILIKE ${q}` and selects `type`, `externalRef`. `listMyTasks` selects `type`. `getTaskCard` selects `type`, `externalRef`, `isArchived`.
- `TaskContext` gains `externalRef: string | null` from the existing `resolveTaskContext` select.
- `app/actions/task.ts`:
  - `createTask` data gains `type?: TaskType`, `externalRef?: string | null`. `updateTask` data gains `type?: TaskType`, `externalRef?: string | null`. The return types stay compatible (`{ taskId }` gains `created`).
  - `moveTask`: when `ctx.externalRef` is set, select a live task with that ref in `targetListId` (after every existing select). Found → `{ error: EXTERNAL_REF_TAKEN_ERROR }`. Both `firstOpen` fallbacks become `landingStatusId(db, targetListId)` (null → the existing "Target list has no statuses").
  - `bulkMoveTasks`: read `externalRef` in its existing task select. If any moved task has a ref, one select for live tasks in the target list whose ref is in that set (excluding the moved tasks). Any hit refuses the whole batch with `EXTERNAL_REF_TAKEN_ERROR`. Replace the "first OPEN" fallback with `landingStatusId`.
  - `duplicateTask`: copy `type` on the task and its subtasks; `externalRef: null`.
- `lib/trash.ts` `restoreTasks(tx, taskIds)`:
  - First statement: clear clashing refs and return what was cleared, as `{ id, ref }[]`.
    ```sql
    WITH clash AS (SELECT t.id, t.external_ref AS ref FROM task t
      WHERE (t.id = ANY($ids) OR t.deleted_with_parent_id = ANY($ids))
      AND t.deleted_at IS NOT NULL AND t.external_ref IS NOT NULL
      AND EXISTS (SELECT 1 FROM task o WHERE o.list_id = t.list_id AND o.external_ref = t.external_ref AND o.id <> t.id
                  AND (o.deleted_at IS NULL OR ((o.id = ANY($ids) OR o.deleted_with_parent_id = ANY($ids)) AND o.id < t.id)))
        FOR UPDATE) UPDATE task SET external_ref = NULL, updated_at = now() FROM clash WHERE task.id = clash.id RETURNING clash.id, clash.ref
    ```
  - For each cleared row, write `external_ref_cleared_on_restore` `{ ref }` with the restoring user (`writeActivityLogBulk` after the transaction, from the returned list). `restoreTasks` returns `{ restored: string[]; clearedRefs: { id: string; ref: string }[] }`. Update its one caller (`app/actions/trash.ts`) to read `.restored`.
- CSV:
  - `EXPORT_BASE_COLUMNS` inserts `"Type"` after `"Priority"` and `"External Ref"` after `"Parent Task"`.
  - Import mapping key `type` (aliases `type`, `task type`, `issue type`, `card type`).
  - `validateImportRow`: blank → `task`. A case-insensitive match of `TASK_TYPES` → that value. Otherwise ``Type "<raw>" is invalid. Valid values: task, feature, bug, chore, spike, epic``. `epic` on a row with a parent → `EPIC_SUBTASK_ERROR`.
  - `bulkImportTasks` writes `type`. The CSV template gains a Type column.

- [ ] **Step 1: Write the failing tests.**
  - `task-service-write.test.ts`:
    - `"createTask stores type and externalRef"`.
    - `"a repeated ref returns the existing task with created false and writes nothing"`: no insert, no activity, no notification call.
    - `"a ref found inside the transaction rolls back and returns the existing task"`: the sentinel path; the `requireTaskCapacity` mock sees the rollback.
    - `"a unique violation on the ref index returns the existing task"`.
    - `"an invalid ref is refused before any write"`: newline; 201 characters.
    - `"a ref without a list is refused"`.
    - `"a session's repeated create does not self-assign"`.
    - `"createSubtask uses the given status of the parent's list"`.
    - `"createSubtask refuses a status of another list"`.
    - `"createSubtask with an epic type is refused"`.
    - `"without statusId a new task lands on the todo role, not Plans"`: the landing select is ordered by role first.
    - `"updateTask logs type_changed and external_ref_changed"`.
    - `"updateTask refuses a ref another task in the list holds"`.
    - `"updateTask makes no ref lookup when externalRef is absent"`: web select count unchanged.
    - `"completeTask prefers the done role over an earlier CLOSED status"`.
  - `task-service.test.ts`:
    - `"search matches the external ref and returns type"`.
    - `"listMyTasks returns type"`.
    - `"getTaskCard returns type, externalRef and archived"`.
    - `"listTaskStatuses returns role"`.
  - `task-move-ref.test.ts`:
    - `"moveTask refuses a target list where the ref is taken"`.
    - `"moveTask without a ref makes no extra select"`.
    - `"bulkMoveTasks refuses the whole batch on one clash"`.
    - `"the fallback status uses landingStatusId"`.
  - `lib/trash.test.ts`:
    - `"restore clears a ref that a live task holds"`.
    - `"two restored tasks with one ref keep it on the smaller id"`.
    - `"restore without clashes clears nothing"`.
  - Import/export tests:
    - `"export has Type after Priority and External Ref after Parent Task"`.
    - `"import maps a Type column case-insensitively"`.
    - `"an unknown type is a row error with the valid list"`.
    - `"epic on a subtask row is a row error"`.
- [ ] **Step 2: Run to see them fail.** Run in Docker: `pnpm vitest run lib/services/task-service-write.test.ts lib/services/task-service.test.ts app/actions/task-move-ref.test.ts lib/trash.test.ts lib/import-export`. Expected: FAIL.
- [ ] **Step 3: Implement** to the interfaces above.
- [ ] **Step 4: Run.** Run in Docker: `pnpm vitest run lib app && pnpm typecheck && pnpm test`. Expected: PASS, with `task-scope.test.ts`, `task-bulk-scope.test.ts` and `sprint-scope.test.ts` unchanged.
- [ ] **Step 5: Commit** `feat(tasks): card type, external refs and subtask status`.

**Acceptance:** a retried create with the same ref never makes a second card. New tasks land on Todo in a full-workflow list. Refs stay unique through moves, restores and copies.

---

### Task 4: Tag and link services, web link actions, links in task detail data

**Files:**
- Create: `lib/services/tag-service.ts`, `lib/services/tag-service.test.ts`
- Create: `lib/services/task-link-service.ts`, `lib/services/task-link-service.test.ts`
- Create: `app/actions/task-link.ts`, `app/actions/task-link-scope.test.ts`
- Modify: `app/actions/task-dependency.ts` (import `wouldCreateCycle` from the service; nothing else), `app/actions/task-dependency-scope.test.ts` (must pass unchanged)
- Modify: `lib/services/task-service.ts` (the final block of `loadTaskDetail` only)

**Interfaces:**
- Consumes: Task 1 (tables, `lib/task-links.ts`, cursor kind `tags`, events); `resolveTaskContext`, `actorRequireEditAccess`, `actorCanAccessSpace`, `actorAccessibleSpaceIds`, `actorCanUseWorkspace`, `withActorSource`, `actorAgentId`, `findOrCreateTagsByNames`.
- Produces (`tag-service.ts`):
  ```ts
  export const TAGS_NOT_FOUND_ERROR: string; export const AGENT_TAG_CREATE_ERROR: string; export const TAG_NAME_ERROR: string;
  export type TagView = { id: string; name: string; color: string };
  export function listTags(actor: Actor, opts: { workspaceId: string; query?: string; limit?: number; cursor?: string }): Promise<{ ok: true; items: TagView[]; nextCursor: string | null } | TaskServiceError>;
  export function resolveTagIds(actor: Actor, workspaceId: string, names: string[], opts: { createMissing: boolean }): Promise<{ ok: true; ids: string[] } | TaskServiceError>;
  export function setTaskTags(actor: Actor, taskId: string, input: { add?: string[]; remove?: string[]; createMissing?: boolean }): Promise<{ ok: true; tags: TagView[]; changed: boolean } | TaskServiceError>;
  ```
  - `listTags`:
    - `actorCanUseWorkspace`, else `"Workspace not found"`.
    - Order `lower(name)`, `id`. `query` is a case-insensitive substring. Cursor kind `tags`. Default 100, max 200.
  - `resolveTagIds`:
    - Names are trimmed. 1 to 50 characters, else `TAG_NAME_ERROR`.
    - Matching is case-insensitive within the workspace.
    - Missing names: `createMissing` false → `TAGS_NOT_FOUND_ERROR`; `actor.agent` → `AGENT_TAG_CREATE_ERROR`; otherwise `findOrCreateTagsByNames`.
  - `setTaskTags`:
    - Read-only → `READ_ONLY_ERROR`. Then `resolveTaskContext`, then Edit.
    - Resolve `add` (with `createMissing`) and `remove` (never creates; unknown names are ignored).
    - Insert `onConflictDoNothing().returning()` and delete `.returning()`.
    - One `tag_added` / `tag_removed` per changed tag, with `withActorSource(actor, { tagName })`.
    - Refresh when changed. Return the task's tags after the change.
- Produces (`task-link-service.ts`):
  ```ts
  export function wouldCreateCycle(taskId: string, dependsOnTaskId: string): Promise<boolean>; // moved verbatim from the action
  export type TaskLinkRef = { taskId: string; seqNumber: number; title: string; status: { name: string; color: string; type: string } | null; projectId: string; projectName: string };
  export type TaskLinksView = { blockedBy: TaskLinkRef[]; blocks: TaskLinkRef[]; relatesTo: TaskLinkRef[]; duplicateOf: TaskLinkRef | null; duplicates: TaskLinkRef[]; hiddenCount: number };
  export type ExternalLinkView = { id: string; kind: ExternalLinkKind; url: string; title: string | null; state: PrState | null; provider: "github" | "gitlab" | null; label: string; createdAt: string };
  export type LinkSummary = { pullRequests: number; prState: PrState | null; linkedTasks: number; duplicateOfNumber: number | null };
  export function linkTasks(actor: Actor, input: { taskId: string; targetTaskId: string; type: LinkType }): Promise<{ ok: true; changed: boolean } | TaskServiceError>;
  export function unlinkTasks(actor: Actor, input: { taskId: string; targetTaskId: string; type: LinkType }): Promise<{ ok: true; changed: boolean } | TaskServiceError>;
  export function addExternalLink(actor: Actor, taskId: string, input: { url: string; kind?: ExternalLinkKind; title?: string | null; state?: PrState | null }): Promise<{ ok: true; created: boolean; link: ExternalLinkView } | TaskServiceError>;
  export function updateExternalLink(actor: Actor, linkId: string, patch: { title?: string | null; state?: PrState | null }): Promise<{ ok: true; link: ExternalLinkView } | TaskServiceError>;
  export function removeExternalLink(actor: Actor, taskId: string, ref: { linkId?: string; url?: string }): Promise<{ ok: true; changed: boolean } | TaskServiceError>;
  export function loadTaskLinks(actor: Actor, ctx: TaskContext): Promise<{ links: TaskLinksView; externalLinks: ExternalLinkView[] }>;
  export function loadLinkSummaries(taskIds: string[]): Promise<Map<string, LinkSummary>>;
  ```
  - `linkTasks`:
    1. Checks, in order: read-only; `resolveTaskContext(taskId, actor)` (`"Task not found"`); Edit on it; self (`LINK_SELF_ERROR`); `resolveTaskContext(targetTaskId, actor)` plus `actorCanAccessSpace` (`LINK_TARGET_NOT_FOUND`); same workspace (`LINK_CROSS_WORKSPACE_ERROR`).
    2. `blocks`: Edit on the target too. Then `blocks` / `blocked_by`: an existing row → `changed: false`; `wouldCreateCycle` → `LINK_CYCLE_ERROR`; insert into `task_dependency` (`createId()` as the action does); log `dependency_added` on the dependent task with `withActorSource(actor, { dependsOnTaskId, depends_on_task_title })`.
    3. `relates_to`: normalize the pair, cap check (`LINK_LIMIT_ERROR`), insert `onConflictDoNothing().returning()`.
    4. `duplicate_of`:
       - The source's existing `duplicate_of` row: same target → `changed: false`; other target → `DUPLICATE_ALREADY_ERROR`.
       - The target has a `duplicate_of` row → `DUPLICATE_CHAIN_ERROR`.
       - Cap check, then insert. A unique violation → `DUPLICATE_ALREADY_ERROR`.
    5. When changed, log `link_added` `{ kind, targetTaskId, target_title, target_number }` on `taskId` and refresh both tasks' paths.
    - `createdBy = actor.userId`, `createdByAgentId = actorAgentId(actor) ?? null`.
  - `unlinkTasks`:
    - The same checks except the target's visibility: an invisible target can still be unlinked by id, because the row lives on a visible task. Edit is still needed on the target for `blocks`.
    - Deletes the matching row (normalized for `relates_to`). Logs `link_removed` or `dependency_removed`. `changed: false` when no row matched.
  - `addExternalLink`:
    - Edit on the task. `parseExternalUrl`, null → `EXTERNAL_URL_ERROR`. `kind` = given ?? inferred. `state` with a non-PR kind → `PR_STATE_KIND_ERROR`. `title` trimmed (empty → null).
    - An existing (`taskId`, `url`) row → update the fields that differ, log `external_link_updated` when any changed, `created: false`.
    - Otherwise a cap check (`EXTERNAL_LINK_LIMIT_ERROR`), insert, log `external_link_added`.
  - `updateExternalLink`: resolves the link's task (no row → `EXTERNAL_LINK_NOT_FOUND`), then Edit, then the same field rules.
  - `removeExternalLink`: exactly one of `linkId` / `url`. Matches only rows of `taskId`. Logs `external_link_removed`. `changed: false` when none matched.
  - `loadTaskLinks`:
    - `actorAccessibleSpaceIds(actor, ctx.workspaceId)` first.
    - Then one select per source: blockers, blocked, `task_link` rows in either direction, and external links. Each task join uses `effectiveTaskSpaceId` and `notDeleted()`.
    - Targets outside the accessible ids are dropped and counted in `hiddenCount`.
    - For `relates_to`, the other end is whichever side isn't `ctx.taskId`. For `duplicate_of`: rows with `taskId = ctx.taskId` → `duplicateOf`; rows with `targetTaskId = ctx.taskId` → `duplicates`.
    - Ordered by `seqNumber`.
  - `loadLinkSummaries`:
    - No query for `[]`. Otherwise three grouped selects: PR links per task with their states, `task_link` counts per task in either direction, and the `duplicate_of` target's `seqNumber`.
    - `prState` = the best state in the order `open` > `draft` > `merged` > `closed`.
- `loadTaskDetail`: after every existing select (and after the 0.11.0 agent-assignee load), `const { links, externalLinks } = await loadTaskLinks(actor, ctx);`, returned as `links` and `externalLinks`.
- Web actions (`app/actions/task-link.ts`, session → `webActor`, `"Unauthorized"` without a session):
  ```ts
  export async function addTaskLinkAction(taskId: string, targetTaskId: string, kind: TaskLinkKind): Promise<{ ok: true } | { error: string }>;
  export async function removeTaskLinkAction(taskId: string, targetTaskId: string, kind: TaskLinkKind): Promise<{ ok: true } | { error: string }>;
  export async function addExternalLinkAction(taskId: string, input: { url: string; kind?: ExternalLinkKind; title?: string; state?: PrState }): Promise<{ ok: true; link: ExternalLinkView } | { error: string }>;
  export async function updateExternalLinkAction(linkId: string, patch: { title?: string | null; state?: PrState | null }): Promise<{ ok: true } | { error: string }>;
  export async function removeExternalLinkAction(taskId: string, linkId: string): Promise<{ ok: true } | { error: string }>;
  ```

- [ ] **Step 1: Write the failing tests.**
  - `tag-service.test.ts`:
    - `"listTags pages by name with a tags cursor"`.
    - `"setTaskTags adds and removes by name case-insensitively and logs each change"`.
    - `"unknown names without createMissing are refused"`.
    - `"a named agent can't create tags"`.
    - `"a personal-token session can create tags"`.
    - `"read-only tokens are refused"`.
    - `"adding a tag the task has changes nothing"`.
    - `"a 51-character name is refused"`.
  - `task-link-service.test.ts`:
    - `"blocked_by writes a task_dependency row and logs dependency_added"`.
    - `"blocks needs Edit on the target"`.
    - `"a cycle is refused"`.
    - `"linking twice changes nothing"`.
    - `"relates_to is stored normalized and unlinks from either end"`.
    - `"duplicate_of to a second target is refused"`.
    - `"duplicate_of to a duplicate is refused"`.
    - `"an invisible target reads Target task not found"`.
    - `"a target in another workspace is refused after the visibility check"`.
    - `"the 101st link is refused"`.
    - `"loadTaskLinks hides targets outside the viewer's projects and counts them"`.
    - `"addExternalLink infers a GitHub PR and upserts by url"`.
    - `"state on a branch link is refused"`.
    - `"the 51st external link is refused"`.
    - `"removeExternalLink matches only the task's own rows"`.
    - `"loadLinkSummaries makes no query for an empty list and picks the best PR state"`.
    - `"agent writes stamp createdByAgentId and the activity agentId"`.
  - `task-link-scope.test.ts`:
    - `"each action is Unauthorized without a session"`.
    - `"passes the web actor and the ids through"`.
  - `task-dependency-scope.test.ts` passes unchanged.
  - `task-service.test.ts`: `"loadTaskDetail returns links and externalLinks from selects after all existing ones"`.
- [ ] **Step 2: Run to see them fail.** Run in Docker: `pnpm vitest run lib/services/tag-service.test.ts lib/services/task-link-service.test.ts app/actions/task-link-scope.test.ts lib/services/task-service.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** to the interfaces above.
- [ ] **Step 4: Run.** Run in Docker: `pnpm vitest run lib app/actions && pnpm typecheck && pnpm test`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(tasks): task links, external links and tag service`.

**Acceptance:** links of every kind can be made and removed through one service with the web's permission rules. The detail data shows them within the viewer's access.

---

### Task 5: `list_tasks` service

**Files:**
- Create: `lib/services/task-list-service.ts`, `lib/services/task-list-service.test.ts`

**Interfaces:**
- Consumes: Task 1 (cursor kinds `tasks_*`, `TaskType`, `StatusRole`, `task.type`, `task.externalRef`); `resolveListContext`, `resolveSpaceContext`, `authorizeWithGate`, `actorCanUseWorkspace`, `actorAccessibleSpaceIds`, `effectiveTaskSpaceId`, `notDeleted`, `actorAgentId`, `SESSION_UNAVAILABLE_ERROR`, 0.11.0 `taskAgentAssignee` and `loadAgentAssigneesByTask`.
- Produces:
  ```ts
  export const LIST_TASKS_SCOPE_ERROR = "Give exactly one of workspaceId, projectId or listId.";
  export const LIST_TASKS_POSITION_ERROR = "orderBy position needs listId.";
  export const LIST_TASKS_ASSIGNEE_ERROR = "Use assigneeId or unassigned, not both.";
  export const DEFAULT_LIST_TASKS_LIMIT = 50; export const MAX_LIST_TASKS_LIMIT = 200;
  export type ListTasksFilters = {
    workspaceId?: string; projectId?: string; listId?: string;
    statusIds?: string[]; statusTypes?: ("OPEN" | "ACTIVE" | "CLOSED")[]; statusRoles?: StatusRole[];
    types?: TaskType[]; parentTaskId?: string; includeSubtasks?: boolean;
    assigneeId?: string; unassigned?: boolean; agentAssigneeId?: string;
    tagNames?: string[]; externalRef?: string; updatedSince?: string;
    includeArchived?: boolean; orderBy?: "updated" | "created" | "position";
    limit?: number; cursor?: string;
  };
  export type TaskListItem = {
    id: string; seqNumber: number; title: string; type: TaskType;
    status: { id: string; name: string; type: "OPEN" | "ACTIVE" | "CLOSED"; role: StatusRole | null } | null;
    priority: string; dueDateStart: string | null; dueDateEnd: string | null;
    externalRef: string | null; parentTaskId: string | null;
    project: { id: string; name: string }; list: { id: string; name: string } | null; workspaceId: string;
    tags: string[]; assignees: { userId: string; name: string | null }[];
    agentAssignees: { id: string; name: string; working: boolean }[];
    archived: boolean; createdAt: string; updatedAt: string;
  };
  export function listTasks(actor: Actor, filters: ListTasksFilters): Promise<{ ok: true; tasks: TaskListItem[]; nextCursor: string | null } | TaskServiceError>;
  ```
- Algorithm:
  1. Validation, before any query:
     - Exactly one scope id, else `LIST_TASKS_SCOPE_ERROR`.
     - `orderBy === "position"` without `listId` → `LIST_TASKS_POSITION_ERROR`.
     - `assigneeId` with `unassigned` → `LIST_TASKS_ASSIGNEE_ERROR`.
     - The cursor decodes with kind `tasks_${orderBy ?? "updated"}`, else `INVALID_CURSOR_ERROR`.
     - `agentAssigneeId === "me"` without `actorAgentId(actor)` → `SESSION_UNAVAILABLE_ERROR`.
  2. Scope:
     - `listId` → `authorizeWithGate(actor, await resolveListContext(listId), "view")`, denied → `"List not found"`. Condition `eq(task.listId, listId)`; space ids `[ctx.spaceId]`.
     - `projectId` → the same with `resolveSpaceContext`, denied → `"Project not found"`.
     - `workspaceId` → `actorCanUseWorkspace`, else `"Workspace not found"`; space ids `actorAccessibleSpaceIds(actor, workspaceId)`. Empty → `{ ok: true, tasks: [], nextCursor: null }` with no task query.
  3. Base conditions:
     - `eq(task.workspaceId, ws)`, `inArray(effectiveTaskSpaceId, spaceIds)`, `notDeleted()`.
     - Unless `includeArchived`: `eq(task.isArchived, false)` and `or(isNull(task.listId), eq(list.isArchived, false))`.
     - `parentTaskId` → `eq(task.parentTaskId, parentTaskId)`. Otherwise, unless `includeSubtasks` → `isNull(task.parentTaskId)`.
  4. Status:
     - `statusIds` → `inArray(task.statusId, statusIds)`.
     - Otherwise types = `statusTypes ?? ["OPEN", "ACTIVE"]` → `or(inArray(listStatus.type, types), types.includes("OPEN") ? isNull(task.statusId) : sql\`false\`)`.
     - `statusRoles` → `inArray(listStatus.role, statusRoles)`, combined with AND.
  5. Other filters:
     - `types` → `inArray(task.type, types)`.
     - `assigneeId` (`"me"` → `actor.userId`) → `inArray(task.id, select task_id from task_assignee where user_id = ?)`.
     - `unassigned` → `notExists(select 1 from task_assignee where task_id = task.id)`.
     - `agentAssigneeId` (`"me"` → `actorAgentId(actor)`) → the same subquery on `task_agent_assignee`.
     - `tagNames` → `inArray(task.id, select task_tag.task_id join tag where tag.workspace_id = ws and lower(tag.name) in lowered names)`.
     - `externalRef` → `eq(task.externalRef, ref)`.
     - `updatedSince` → `gte(task.updatedAt, new Date(updatedSince))`.
  6. Joins: `leftJoin(list, eq(task.listId, list.id))`, `leftJoin(listStatus, eq(task.statusId, listStatus.id))`, `innerJoin(space, eq(space.id, effectiveTaskSpaceId))`.
  7. Order and keyset:

     | orderBy | Order | Cursor kind | Keyset condition |
     |---|---|---|---|
     | `updated` | `updated_at desc, id desc` | `tasks_updated` | `(updated_at, id) < (u::timestamptz, id)` |
     | `created` | `created_at desc, id desc` | `tasks_created` | `(created_at, id) < (c::timestamptz, id)` |
     | `position` | `coalesce(list_status.order_index, 2147483647), task.order_index, task.id` asc | `tasks_position` | the tuple `>` `(s, o, id)` |

     Times go into the cursor as `::text`, like search. Fetch `limit + 1`.
  8. Batch loads for the page (none for an empty page): tags (names), assignees (join `user`), `loadAgentAssigneesByTask(ids)`. An agent is `working` when `working?.live === true`.
- No writes. No `refreshWorkspace`.

- [ ] **Step 1: Write the failing tests** (authz-mock pattern, `drizzle-orm` passthrough spies where the condition matters):
  - `"scope must be exactly one of workspaceId, projectId or listId"`.
  - `"position without listId is refused before any query"`.
  - `"assigneeId with unassigned is refused"`.
  - `"a cursor of another order kind is Invalid cursor"`.
  - `"a list the actor can't view reads List not found"`.
  - `"a named agent never sees ungranted projects"`: a workspace scope passes only granted ids to `inArray(effectiveTaskSpaceId, ...)`; an ungranted `listId` → "List not found".
  - `"no accessible projects: no task query"`.
  - `"defaults: top-level, OPEN and ACTIVE with statusless as OPEN, archived left out"`.
  - `"statusIds overrides the status-type default"`.
  - `"statusRoles filters by role"`.
  - `"types, tags, externalRef and updatedSince build their conditions"`.
  - `"assigneeId me is the token user; agentAssigneeId me is the session"`.
  - `"agentAssigneeId me without an agent identity is the no-session error"`.
  - `"pages with nextCursor in each order"`.
  - `"items carry tags, assignees and agentAssignees with working"`.
- [ ] **Step 2: Run to see them fail.** Run in Docker: `pnpm vitest run lib/services/task-list-service.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** to the interfaces above.
- [ ] **Step 4: Run.** Run in Docker: `pnpm vitest run lib/services && pnpm typecheck && pnpm test`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(tasks): list_tasks service with filters and keyset paging`.

**Acceptance:** one call lists a board, a project or a workspace with any mix of the filters, within the actor's access, page by page.

---

### Task 6: MCP tools

**Files:**
- Modify: `lib/mcp/server.ts`, `lib/mcp/server.test.ts`

**Interfaces:**
- Consumes: every Produces block of Tasks 1 to 5.
- Shared fields (module scope in `server.ts`):
  ```ts
  const typeField = z.enum(TASK_TYPES);
  const externalRefField = z.string().trim().min(1).max(200);
  const tagNameField = z.string().trim().min(1).max(50);
  const tagListField = z.array(tagNameField).max(20);
  ```
- `cardView` adds `type`, `externalRef` and `archived`. Every task item in `list_my_tasks` and `search_tasks` adds `type`; `search_tasks` items add `externalRef`. `list_task_statuses` and `list_statuses` items add `role`. `statusView` adds `role`. `update_status` returns `roleCleared`. The status arrays in `create_project` / `create_list` results add `role`.
- Changed tools (only the additions shown; existing params stay):
  - `create_task`:
    - New params:
      - `type: typeField.optional().describe("feature, bug, task, chore, spike or epic. Default task.")`
      - `externalRef: externalRefField.optional().describe("Your own stable key for this card, such as plan.md#T3 (1 to 200 characters). Unique per list: when a task in this list already has it, that task is returned with created: false and nothing is changed or notified.")`
      - `tags: tagListField.optional().describe("Tag names from list_tags. They must exist.")`
    - Tag names → `resolveTagIds(actor, where.workspaceId, tags, { createMissing: false })` before `createTask`.
    - Description gains: "Without statusId the task lands in the list's Todo-role status, else its first open status. Pass externalRef to make retries safe."
    - Result: `{ ...cardView(card), created }`.
  - `create_subtask`:
    - New params:
      - `statusId: z.string().optional().describe("A status of the parent's list (ids from list_task_statuses on the parent). Default: the list's Todo-role status, else its first open status.")`
      - `type: typeField.optional().describe("Any type except epic. Default task.")`
      - `externalRef: externalRefField.optional()` (same description as on `create_task`)
      - `tags: tagListField.optional()`
    - Description: replace "It starts in the parent's list with the list's first open status." with "It goes in the parent's list, in statusId or the list's landing status."
    - Result: `{ ...cardView(card), created }`.
  - `update_task`:
    - New params:
      - `type: typeField.optional()`
      - `externalRef: externalRefField.nullable().optional().describe("Set or change this task's external ref (unique per list); null clears it.")`
    - The "Nothing to update" check includes both.
  - `get_task`:
    - Adds `type`, `externalRef`, and `status.role`.
    - Adds `links: { blockedBy, blocks, relatesTo, duplicateOf, duplicates, hiddenCount }`. Each ref is `{ id, number, numberLabel, title, status: { name, type } | null, projectId }`; `duplicateOf` is one ref or null.
    - Adds `externalLinks: [{ id, kind, url, title, state, label }]`.
    - Description gains "type, external ref, links (blocks, relates to, duplicates) and external links (pull requests, branches, commits)".
  - `list_task_statuses` / `list_statuses`: description gains "role says what the status means (todo, in_progress, in_review, waiting_on_owner, blocked, done, cancelled, ...): use it to pick a status instead of matching names."
  - `create_status`: `role: z.enum(STATUS_ROLES).optional().describe("What the status means. It must fit the type: backlog, todo, on_hold need OPEN; in_progress, in_review, waiting_on_owner, blocked need ACTIVE; done, cancelled need CLOSED.")`.
  - `update_status`:
    - New param: `role: z.enum(STATUS_ROLES).nullable().optional().describe("Same rules as create_status; null clears it. Changing type clears a role that no longer fits (roleCleared: true).")`.
    - The "Pass at least one" message becomes `"Pass at least one of name, color, type, dashboardCategory or role."`.
  - `create_project`:
    - New param: `statusTemplate: z.enum(STATUS_TEMPLATE_IDS).optional().describe("default: Todo, In Progress, Review, Done. full_workflow: Plans, Todo, On Hold, In Progress, In Review, Waiting on You, Blocked, Done, Cancelled. Not together with copyStatusesFrom.")`.
    - Description: the "It starts with ... statuses" sentence becomes "Its first list gets the default statuses, the full_workflow template (statusTemplate) or another project's statuses (copyStatusesFrom)."
  - `create_list`:
    - New params:
      - `statusTemplate` (same as on `create_project`)
      - `copyStatusesFrom: z.string().optional().describe("A projectId in the same workspace: the new list gets the statuses of that project's first list.")`
  - `complete_task`: description becomes "Mark a task done by moving it to its list's first status with role done, or else the first completed status. ..." (rest unchanged).
- New tools:
  - `list_tasks` (read):
    - Description: "List the tasks of one list (listId), one project (projectId) or a whole workspace (workspaceId); give exactly one. Filters combine with AND: statusIds, statusTypes (default OPEN and ACTIVE), statusRoles, types, parentTaskId (its subtasks) or includeSubtasks, assigneeId (a userId or "me"), unassigned, agentAssigneeId (an agent id or "me" for this session), tags (any of the names), externalRef (exact), updatedSince, includeArchived. orderBy is updated (default, newest first), created, or position (board order, needs listId). Returns { items, nextCursor }; pass nextCursor back as cursor. Use it to see a board, find duplicates by externalRef, or find tasks waiting on someone."
    - Shape:
      ```ts
      {
        workspaceId: z.string().optional(),
        projectId: z.string().optional(),
        listId: z.string().optional(),
        statusIds: z.array(z.string()).max(50).optional(),
        statusTypes: z.array(z.enum(STATUS_TYPES)).max(3).optional().describe("Default OPEN and ACTIVE (tasks without a status count as OPEN). Ignored with statusIds."),
        statusRoles: z.array(z.enum(STATUS_ROLES)).max(9).optional(),
        types: z.array(typeField).max(6).optional(),
        parentTaskId: z.string().optional().describe("Only the subtasks of this task."),
        includeSubtasks: z.boolean().optional().describe("Default false: top-level tasks only."),
        assigneeId: z.string().optional().describe('A userId from list_members, or "me".'),
        unassigned: z.boolean().optional(),
        agentAssigneeId: z.string().optional().describe('An agent id from get_task agentAssignees, or "me" for this agent session.'),
        tags: tagListField.optional().describe("Tag names; a task matches when it has any of them."),
        externalRef: externalRefField.optional().describe("Exact match."),
        updatedSince: z.iso.datetime({ offset: true }).optional().describe("Only tasks changed at or after this time, e.g. 2026-12-01T00:00:00Z."),
        includeArchived: z.boolean().optional().describe("Default false."),
        orderBy: z.enum(["updated", "created", "position"]).optional(),
        limit: z.number().int().min(1).max(200).optional().describe("Default 50, max 200."),
        cursor: cursorField,
      }
      ```
    - Result `{ items, nextCursor }`. Item: `{ id, number, numberLabel, title, type, status: { id, name, type, role } | null, priority, startDate, dueDate, externalRef, parentTaskId, project: { id, name }, list: { id, name } | null, workspace: { id }, tags, assignees: [{ userId, name }], agentAssignees: [{ id, name, working }], archived, createdAt, updatedAt, url }`.
  - `list_tags` (read):
    - Description: "List a workspace's tags as { items: [{ id, name, color }], nextCursor }, by name. query keeps names containing the text. Tags are shared by the whole workspace."
    - Shape: `{ workspaceId: z.string(), query: z.string().max(50).optional(), limit: z.number().int().min(1).max(200).optional().describe("Default 100, max 200."), cursor: cursorField }`.
  - `set_task_tags` (write, idempotent):
    - Description: "Add and remove tags on a task by name (case-insensitive). Unknown names in add are refused unless createMissing is true, which creates them for the whole workspace (named agents can't create tags). Needs Edit permission. Returns the task's tags."
    - Shape: `{ taskId: z.string(), add: tagListField.optional(), remove: tagListField.optional(), createMissing: z.boolean().optional().describe("Default false.") }`.
    - Neither `add` nor `remove` → `errorResult("Pass add or remove.")`.
    - Result `{ tags: string[], changed }`.
  - `link_tasks` (write, idempotent):
    - Description: "Link two tasks in the same workspace. type: blocks (taskId blocks the target), blocked_by (taskId waits for the target), relates_to, or duplicate_of (taskId duplicates the target; a task duplicates at most one task, and the target can't itself be a duplicate). Needs Edit on taskId's project (and on the target's for blocks) and View on the target. Linking twice changes nothing. Returns the task's links."
    - Shape: `{ taskId: z.string(), targetTaskId: z.string(), type: z.enum(LINK_TYPES) }`.
    - Result `{ changed, links }` (links as in `get_task`, via `loadTaskLinks`).
  - `unlink_tasks` (write, idempotent):
    - Description: "Remove a link made with link_tasks. Same type meanings and permissions. Removing a link that isn't there changes nothing."
    - Shape: same as `link_tasks`.
    - Result `{ changed, links }`.
  - `add_external_link` (write, idempotent):
    - Description: "Attach a pull request, branch, commit or other http(s) URL to a task. kind is detected from GitHub and GitLab URLs when omitted. state (open, draft, merged, closed) is only for pull requests. Adding the same URL again updates its title and state. Max 50 per task. Needs Edit permission."
    - Shape: `{ taskId: z.string(), url: z.string().min(1).max(2000), kind: z.enum(EXTERNAL_LINK_KINDS).optional(), title: z.string().trim().max(200).optional(), state: z.enum(PR_STATES).optional() }`.
    - Result `{ created, link: { id, kind, url, title, state, label } }`.
  - `remove_external_link` (write, idempotent):
    - Description: "Remove an external link from a task, by linkId (from get_task) or by url. Needs Edit permission."
    - Shape: `{ taskId: z.string(), linkId: z.string().optional(), url: z.string().max(2000).optional() }`.
    - Not exactly one of the two → `errorResult("Pass linkId or url.")`.
    - Result `{ removed }`.
- `SAFE_ERRORS` gains each error string of Global Constraints, mapped to itself, plus `"Tag not found"` → `"One or more tags don't exist. Use list_tags, or pass createMissing: true."` (the existing `createTask` message).
- Flags: no new tool is `creates` or `destructive`. Tool count = base N + 7.

- [ ] **Step 1: Write the failing tests** (`server.test.ts`, services mocked):
  - `"tool count is N + 7"` (N read from the base test).
  - `"every new write tool is refused for read-only tokens"`.
  - `"create_task passes type, externalRef and resolved tag ids, and returns created"`.
  - `"create_task with a repeated ref returns created false"`.
  - `"create_subtask passes statusId and type"`.
  - `"update_task with only type or externalRef is not 'Nothing to update'"`.
  - `"get_task returns type, externalRef, status role, links with hiddenCount and externalLinks"`.
  - `"list_tasks maps every filter to the service and shapes items"`.
  - `"list_tasks maps the scope error"`.
  - `"list_tags pages"`.
  - `"set_task_tags without add or remove is refused"`.
  - `"link_tasks and unlink_tasks return changed and links"`.
  - `"add_external_link returns created and the label"`.
  - `"remove_external_link needs exactly one of linkId or url"`.
  - `"create_project and create_list pass statusTemplate; create_list passes copyStatusesFrom"`.
  - `"create_status and update_status pass role; update_status returns roleCleared"`.
  - `"list_statuses and list_task_statuses return role"`.
  - `"search_tasks and list_my_tasks items carry type"`.
  - `"every new service message is in SAFE_ERRORS"` (loop over the Global Constraints list).
- [ ] **Step 2: Run to see them fail.** Run in Docker: `pnpm vitest run lib/mcp/server.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** to the interfaces above.
- [ ] **Step 4: Run.** Run in Docker: `pnpm vitest run lib/mcp && pnpm typecheck && pnpm test`. Expected: PASS.
- [ ] **Step 5: Manual check:** connect Claude Code to a local instance (`pnpm db:local` + `pnpm dev`) with a personal token.
  - `create_project` with `full_workflow` → nine statuses with roles.
  - `create_task` twice with `externalRef: "plan#T1"` → one task; the second call returns `created: false`.
  - `create_subtask` with the In Review status id.
  - `link_tasks` blocks / relates_to / duplicate_of.
  - `add_external_link` with a GitHub PR URL.
  - `list_tasks` by list with `types: ["bug"]`, by workspace with `externalRef`, and with `orderBy: "position"`.
  - `complete_task` → Done, not Cancelled.
- [ ] **Step 6: Commit** `feat(mcp): card type, refs, links, tags, list_tasks and status templates`.

**Acceptance:** every 0.12.0 feature (1, 2, 3, 4, 7, 8) is usable over MCP with the parameters above, verbatim.

---

### Task 7 (UI): Type and ref on task views, Type filter, group by Type

**Files:**
- Create: `components/task/task-type-badge.tsx`, `components/task/task-type-select.tsx`, `components/task/task-external-ref.tsx`, `components/task/external-ref-chip.tsx`
- Modify: `components/task/task-detail-panel.tsx`, `app/(app)/[workspaceId]/task/[taskId]/_components/task-detail-page.tsx`
- Modify: `components/task/create-task-modal.tsx`
- Modify: `app/(app)/[workspaceId]/[spaceId]/list/[listId]/page.tsx` (select `type`, `externalRef`), `.../_components/list-view.tsx`, `.../_components/board-view.tsx`, `components/task/task-list-row.tsx`
- Modify: `lib/filters/task-filter.ts`, `lib/filters/task-filter.test.ts`

**Interfaces:**
- Consumes: `TASK_TYPES`, `TASK_TYPE_LABELS`, `TaskType` (Task 1); `createTask` / `updateTask` web actions with `type` and `externalRef` (Task 3); the detail payload's `task.type` / `task.externalRef` (full row).
- Produces:
  - `TaskTypeBadge({ type, showTask = false, withLabel = false, className })`: the Phosphor icon in the type's token color (Global Constraints), size 3.5. Returns null for `task` unless `showTask`. A `Tooltip` with the label when `!withLabel`.
  - `TaskTypeSelect({ value, onChange, disabled })`: a `Select` listing the six types with icon and label. Used in the detail Status/Priority row (label "Type") and in the create-task modal (default `task`).
  - `TaskExternalRef({ value, canEdit, onSave: (next: string | null) => Promise<{ error?: string }> })`:
    - Label "Ref", the value in `font-mono text-sm`, a copy button (tooltip "Copy ref", `navigator.clipboard`, toast "Copied").
    - With Edit: a pencil (tooltip "Edit ref") opening an inline `Input` (Enter saves, Escape cancels, trimmed, client-side `normalizeExternalRef` with the same error text) and an X (tooltip "Clear ref").
    - Errors from `onSave` toast.
    - When `value` is null and `canEdit`: a muted "Add ref" ghost button. When null and not `canEdit`: nothing.
  - `ExternalRefChip({ value })`: `rounded-md bg-base-200 px-1.5 text-2xs font-mono text-base-content/60`, the first 16 characters plus "…" when longer, the full value in a `Tooltip`.
  - Detail panel and page:
    - `TaskTypeSelect` next to Priority, saving through `updateTask(..., { type })` and toasting `res.error`.
    - `TaskExternalRef` under the title row.
    - The header shows `TaskTypeBadge withLabel` before `#number` when the type is not `task`.
  - List rows and Board cards: `TaskTypeBadge` before the title. `ExternalRefChip` after the existing meta badges, when set.
  - `TaskFilterState` gains `typeFilter?: string[]`. `FilterableTask` gains `type?: string` and `externalRef?: string | null`. `matchesTaskFilters`:
    - A non-empty `typeFilter` keeps tasks whose `type ?? "task"` is in it.
    - The search query also matches a case-insensitive substring of `externalRef`.
  - List view:
    - A "Type" `FacetFilter` (and an entry in `CombinedFacetFilter`) beside Priority.
    - Filter chips for each type.
    - `groupBy` gains `"type"`: one group per type in `TASK_TYPES` order, empty groups hidden, header `TaskTypeBadge showTask withLabel` plus count.
    - `typeFilter` persisted in the view prefs.
  - Board view: the same "Type" facet and chips, persisted.
- [ ] **Step 1: Write the failing tests.** `task-filter.test.ts`:
  - `"typeFilter keeps matching types and treats a missing type as task"`.
  - `"search matches the external ref"`.
  - `"no typeFilter changes nothing"`.
- [ ] **Step 2: Run to see them fail.** Run in Docker: `pnpm vitest run lib/filters/task-filter.test.ts`. Expected: FAIL.
- [ ] **Step 3: Build** the components, then the detail panel and page, the create modal, the loader, rows and cards, filters and group-by.
- [ ] **Step 4: Static checks.** Run in Docker: `pnpm typecheck && pnpm lint:tokens && pnpm exec biome check <touched files> && pnpm test`. Expected: PASS.
- [ ] **Step 5: Manual check** (BrowserOS neo, local instance):
  - Set each type from the panel. The List row and Board card badges update live, and `task` shows none.
  - Filter by Bug + Spike. Group the List view by Type. Reload, and the prefs persist.
  - Create a task as Feature from the modal.
  - Set, copy, edit and clear a ref; a ref with a newline shows the error. Search by part of a ref.
  - A View-only member sees no edit controls.
  - Dark mode, narrow width.
- [ ] **Step 6: Commit** `feat(tasks): card type and ref on task views with a Type filter`.

**Acceptance:** feature 1 and the ref part of feature 7 are visible and editable on the web, filterable, and match MCP.

---

### Task 8 (UI): Links on task views, link indicators, Links filter

**Files:**
- Create: `components/task/task-links.tsx`, `components/task/task-link-indicators.tsx`
- Modify: `components/task/task-detail-panel.tsx`, `app/(app)/[workspaceId]/task/[taskId]/_components/task-detail-page.tsx`
- Modify: `app/(app)/[workspaceId]/[spaceId]/list/[listId]/page.tsx` (`loadLinkSummaries(taskIds)` after every existing load), `.../_components/list-view.tsx`, `.../_components/board-view.tsx`, `components/task/task-list-row.tsx`
- Modify: `lib/filters/task-filter.ts`, `lib/filters/task-filter.test.ts`

**Interfaces:**
- Consumes: `TaskLinksView`, `ExternalLinkView`, `LinkSummary`, `loadLinkSummaries` and the five web actions (Task 4); the detail payload's `links` / `externalLinks` (Task 4); `searchTasksForDependency` (existing picker search); `toastWithUndo`.
- Produces:
  - `TaskLinks({ workspaceId, spaceId, taskId, links, externalLinks, canEdit, onChanged })`, rendered under the existing `TaskDependencies` in panel and page, with title "Links":
    - "Related", "Duplicate of", "Duplicates": one row per `TaskLinkRef`. Each row shows `#number`, title (linked to `/${workspaceId}/task/${taskId}`), a status pill and the project name.
    - "Pull requests and links": one row per external link. A kind icon (GitPullRequest, GitBranch, GitCommit, Link), the label (or title) as an external link (`target="_blank" rel="noopener noreferrer"`), and for PRs a state `Badge` ("Open" `badge-success`, "Draft" muted, "Merged" `badge-primary`, "Closed" `badge-error`). With Edit, the state is changed through a small `Select` calling `updateExternalLinkAction`.
    - With Edit, remove buttons (ghost, `XIcon`, tooltip "Remove link") remove at once and show `toastWithUndo("Link removed", re-add)`.
    - "Add link" (`Popover`): a kind `Select` ("Relates to" / "Duplicate of") and the task search (same results as the dependency picker) calling `addTaskLinkAction`.
    - "Add URL" (`Popover`): `Input` URL, optional `Input` title, a kind `Select` defaulting to "Detect", and for Pull request a state `Select`, calling `addExternalLinkAction`.
    - Errors toast `res.error`. `hiddenCount > 0` shows the muted "+N in projects you can't open". With nothing to show and no Edit, the whole section is hidden. With Edit and nothing yet: "No links yet." plus the two buttons.
  - `TaskLinkIndicators({ summary })` for List rows and Board cards, after `TaskDependencyBadge`:
    - PR icon + count, colored by `prState` (open `text-success`, draft `text-base-content/60`, merged `text-primary`, closed `text-error`).
    - `LinkSimpleIcon` + `linkedTasks`.
    - A muted "Duplicate" `Badge` with tooltip "Duplicate of #N".
    - A `Tooltip` summarizes each. Renders nothing for an empty summary.
  - The List page passes `linkSummary` per task. `FilterableTask` gains `linkSummary?: LinkSummary`. `TaskFilterState` gains `linkFilter?: ("has_pr" | "has_links" | "duplicate")[]`, matching when the task meets any picked option.
  - A "Links" `FacetFilter` with "Has pull request", "Has linked tasks", "Duplicate" in List and Board, with chips, persisted.
- [ ] **Step 1: Write the failing tests.** `task-filter.test.ts`:
  - `"linkFilter has_pr, has_links and duplicate match the summary"`.
  - `"a task without a summary never matches a linkFilter"`.
- [ ] **Step 2: Run to see them fail.** Run in Docker: `pnpm vitest run lib/filters/task-filter.test.ts`. Expected: FAIL.
- [ ] **Step 3: Build** the indicators and the loader, then `TaskLinks` in panel and page, then the filter.
- [ ] **Step 4: Static checks.** Run in Docker: `pnpm typecheck && pnpm lint:tokens && pnpm exec biome check <touched files> && pnpm test`. Expected: PASS.
- [ ] **Step 5: Manual check** (BrowserOS neo, local instance):
  - Add "Relates to" and "Duplicate of" from the panel; both tasks show the link. Undo a removal.
  - Add a GitHub PR URL: detected as Pull request with label `o/r#n`. Set it Merged; the card's PR icon turns `text-primary`.
  - Links filter: Has pull request / Duplicate.
  - Link to a task in a private project as an admin, then view as a member without access: "+1 in projects you can't open".
  - View-only member: no add or remove controls.
  - Dark mode, narrow width.
- [ ] **Step 6: Commit** `feat(tasks): links and pull requests on task views`.

**Acceptance:** feature 3 is visible and editable on the web, on cards and in detail, within each viewer's access.

---

### Task 9 (UI): Templates and roles (create project, create list, status settings)

**Files:**
- Modify: `components/workspace/create-space-modal.tsx`, `components/list/create-list-modal.tsx` and their callers (pass `copySources` to the list modal the way the project modal gets them)
- Modify: `components/list/list-statuses-settings.tsx`, `components/list/manage-statuses-dialog.tsx` (if it renders the same rows)

**Interfaces:**
- Consumes: `STATUS_TEMPLATES`, `STATUS_ROLES`, `STATUS_ROLE_LABELS`, `ROLE_STATUS_TYPE` (Task 1); web `createSpace` / `createList` with `statusTemplate` and `copyStatusesFrom`, and `createListStatus` / `updateListStatus` with `role` and `roleCleared` (Task 2).
- Produces:
  - Create project modal:
    - The "Statuses" field is always shown: "Default (…)", "Full workflow (…)", then "Copy from <project>" per source.
    - Values `template:default`, `template:full_workflow`, or a project id.
    - Sends `statusTemplate` or `copyStatusesFrom`, never both. It resets to `template:default` on close (the existing reset logic).
  - Create list modal: the same "Statuses" field with the same options and values, sent to `createList`.
  - Status settings:
    - Each status row gets a "Role" `Select`: "None", then only the roles whose `ROLE_STATUS_TYPE` equals the row's type, with `STATUS_ROLE_LABELS`.
    - The help text from Global Constraints shows under the list header.
    - Changing a row's type keeps the role when it fits. Otherwise the save result's `roleCleared` resets it to "None" and toasts "Role cleared: it didn't fit the new type."
    - The new-status form has the same Role select.
- [ ] **Step 1: Build** the three surfaces.
- [ ] **Step 2: Static checks.** Run in Docker: `pnpm typecheck && pnpm lint:tokens && pnpm exec biome check <touched files> && pnpm test`. Expected: PASS.
- [ ] **Step 3: Manual check** (BrowserOS neo):
  - Create a project with Full workflow: nine columns in the owner's colors, and a quick-created task lands in Todo.
  - Create a list with Full workflow, and one copying another project.
  - Set a role, change the status type to an unfitting one, and see the toast.
  - Long project names truncate in the select. Dark mode, narrow width.
- [ ] **Step 4: Commit** `feat(statuses): template and role controls`.

**Acceptance:** feature 4 is available on the web as on MCP, and admins can see and set roles.

---

### Task 10: Docs and CLAUDE.md

**Files:**
- Create: `docs/task-model.md`
- Modify: `docs/mcp.md`, `docs/mcp-user-guide.md`, `docs/permission-model.md`
- `CLAUDE.md`: the lead applies the block below. The implementer doesn't edit CLAUDE.md.

**Content:**
- `docs/task-model.md`:
  - Card types (Rulings 1 to 3).
  - Status roles and templates, with the template table (Rulings 4, 7 to 10).
  - External refs (Ruling 11).
  - Links and external links (Rulings 6, 12 to 14).
  - Where they show (16), activity (17), copying (18).
  - Migration 0046 and its backfill (19).
  - Tests table.
- `docs/mcp.md`, new "## 15. Board tools (0.12.0)":
  - The 7 new tools with their params.
  - The changed params of `create_task`, `create_subtask`, `update_task`, `get_task`, `create_project`, `create_list`, `create_status`, `update_status`, `list_statuses`, `list_task_statuses`, `complete_task`.
  - The `created: false` ref semantics. Tool count N + 7.
  - Update the §5.1 tool list.
- `docs/mcp-user-guide.md`, new "## Board tools": a worked agent flow.
  1. `create_project` with `full_workflow`.
  2. `create_task` with `type` and `externalRef`, so retries are safe.
  3. `list_tasks` to see the board.
  4. `link_tasks` / `add_external_link` when the PR opens.
  5. `complete_task`.
- `docs/permission-model.md`:
  - Section 2 project table: Edit gains "link tasks and add external links; set type and external ref"; Full access gains "set status roles".
  - Notes: "Linking needs View on the target; blocks needs Edit on the target; links to projects you can't open are hidden."
  - Section 9a: "Named agents can't create tags."

**Proposed CLAUDE.md block** (new section after "### Custom Fields"; the lead adds `docs/task-model.md` to the Feature Docs table):

```markdown
### Card Type, Refs, Links and Status Roles
- **Type:** `task.type` (`task|feature|bug|chore|spike|epic`, text + CHECK, default `task`; no badge for `task`; `epic` only top-level). Constants in `lib/task-types.ts`. Never model type as a tag or custom field.
- **External ref:** `task.external_ref`, unique per list among non-trashed tasks (`task_list_external_ref_unique`). Create with an existing ref returns that task with `created: false` and writes nothing. Moves into a list where the ref is taken are refused; Trash restore clears a clashing ref; copies get none. Every path that changes `task.list_id` or `deleted_at` must keep this.
- **Links:** blocks/blocked-by stay in `task_dependency`; relates-to and duplicate-of live in `task_link` (relates normalized `task_id < target_task_id`; one `duplicate_of` per task, no chains); PR/branch/commit/URL links in `task_external_link`. Logic in `lib/services/task-link-service.ts`; readers hide targets outside the viewer's projects (`hiddenCount`).
- **Status roles:** `list_status.role` (`backlog, todo, on_hold, in_progress, in_review, waiting_on_owner, blocked, done, cancelled`) must fit the status type (DB CHECK); a type change clears an unfitting role. New tasks land on `landingStatusId` (todo role → first OPEN → first); `complete_task` uses `doneStatusId` (done role → first CLOSED). Never hardcode status names. Templates (`default`, `full_workflow`) in `lib/status-templates.ts`.
- **New value sets are text + CHECK, never a pgEnum value add** — the migrator runs all pending migrations in one transaction, and Postgres refuses a freshly added enum value inside it.
- **`list_tasks`** (`lib/services/task-list-service.ts`) is the one filtered task query for MCP; keep its filters and the MCP params in step.
```

- [ ] **Step 1: Write** the doc changes, checking every name, message, constant and path against the merged code of Tasks 1 to 6.
- [ ] **Step 2: Check.** Run in Docker: `pnpm docs:check`. Expected: PASS.
- [ ] **Step 3: Commit** `docs(tasks): card model, links, roles and board tools`.

**Acceptance:** every Ruling appears in `docs/task-model.md` or `docs/mcp.md`, and the CLAUDE.md block is in the task output for the lead.

---

### Task 11: Release 0.12.0

**Files:** `package.json`, `CHANGELOG.md`, `README.md` (generated block via `pnpm docs:sync`)

- [ ] **Step 1:** Confirm `v0.11.0` is tagged and this branch is rebased on `main`; `package.json` reads `0.11.0`. Confirm the migration is still `0046` (Ruling 20).
- [ ] **Step 2:** Set `"version": "0.12.0"`. Add `## [0.12.0] - <release day, YYYY-MM-DD>` to `CHANGELOG.md`:
  - `### Added`:
    - Card types (Feature, Bug, Task, Chore, Spike, Epic) with badges, a Type filter and group by Type.
    - External refs for safe, repeatable task creation.
    - "Relates to" and "Duplicate of" links, plus pull request, branch, commit and URL links on tasks, with indicators on cards and a Links filter.
    - Status roles, and a Full workflow template (Plans, Todo, On Hold, In Progress, In Review, Waiting on You, Blocked, Done, Cancelled) when creating a project or list.
    - MCP: `list_tasks`, `list_tags`, `set_task_tags`, `link_tasks`, `unlink_tasks`, `add_external_link`, `remove_external_link`; `type`, `externalRef` and `tags` on create and update; `statusId` on `create_subtask`; `statusTemplate` on `create_project` and `create_list`; `role` on statuses.
  - `### Changed`:
    - New tasks land in the list's Todo-role status, which is the first open status on lists without roles.
    - `complete_task` prefers the Done-role status.
    - Search also matches external refs.
    - CSV export adds Type and External Ref columns; CSV import reads Type.
  - `### Upgrade notes`: migration `0046_pm_card_model` adds two task columns and three task indexes, a status `role` column, and two tables. It sets roles on statuses still named Todo, In Progress, Review and Done with their default types. It runs automatically on start.
- [ ] **Step 3:** Run in Docker: `pnpm docs:sync && pnpm docs:check && pnpm typecheck && pnpm lint:tokens && pnpm test`, then `pnpm build` with the build env vars. Expected: all PASS.
- [ ] **Step 4: Commit** `Kanbanica 0.12.0` (version, changelog and README block in one commit). Open the PR to `main`. After the merge, block on `timeout 170 gh run watch <id> || echo still running` until `release.yml` tags `v0.12.0`.

**Acceptance:** CI is green on `main`; the tag `v0.12.0` and the GitHub Release exist with the changelog section as the body.

---

## Outline: 0.13.0 (features 5, 6, 9, 10)

These get their own detailed plan later. Base: `main` after `v0.12.0`. **No migration**: everything below uses existing columns, text trigger types and the 0.12.0 status roles.

### Rulings

- **D1. `whoami` tool (read, no params).**
  - Returns `{ user: { id, name, email }, agent: { id, name } | null, session: { id, name, label } | null, scope, workspaceId: string | null }`.
  - `agent` is the named agent of an agent token. `session` is the 0.11.0 connection session. `workspaceId` is the token's restriction.
  - Why: an agent must know whose comments are "its owner's" without guessing from names. *Cost:* none.
- **D2. Comment author markers in `get_task` (and `update_comment` results).** `author` gains three booleans:
  - `isMe`: written by this same agent identity (`comment.agent_id === actorAgentId(actor)`), or a human comment by `actor.userId` when the actor has no agent identity.
  - `isOwner`: a human comment (no `agent_id`) whose `author_id === actor.userId`, the person this token acts for.
  - `sameOwner`: an agent comment acting for the same person (`author_id === actor.userId`) that is not `isMe`, such as a sibling session.
  - Why: three cases the research names (me, my owner, another agent of my owner); everything else is "other people". *Cost:* none.
- **D3. Waiting queue.**
  - "Waiting on owner" is any status with role `waiting_on_owner`.
  - The owner's queue = open tasks in such a status where the person is a human assignee, or where the latest `status_changed` row into the current status has `user_id` = the person (they moved it there, or one of their agents did).
  - `list_my_tasks` gains `statusRoles?: z.array(z.enum(STATUS_ROLES)).max(9)` and `waitingOnMe?: z.boolean()` (`waitingOnMe` implies the queue definition and ignores `includeCompleted`). Read model `lib/services/waiting-queue.ts`, `listWaitingOnMe(actor, opts)`.
  - The web My Tasks page gets a "Waiting on you" section first, and the sidebar "My Tasks" item shows its count.
  - New notification trigger `waiting_on_you`:
    - In-app, push and email default on; sound default off. Added to `NOTIFICATION_TRIGGERS`, `EMAIL_DEFAULT_ENABLED_TRIGGERS` and a settings label "Waiting on you".
    - Fired by `setTaskStatus` when the new status has role `waiting_on_owner`. Recipients: human assignees plus, when the actor has an agent identity, the actor's owner (`actor.userId`).
    - The owner bypasses the self-filter for this trigger only (`createNotifications` option `includeActorUser: true`).
  - Title: `"<agent or person> is waiting on you: \"<task title>\""`.
  - *Cost if wrong:* a stored `waiting_on` column, if the queue must name a person other than the owner or an assignee.
- **D4. Description edits without full replace.** `update_task` gains:
  - `descriptionAppend?: z.string().max(100_000)` (Markdown appended as new blocks at the end).
  - `descriptionSection?: z.object({ heading: z.string().trim().min(1).max(200), content: z.string().max(100_000), mode: z.enum(["replace", "append"]).optional() })`.
  - Section rules:
    - The section is the blocks after the first heading (any level) whose text equals `heading` (trimmed, case-insensitive), up to the next heading of the same or a higher level.
    - A missing section is added at the end as an H2 plus the content.
  - Exactly one of `description`, `descriptionAppend` and `descriptionSection`; else `"Use one of description, descriptionAppend or descriptionSection."`.
  - Concurrency and attachments:
    - The service reads and writes the description inside one transaction with `SELECT ... FOR UPDATE` on the task row, so two agents appending never lose each other's text.
    - The full-replace attachment cleanup is scoped to the replaced section: an inline image inside it that the new content no longer links is deleted. Appends delete nothing.
  - Pure module `lib/mcp/description-sections.ts` (`appendBlocks(doc, blocks)`, `replaceSection(doc, heading, blocks, mode)`). Service entry `updateTaskDescription(actor, taskId, edit)` in `task-service.ts`.
  - *Cost:* none.
- **D5. `update_comment` (write).**
  - Shape: `{ commentId: z.string(), text: z.string().min(1).max(50_000) }` (Markdown, mentions as in `add_comment`, no images).
  - Allowed only when `isMe` holds for the comment (D2) and it is not deleted; otherwise `"You can only edit your own comments."`.
  - Moves the web `editComment` rules from `app/actions/comment.ts` into `comment-service.ts` as `editComment(actor, commentId, body)`. The web action becomes a wrapper; `comment-scope` tests stay unchanged.
  - Newly mentioned users are notified, as on the web.
  - *Cost:* none.
- **D6. `notify: false` on create.**
  - `create_task` and `create_subtask` gain `notify?: z.boolean()` (default true). `false` skips only the `task_created` project-wide fan-out. Explicit assignees (`task_assigned`) and description mentions are still notified, because they name people on purpose.
  - A per-user hourly create cap: `mcp:create-hour:<userId>`, 300 per hour, next to the 30-per-minute cap, with the same fail-closed rule and message format.
  - *Cost if wrong:* `notify: false` could also cover assignees with one more condition.

### Tools

- New: `whoami`, `update_comment`. Tool count: 0.12.0 count + 2.
- Changed:
  - `get_task` comment `author.isMe` / `isOwner` / `sameOwner`.
  - `list_my_tasks` + `statusRoles`, `waitingOnMe`.
  - `update_task` + `descriptionAppend`, `descriptionSection`.
  - `create_task` / `create_subtask` + `notify`.

### Tasks

1. `whoami` and author markers (`lib/mcp/server.ts`, `comment-service.ts` mapping), tests.
2. Waiting queue service, `list_my_tasks` params, the `waiting_on_you` trigger in `setTaskStatus` and `create-notification.ts`, settings label.
3. UI: the "Waiting on you" section on My Tasks and the sidebar count.
4. Description sections module, the locked `updateTaskDescription` service, `update_task` params.
5. `editComment` service extraction and `update_comment`.
6. `notify` param and the hourly create cap.
7. Docs (`docs/mcp.md` §16, `docs/mcp-user-guide.md`, `docs/agents.md`, CLAUDE.md "Notifications" bullet for the self-filter exception).
8. Release 0.13.0.

---

## Outline: 0.14.0 (features 11 to 16)

These get their own detailed plan later. Base: `main` after `v0.13.0`. **Migration `0047_pm_integrations`** (next after 0046; re-number if another lands first, test by suffix).

### Rulings

- **E11. Duplicates and archive over MCP.**
  - `mark_duplicate` (write, idempotent): `{ taskId: z.string(), duplicateOfTaskId: z.string(), comment: z.string().max(2000).optional() }`.
    - Needs Edit. In one service call (`markDuplicate` in `task-link-service.ts`) it links `duplicate_of` (0.12.0 rules), then moves the task to its list's first `cancelled`-role status. With no such status: `"This list has no Cancelled status. Give a closed status the role cancelled first."`, and nothing changes.
    - Posts the optional comment, and logs `marked_duplicate`.
    - Why cancelled, not done: a duplicate is not finished work.
  - `archive_task` / `unarchive_task` (write, idempotent): `{ taskId: z.string() }`. They mirror the web `archiveTask` / `unarchiveTask` exactly: Edit, same activity, same notifications.
    - Logic moves into `task-service.ts` (`archiveTask(actor, taskId)`, `unarchiveTask(actor, taskId)`). The web actions become wrappers.
    - CLAUDE.md's MCP rule already allows archive tools that mirror the web. Still no delete or bulk tools.
  - *Cost:* none.
- **E12. Custom field writes.**
  - `list_custom_fields` (read): `{ listId: z.string().optional(), taskId: z.string().optional() }` (exactly one). Returns `[{ id, slug, name, type, required, options?: [{ id, label }], min?, max? }]` for the fields that apply (the existing union across scopes).
  - `set_custom_field` (write, idempotent): `{ taskId: z.string(), field: z.string().min(1).max(200).describe("Field id or slug"), value: z.unknown() }`.
    - Value per type:
      - TEXT: string up to 5000.
      - NUMBER: number.
      - CHECKBOX: boolean.
      - SINGLE_SELECT: option id or label.
      - MULTI_SELECT: array of ids or labels.
      - DATE: `YYYY-MM-DD`.
      - PERSON: a userId, or an array when the config allows.
      - `null` clears.
    - Labels resolve to option ids before the existing `validateCustomFieldValue`. Needs Edit.
    - Logic moves from `app/actions/custom-field.ts` into `lib/services/custom-field-service.ts`.
  - `get_task` gains `customFields: [{ id, slug, name, type, value, display }]`. `create_task` gains `customFields?: z.record(z.string(), z.unknown())` (keys are ids or slugs), set in the same transaction as the insert.
  - *Cost:* none.
- **E13. Git integration: GitHub only, webhooks, per-repository secrets.**
  - Receiver: `POST /api/integrations/github/[repoLinkId]/webhook`, Node runtime.
    - Verifies `X-Hub-Signature-256` (HMAC-SHA256 of the raw body, `timingSafeEqual`) with that binding's secret.
    - 404 when the platform switch is off or the binding is unknown. 401 on a bad signature. 202 after verification.
    - Processing runs in a pg-boss job `git.github-event`, because GitHub times out at 10 s.
    - The `X-GitHub-Delivery` id is stored in `git_webhook_delivery` (unique, purged after 7 days), so redeliveries are no-ops.
    - Per-binding limit: 600 events per minute (shared limiter).
  - Secrets:
    - Each repository binding gets a Kanbanica-generated secret (32 random bytes, base64url), shown once and stored AES-GCM-encrypted with `encryptSecret()` in `git_repository_link.webhook_secret_encrypted`.
    - `integration_settings` holds only the platform switch `github_webhooks_enabled` (default false; Orbit → Settings → Integrations → "GitHub webhooks"), resolved DB → `.env` `GITHUB_WEBHOOKS_ENABLED` → off.
    - Why not one instance-wide secret in `integration_settings`: every workspace admin would need it to set up their repos, and could then forge events for another workspace's repositories.
  - Binding:
    - Workspace Settings → Integrations → GitHub (Owner/Admin): add `owner/name`, see the webhook URL and the secret once, regenerate the secret, remove the binding, and toggle "Move cards automatically" (`auto_status`, default on).
    - The workspace sets a card key prefix (`workspace.card_key_prefix`, 2 to 10 uppercase letters, for example `KAN`).
    - A key is `\b<PREFIX>-(\d+)\b` (case-insensitive) in the head branch name, the PR title or the PR body. It maps to the task with that `seqNumber` in the binding's workspace.
  - Events: `ping`, `pull_request` (opened, reopened, edited, ready_for_review, converted_to_draft, closed) and `create` (`ref_type: branch`).
  - Effects:
    - Upsert `task_external_link` rows: `pull_request` with `state` and `external_id` `owner/repo#n`; `branch` with `external_id` `owner/repo:branch`.
    - With `auto_status`:
      - opened, reopened, ready_for_review → the first `in_review`-role status, only when the task's current role is null, `backlog`, `todo`, `on_hold`, `in_progress` or `blocked`.
      - closed + merged, when the body has a closing keyword (`close[sd]?|fix(e[sd])?|resolve[sd]?` + key) → `doneStatusId`.
      - Closed without merge → the link state only.
      - Never moves a task out of `done`, `cancelled` or `waiting_on_owner`.
  - Actor:
    - Rows written by the integration use `user_id = "system:github"` and meta `{ source: "github", delivery }`.
    - Readers map that id to the display name "GitHub" (a `SYSTEM_ACTORS` map in `lib/author.ts`).
    - Notifications use the same id and name, so watchers see "GitHub moved …".
  - *Cost if wrong:* GitLab later adds a provider value and a second receiver on the same tables.
- **E14. Per-type card templates.**
  - Table `task_template`:
    - Columns: `workspace_id`; `space_id` nullable (null = workspace-wide); `type` (text + CHECK, the 0.12.0 type values); `name`; `body` (Tiptap JSON); `required_sections` text[] (heading texts); `required_fields` text[] (subset of `priority`, `dueDate`, `assignee`, `tags`, `customField:<id>`); `enforce` boolean default false.
    - One template per (workspace, project or workspace-wide, type).
    - The project template wins over the workspace one.
  - On create with type X:
    - When the description is empty, the template body is used.
    - With `enforce`, missing required sections (no heading, or an empty section) or fields are refused with code `TEMPLATE_REQUIREMENTS` and a `missing: string[]` list. The model gets the fixed text `"This card type's template needs more: see missing."` plus the list. The list holds the admin-written section names, returned as data, not as error text.
  - MCP: `list_card_templates({ projectId: z.string() })` (read) returns each type's template with its Markdown body and requirements.
  - Web:
    - Project Settings → "Card templates" (Full Access) with a Tiptap editor per type, plus a workspace-wide tab in Workspace Settings (Owner/Admin).
    - The create-task modal pre-fills the body when the type changes and the description is untouched.
  - *Cost:* none.
- **E15. Narrower token scopes.**
  - `api_token.scope` and `agent.scope` (already text, no migration for values) take a ladder, each including the ones before it:
    - `read`
    - `comment`: also `add_comment`, `update_comment`, `start_session`, `end_session`
    - `tasks`: every task-level write (create, update, status, assign, tags, links, external links, custom field values, attachments, `mark_duplicate`, archive, agent assignment)
    - `write`: also the structure tools (`create_project`, `create_list`, `create_status`, `update_status`, `delete_status`, and status reordering if present)
  - Every `define` declares `minScope`. A refusal: `"This token's scope doesn't allow this tool."`. Existing tokens keep `read` / `write`.
  - The token page and agent dialog offer all four with one-line explanations.
  - *Cost:* none.
- **E16. Hierarchy: epic-as-parent, not deeper subtasks.**
  - Deeper subtasks are not cheap. One level is assumed in:
    - `createSubtask`'s nesting check
    - the List page's subtask counts and Board expansion
    - the detail subtask list
    - Trash `deleted_with_parent_id` cascades
    - `duplicateTask`'s subtask copy
    - CSV parent resolution and the Sprint views
  - So: `task.epic_id` (nullable FK `task.id`, on delete set null, index).
    - An epic is a top-level task with type `epic`. Any top-level non-epic task in the same workspace may belong to one epic, in any project the actor can edit, when the actor can view the epic.
    - The hierarchy is epic → card → subtask.
    - Changing an epic's type is refused while it has tasks: `"Remove its tasks from the epic first, or keep the type epic."`.
  - MCP:
    - `create_task` + `epicId?: z.string()`.
    - `update_task` + `epicId?: z.string().nullable()`.
    - `list_tasks` + `epicId?: z.string()`.
    - `get_task` adds `epic: { id, number, title } | null`, and for epics `epicProgress: { total, closed }`.
  - Web:
    - An Epic picker in the detail.
    - An epic chip on List and Board cards.
    - The epic's detail shows its tasks with a progress bar.
    - An "Epic" facet filter.
  - *Cost:* none.

### Schema (migration `0047_pm_integrations`)

- `task.epic_id` + `task_epic_id_idx`.
- `workspace.card_key_prefix` text nullable.
- `integration_settings.github_webhooks_enabled` boolean not null default false.
- `git_repository_link`:
  - Columns: `id`, `workspace_id` FK cascade, `provider` text CHECK `'github'`, `repo_full_name` (lowercased), `webhook_secret_encrypted`, `auto_status` boolean default true, `created_by`, `created_at`, `updated_at`.
  - `unique(workspace_id, repo_full_name)`.
- `git_webhook_delivery`: `delivery_id` PK, `repo_link_id` FK cascade, `received_at`.
- `task_external_link.external_id` text nullable + index (`workspace_id`, `provider`, `external_id`).
- `task_template` (E14), with unique (`workspace_id`, `coalesce(space_id, '')`, `type`) as a unique index on an expression.

### Tools

- New: `mark_duplicate`, `archive_task`, `unarchive_task`, `list_custom_fields`, `set_custom_field`, `list_card_templates`. Tool count: 0.13.0 count + 6.
- Changed:
  - `create_task` + `customFields`, `epicId`.
  - `update_task` + `epicId`.
  - `list_tasks` + `epicId`.
  - `get_task` + `customFields`, `epic`, `epicProgress`.
  - Every tool gets `minScope`.

### Tasks

1. Schema and migration 0047.
2. Archive services, `archive_task` / `unarchive_task`, `mark_duplicate`.
3. Custom field service extraction, `list_custom_fields`, `set_custom_field`, `get_task` / `create_task` additions.
4. Token scopes: `minScope` on every tool, token page and agent dialog.
5. Epics: service, MCP params, `list_tasks` filter.
6. UI epics: picker, chip, epic detail, filter.
7. Card templates service, enforcement in `createTask`, `list_card_templates`.
8. UI card templates: project and workspace settings editors, create-modal prefill.
9. GitHub: platform switch (Orbit), workspace bindings UI and actions, secret generation, card key prefix.
10. GitHub receiver route, delivery dedupe, pg-boss job, link and status effects, `system:github` author.
11. Docs: `docs/integrations.md` GitHub section, `docs/mcp.md` §17, `docs/task-model.md` epics and templates, `docs/permission-model.md`, the CLAUDE.md block.
12. Release 0.14.0.

---

## Preflight rulings (binding; they override the task text above)

Source: `.superpowers/sdd/2026-12-05-pm-features/preflight.md` (findings F1–F27, each with its full detail). Every finding is accepted as written there. Each implementer reads the findings tagged with its task number below.

- **Base (F3):** the base is `feat/agents-view-and-sessions` with 0.10.0 (main after PR #57) merged in. The MCP tool count is read from that base (expected 33), so 40 after 0.12.0. Tasks 1–6 start once that merge lands. Tasks 7–9 wait for the 0.11.0 final wave. Import `SESSION_UNAVAILABLE_ERROR` from wherever the base exports it. When `server.test.ts` combines the 0.10.0 name list and the 0.11.0 count, keep both checks.
- **Task 1:** F2 (pure `pickLandingStatus` / `pickDoneStatus` in `lib/status-templates.ts`), F9 (hand-order 0046: `CREATE INDEX` on task first, then ALTERs, tables and backfill, plus a test for that order; the lock lasts for the whole file), F10 (backfill all nine template names by exact name and type, ten updates), F12 (`external_id` column and a non-unique index (`workspace_id`, `provider`, `external_id`)), F18 (`normalizeRelatedPair` and a CHECK with `COLLATE "C"`), F23 (drop `task_workspace_updated_idx` and `task_workspace_type_idx`), F26 (SQL-render tests for the ordering helpers), F27 (move `STATUS_TYPES`, `DASHBOARD_CATEGORIES` and `DASHBOARD_CATEGORY_BY_TYPE` into status-templates and re-export them).
- **Task 2:** F7 (onboarding seeds get roles), F8 (`role` in `getListStatuses` and the statuses settings page select), F13 (role in `validStatusValues`, `role ?? null` under the lock, `statusColumns`), F19 (extend the `list-duplicate-limit.test.ts` harness), F18 (use `normalizeRelatedPair` in `duplicateList`).
- **Task 3:** F2 (`validate-row.ts` `resolveDefaultStatus` uses `pickLandingStatus`), F4 (`agent-assignment-service.ts` `listAgentTasks` selects `type`), F5 (a–d: `bulkUpdateStatus` ref check, duplicate refs within a moved set refused, moves in one transaction, 23505 mapped through `isExternalRefConflict` walking `.cause`, `createSubtask` refusing a ref held under another parent), F14 (`trash.ts` and `trash.test.ts`, with `inArray` rather than `ANY($ids)`), F15 (`bulkMoveTasks` uses `pickLandingStatus` on the rows it already fetched), F26.
- **Task 4:** runs after Task 3 (F19). F11 (link summaries apply `notDeleted()` and the accessible-space filter; a hidden original shows "Duplicate" with no number), F16 (build blockers from the rows already loaded; document the exception to the Global Constraint), F17 (one `refreshWorkspace` per task for a link write), F18, F19 (`wouldCreateCycle` moves to `lib/task-dependency-cycle.ts`).
- **Task 5:** F6 (`statusRoles` given → no default type filter; `externalRef` given → subtasks included and all status types, archived still excluded unless asked).
- **Task 6:** F1 (message "Pass at least one of name, color, type, dashboardCategory, position or role.", the guard covers all six fields, plus a position-only test), F4 (`type` in `list_agent_tasks` items), F13 (role in the `reorder_statuses` output), F20 (replace the stale create_task and create_list sentences; annotations for all 7 new tools; count 40), F21 (`unlink_tasks` and `remove_external_link` are Edit-gated and reversible).
- **Task 7:** F2 (create-task-modal, the list-view quick-add default and the Sprint create path use `pickLandingStatus`), F24 (Phosphor names with the `Icon` suffix).
  - Ruling: the board's reopen target also uses `pickLandingStatus`, so a reopened task goes to Todo, not Plans. This matches the owner's "Todo is where tasks land".
- **Task 8:** F11 display rule, F24 (state pill is `Badge variant="outline"` plus daisyUI color classes).
- **Task 9:** F8 (`role` in `Status` / `ListStatusesSettingsProps` and the loaders it uses).
- **Task 10:** F14, F22 (`docs/trash.md`, `docs/import-export.md`, `docs/agents.md`), F21 (update the CLAUDE.md MCP delete/archive rule text), F25 (`docs/task-model.md` notes that epic membership arrives in 0.14.0). The docs-writer applies the CLAUDE.md block.
- **Upgrade note (F9, F10):** the changelog says 0046 takes write locks for the whole migration; run it with the app stopped, or retry after a lock-timeout failure. Boards that use the template names get roles backfilled, so new tasks land in Todo and `complete_task` picks Done.
