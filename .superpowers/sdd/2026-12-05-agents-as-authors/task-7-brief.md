### Task 7 (UI): Author display, agent badge and feed filter

**Files:**
- Create: `components/common/agent-badge.tsx`, `components/common/author-name.tsx`
- Modify: `components/task/task-activity-feed.tsx` (CommentItem header, ActivityRow, filter), `components/notifications/notification-panel.tsx`, `app/(app)/[workspaceId]/notifications/page.tsx`, `components/space/space-activity-feed.tsx`, `components/workspace-overview/recent-activity-feed.tsx`, `components/task/task-detail-panel.tsx` (Reporter), plus the full task page's reporter if it renders one (grep `reporterId` in `app/(app)/[workspaceId]/task`)

**Interfaces:**
- Consumes: `authorDisplay`, `matchesAuthorFilter`, `AuthorFilter` (Task 1); `CommentWithReplies` agent fields (Task 4); `reporterAgent` (Task 4); `TaskActivityEntry`, space-activity, overview and notification agent fields (Task 5).
- Produces:
  - `AgentBadge({ className?: string })`: `Badge` primitive, `variant="outline"`, `RobotIcon` from `@phosphor-icons/react` + text "Agent".
  - `AuthorName({ display: AuthorDisplay, className?: string })`: the name (existing font classes of each call site via `className`), then `AgentBadge` and a muted `text-base-content/60` "for <onBehalfOf>" when `display.type === "agent"`.
  - Avatars: agent rows use `UserAvatar` (or the local `avatarSrc` + `Avatar` where the file already uses raw `AvatarImage`) with `name = display.name`, `image = display.image`.
  - Feed filter: local state `AuthorFilter`, default `"all"`. A `Select` (items "All activity", "People", "Agents", `rounded-md` trigger, small size) above the feed list, rendered only when some loaded comment or activity row has an `agentId`. The `feed` memo filters top-level items with `matchesAuthorFilter(item.comment?.agentId ?? item.activity?.agentId, filter)`; replies are not filtered. Empty filtered state: "Nothing from agents yet." / "Nothing from people yet."
- [ ] **Step 1: Build** `AgentBadge`, `AuthorName`, then wire each surface listed in Files.
- [ ] **Step 2: Static checks.** Run in Docker: `pnpm typecheck && pnpm lint:tokens && pnpm exec biome check <touched files> && pnpm test`. Expected: PASS.
- [ ] **Step 3: Manual check** (BrowserOS neo, local instance, agent from Task 6 connected through Claude Code or an MCP client): the agent comments, creates a task, changes status, edits a title, assigns a member and mentions them. Expected: comment header shows the agent avatar, name, "Agent" badge and "for <admin>"; activity rows likewise; the filter appears and "Agents"/"People" split the feed; the assigned and mentioned member's inbox and bell show the agent with the badge, and the title reads "Release Bot (agent) assigned you ..."; Reporter shows the agent; Space Activity and Workspace Overview show the badge. Delete the agent: its rows read "Deleted agent". Human comments look exactly as before. Check dark mode and mobile width.
- [ ] **Step 4: Commit** `feat(agents): show agent authors with a badge and an activity filter`.

**Acceptance:** card items 2, 3 and 4 are visible in the UI; nothing changes for human-only feeds (the filter stays hidden).

---

