# Task 7 report: author display, agent badge, feed filter, inbox, reporter

Status: DONE_WITH_CONCERNS (not rendered in a browser). Branch `worktree-agent-a609c143fa18af916`, base c079beb. Not pushed.

## Built
- `components/common/agent-badge.tsx`: `AgentBadge({ className? })`, `Badge variant="outline"` + `RobotIcon` + "Agent". The Badge primitive strips border and padding, so the badge adds `rounded-md border border-base-300 px-1.5 py-0.5 text-2xs text-base-content/70`.
- `components/common/author-name.tsx`: `AuthorName({ display, className? })` (human: plain span with `className`; agent: name, `AgentBadge`, muted "for <owner>"), plus two helpers for the activity read models: `actorAuthor(row, humanFallback?)` and `actorAvatarProps(row, display)`. The `actorAgent*` fields are optional, so a cached payload without them reads as human.
- `components/notifications/notification-author.tsx`: `notificationAuthor`, `notificationAvatar`, `NotificationAgentNote` (badge, "for <owner>" and a dot at the start of the meta line; the title already names the agent).
- Task activity feed: comment header and `ActivityRow` use `authorDisplay` and `AuthorName`; filter `Select` ("All activity", "People", "Agents", `size="sm"`) shown only when a loaded comment or activity row has an `agentId`. It filters top-level items only; replies are not filtered. Empty states "Nothing from agents yet." / "Nothing from people yet." If the agent items disappear, the filter resets to "all" and the control hides.
- Bell panel and Inbox page: agent avatar, badge, "for <owner>". Human rows are unchanged (the page keeps its initials-only avatar for humans).
- Space Activity and Workspace Overview rows show the badge. Overview grouping now includes the agent id in the group key, so an agent's run never merges with its owner's.
- Task detail panel Reporter: reads `reporterAgent` from the detail payload; agent shows avatar + name + badge + "for <owner>". Human fallback stays "Unknown". The full task page has no separate reporter (grep: only `task-detail-panel.tsx`).

## Behavior notes
- Deleted agent: "Deleted agent" (from `authorDisplay`), no image. Deleted user: "Deleted User" (the comment header used to say "Unknown" for a comment with no name and no email; it now says "Deleted User").
- Activity row with no name and no email: was "System" in the task feed; now "Deleted User" (the server already falls back to that).

## Checks (Docker, node:26-bookworm-slim, `--rm`, none remain)
- `pnpm typecheck`: clean.
- `pnpm lint:tokens`: clean.
- Biome on the 3 new files: clean. On the 6 modified files: no new findings from my lines except patterns already used in those files (`noJsxPropsBind` on the filter `onValueChange`, `noLeakedRender` on `author.image &&`, same shape as the code it replaced); the import-order findings I introduced were fixed. The modified files already carry about 170 findings from before.
- Full `pnpm test`, once at the end: 159 files, 2308 tests passed.
- No component tests: vitest here is `environment: node` and only collects `*.test.ts`, and the brief asked for none.

## Not verified (needs the UI reviewer)
- Nothing was rendered. I did not start the app: no instance with this branch's migration and an agent was available, and the running `kanbanica-accept` stack belongs to another build. Unseen: badge look (the primitive strips outline styling, so the border is mine), wrap of name + badge + "for <owner>" at 390/768, the filter `Select` in the drawer and the full-page variant, dark mode, the bell panel meta line wrap, Reporter row in the narrow side column, "Deleted agent" rows.
- Manual steps from the brief (agent comments, assigns, mentions, deletion) were not run.

## Concerns
- `AgentBadge` text is `text-base-content/70` at 11px (`text-2xs`); check contrast in both themes.
- Comment header container changed from nowrap to `flex-wrap` so a long agent name plus badge wraps at 390 instead of overflowing. Human rows are unaffected visually unless the line was already too long.

## Files
Created: `components/common/agent-badge.tsx`, `components/common/author-name.tsx`, `components/notifications/notification-author.tsx`.
Modified: `components/task/task-activity-feed.tsx`, `components/task/task-detail-panel.tsx`, `components/notifications/notification-panel.tsx`, `app/(app)/[workspaceId]/notifications/page.tsx`, `components/space/space-activity-feed.tsx`, `components/workspace-overview/recent-activity-feed.tsx`.

## Project map
`.claude/memory/reference-project-map.md` read failed: "cat: .claude/memory/reference-project-map.md: No such file or directory". Suggested lines: `components/common/agent-badge.tsx, author-name.tsx — agent badge and author name/avatar helpers for activity rows`; `components/notifications/notification-author.tsx — actor display for bell and inbox`.
