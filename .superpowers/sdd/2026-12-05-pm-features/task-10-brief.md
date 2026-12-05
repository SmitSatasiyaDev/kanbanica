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

