# Task 8 report: task surfaces (chips, agents block, feed labels, author `via`)

Status: DONE_WITH_CONCERNS (minor, see the end).

## What changed

- `components/common/agent-assignee-chips.tsx` (new): `AgentAssigneeChips({ agents, max = 2, size, className })` and `AgentAvatar`. Initials avatar with a robot corner mark, non-ended first, ended at 50% opacity, `bg-success` dot on live work, "+N", a Tooltip listing names with "working" / "ended", and an `aria-label` with the same text.
- `lib/agent-chips.ts` (new, client-safe): `AgentChipData` and `toAgentChips()`. List, board and sprint loaders send only `agentId, name, ended, working.live` to the client, so no Date or owner name rides along on every task.
- `components/task/task-agents-block.tsx` (new): one line per agent: avatar, name, `AgentBadge`, "Ended" badge, muted "via <agent> · for <owner>", label, then "Working now" + "for <duration>" + the note, only from the live claim in task detail. Remove button (ghost, `XIcon`, tooltip "Remove from task") for people with Edit; calls `removeAgentAssigneeAction`, toasts `res.error`, reloads. Duration ticks each minute while a live claim is shown.
- `lib/author.ts`: `agentByline()` ("via X · for Y" / "for Y") and `withVia()`. `AuthorName`, `NotificationAgentNote`, `actorAuthor` (via `actorAgentVia`), `notificationAuthor` use them, so every author display gets the same byline.
- `lib/activity-descriptions.ts`: labels for `agent_assignee_added` ("took this task"), `agent_assignee_removed` ("stepped off this task" for an agent, "removed <agent_name> from this task" when `meta.targetAgentId` is set, i.e. a person), `agent_work_started` ("started working on this"), `agent_work_stopped` ("stopped working on this", `reason: "completed"` gives "finished working on this"). New `activityNote()` returns the quoted note for `time_logged` and `agent_work_started`.
- Feed ruling honored (lead message): work events are worded as past events and the feed never infers a live state; "Working now" comes only from `agentAssignees[].working.live`. `agent_work_started` reads fine with no earlier assigned event.
- Surfaces: task detail panel (sidebar block at `sm`+, a compact row in the mobile properties card below `sm`), full task page (block above the description at every width), task activity feed (`agentVia`, work note), comments (`agentParentId/Name` for "via"), space activity feed (robot icon for the four events, work note), workspace overview recent activity (`actorAgentVia` carried through grouping), inbox panel and page (`actorAgentVia` in the type).
- List page: `loadAgentAssigneesByTask` runs after every existing select; chips in List rows (`task-list-row.tsx`, both the wide cell and the narrow card), Board cards, Sprint list rows and Sprint board cards. `getActiveSprintView` loads agents last.

## Tests and checks (Docker, node:26-bookworm-slim, pnpm 12.15.0)

- `pnpm test`: 2668 passed (new: `lib/agent-chips.test.ts`, `agentByline`/`withVia` in `lib/author.test.ts`, agent labels and `activityNote` in `lib/activity-descriptions.test.ts`). `app/actions/sprint-scope.test.ts` unchanged and green.
- `pnpm typecheck` clean. `pnpm lint:tokens` clean.
- Biome: new files clean. Touched files: no finding on any added or changed line; the files' older findings are untouched.

## Rendered (BrowserOS Neo, throwaway stack kanbanica-t8 on 127.0.0.1:3940, torn down, seeded by SQL)

Not driven by live MCP sessions: rows were seeded.
- 1440 dark: Board, List, task page, inbox panel with the task drawer. Agent chips with live dot, ended dimmed, "+2"; "via Release bot · for Olivia Owner" in the feed, comment and inbox; "Mia Member removed Cursor session from this task".
- Remove: clicked with the keyboard as the owner; block disappeared, feed gained "Olivia Owner removed Claude Code (api) from this task". Focus ring on the remove button (`ring-base-content`, measured rgb(240,242,245) on rgb(22,26,32)) and tooltip shown.
- View-only member: no remove button, block still visible.
- Light mode: Sprint list and Sprint board (chips), task page at 390.
- 390: task page (compact properties card with the Agents row, ended agent muted); scrollWidth equals width on task, board and sprint pages at 390 and 1440.
- Fixed after the drawer render: in the narrow sidebar "Working now / for 13 minutes" wrapped mid-phrase; now each part is nowrap.

Not rendered: 390 List rows and Board cards by eye (overflow measured only), 768 and 1024 widths, light mode of the drawer, a person with Edit who is not the owner.

## Concerns

- Session names like "Claude Code (api)" and "Claude Code (docs)" give identical initials "CC"; the tooltip tells them apart. A session-start naming convention would help.
- `getActiveSprintView` returns `agentAssignees` optional (absent for an empty sprint).
- Not added: chips on the Sprint backlog rows or closed-sprint view (out of the brief).
