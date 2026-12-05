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

