### Task 7 (UI): Agents page + sidebar item

**Files:**
- Create: `app/(app)/[workspaceId]/agents/page.tsx`
- Create: `components/agents/agents-view.tsx`, `components/agents/owner-group.tsx`, `components/agents/agent-task-row.tsx`
- Modify: `components/workspace/workspace-shell.tsx`

**Interfaces:**
- Consumes: `getAgentsOverview` and its types (Task 6); `AgentBadge`, `UserAvatar`; the relative-time helper used by the activity feed.
- Produces:
  - Page:
    - Signed out → `/login`. MCP off → `notFound()`. GUEST or not ACTIVE → `redirect(\`/${workspaceId}\`)`.
    - Calls `getAgentsOverview(session.user.id, workspaceId)` and renders `AgentsView`.
    - `metadata = { title: "Agents" }`.
  - Sidebar: `{ href: \`/${ws}/agents\`, label: "Agents", icon: <RobotIcon weight="fill" /> }` right after "My Tasks", when `mcpEnabled && role !== "GUEST"`.
  - `AgentsView({ workspaceId, overview })`:
    - Header "Agents", muted line "What agents are working on, what is assigned to them and what they finished. Agents register themselves when they connect. Only projects you can open are shown."
    - Filter `Select`: "Everyone" (default) / "Only mine" (keeps rows whose `ownerUserId` is the viewer).
    - The three sections in order. Within each, one `OwnerGroup` per owner with rows: header avatar + "Your agents" or "<name>'s agents" ("Deleted User's agents" for a missing name), and a count.
    - `AgentTaskRow`:
      - `#seq` + title, linked to `/${ws}/task/${taskId}`. Project name, status pill.
      - The agent: name, `AgentBadge`, muted "via <via>" when set, the label in muted italics. Assigned rows list each agent; ended ones get the "Ended" badge, muted.
      - Working: `bg-success` dot, "since <relative>", the note on a second muted line (truncated to one line). Assigned rows show a "Working now" success badge when `workingNow`. Done: "done <relative>".
    - Empty states: "No agent is working right now.", "No open tasks are assigned to agents.", "Agents haven't finished any tasks in the last 7 days."
    - A `useEffect` interval of 60 000 ms calls `router.refresh()` while `document.visibilityState === "visible"`.
- [ ] **Step 1: Build** the page, components and sidebar item.
- [ ] **Step 2: Static checks.** Run in Docker: `pnpm typecheck && pnpm lint:tokens && pnpm exec biome check <touched files> && pnpm test`. Expected: PASS.
- [ ] **Step 3: Manual check** (BrowserOS neo, local instance `pnpm db:local` + `pnpm dev`, two Claude Code sessions with personal tokens of two users):
  - Each session creates a task and calls `start_work`. Both appear under "Working now", grouped "Your agents" and "<other>'s agents", without a reload.
  - `start_session` with a name renames the row. `end_session` → the row leaves Working now, and the task stays under Assigned with "Ended".
  - Set one row's `last_seen_at` back 31 minutes in the DB → after the 60 s refresh it leaves Working now.
  - `complete_task` → the task appears under Done.
  - As a member without access to the other user's project: those rows are absent.
  - "Only mine"; dark mode; narrow width. A GUEST sees no item and is redirected.
- [ ] **Step 4: Commit** `feat(agents): Agents page`.

**Acceptance:** card item 1. A person sees, by owner, which tasks agents work on now, which are assigned to agents and what agents finished, within their own access.

---

