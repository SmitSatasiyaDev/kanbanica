### Task 8 (UI): Task surfaces (chips, agents block, feed labels, author `via`)

**Files:**
- Create: `components/common/agent-assignee-chips.tsx`
- Modify: `components/common/author-name.tsx` (`via`)
- Modify: `components/task/task-detail-panel.tsx` (the "Agents" block under Assignees)
- Modify: `components/task/task-activity-feed.tsx` (labels; pass `agentVia`), `components/space/space-activity-feed.tsx`, `components/workspace-overview/recent-activity-feed.tsx`, `components/notifications/notification-panel.tsx`, `app/(app)/[workspaceId]/notifications/page.tsx` (pass `actorAgentVia`)
- Modify: `app/(app)/[workspaceId]/[spaceId]/list/[listId]/page.tsx` (`loadAgentAssigneesByTask` after the existing selects), `.../_components/list-view.tsx`, `.../_components/board-view.tsx`, `components/task/task-list-row.tsx`
- Modify: `app/actions/sprint.ts` (sprint list loader adds `agentAssignees`, loaded last), `components/sprint/sprint-list-view.tsx`

**Interfaces:**
- Consumes: `loadAgentAssigneesByTask`, `AgentAssigneeView`, `removeAgentAssigneeAction` (Task 3); `agentAssignees` on the task detail (Task 3, with `working` from Task 4); `AuthorDisplay.via` (Task 1); `agentVia` / `actorAgentVia` (Task 6).
- Produces:
  - `AgentAssigneeChips({ agents: Pick<AgentAssigneeView, "agentId" | "name" | "ended" | "working">[], max?: number })`: initials avatars with a `RobotIcon` corner mark (non-ended first, ended at 50% opacity), a small `bg-success` dot on live working, then "+N". A `Tooltip` lists names with "working" / "ended". Rendered after the people avatars in List rows, Board cards and Sprint list rows (`max` 2).
  - `AuthorName`: when `display.via` is set, the muted line reads "via <via> · for <onBehalfOf>". Otherwise unchanged.
  - Detail panel "Agents" block (shown when `agentAssignees.length > 0`). One line per agent: avatar, name, `AgentBadge`, muted "via …" and "for <owner>", then the label.
    - Live work: "Working now · since <relative>", with the note below.
    - Ended: the "Ended" badge.
    - With Edit: a remove `Button` (ghost, `XIcon`, tooltip "Remove from task") calling `removeAgentAssigneeAction`, toasting `res.error`, then reloading.
  - Feed labels:
    - `agent_assignee_added` → "took this task".
    - `agent_assignee_removed` → "stepped off this task" for an agent actor; "removed <agent_name> from this task" for a person.
    - `agent_work_started` → "started working on this", plus the note in quotes when present.
    - `agent_work_stopped` → "stopped working on this" (`reason: "completed"` → "finished working on this").
- [ ] **Step 1: Build** the chips and `AuthorName` first, then the panel block, feed labels, list/board/sprint loaders and rows.
- [ ] **Step 2: Static checks.** Run in Docker: `pnpm typecheck && pnpm lint:tokens && pnpm exec biome check <touched files> && pnpm test`. Expected: PASS, with the `app/actions/sprint*` and list tests unchanged.
- [ ] **Step 3: Manual check** (BrowserOS neo, local instance, a Claude Code session):
  - The session creates a task. The List row, Board card, Sprint list row and task panel show its chip.
  - `start_work` → green dot and "Working now". `stop_work` → the dot goes away.
  - A person with Edit removes the agent and the feed says "removed … from this task" under the person's name.
  - A comment from a session on a named agent's token shows "via <agent> · for <owner>".
  - A View-only member sees no remove button. Dark mode and narrow width.
- [ ] **Step 4: Commit** `feat(agents): agent assignees and working-now on task views`.

**Acceptance:** card item 3. Anyone viewing a task, list, board or sprint list sees which agent session is on it and whether it is working now.

---

