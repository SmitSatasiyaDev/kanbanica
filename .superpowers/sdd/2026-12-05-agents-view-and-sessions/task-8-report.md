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

## Fix round 1

Merged 3d0c8b6 first (fast-forward; it already held my first commit).

1. Live is now worked out on the client. `toAgentChips` sends `working.lastSeenAt` (ISO string) instead of a boolean; `isAgentLive(agent, nowMs)` in `lib/agent-chips.ts` applies `now - lastSeenAt <= WORK_LIVE_MS` (the constant was already client-safe in `lib/agent-limits.ts`, same rule as the server's `isWorkLive`) and is false for ended sessions. The detail block, list/board/sprint chips and their tooltips all use it. `TaskAgentRow` reads `working.lastSeenAt` and ignores the server's `live`. A shared `useMinuteTick` hook (`hooks/use-minute-tick.ts`, one interval for the whole page via `useSyncExternalStore`, value rounded to the minute so server and first client render agree) re-renders them each minute. Unit tests: `isAgentLive` (inside, exactly at, one ms past the window, lapsing on a page left open, no claim, ended, ISO string, bad date).
2. Sidebar wrapper restored to `hidden sm:block space-y-5`; the inner `hidden sm:block` classes are gone. Measured at 390: the wrapper is `display: none`, so no gap.
3. Assignee cell cap: `splitBubbles(people, agents, { maxTotal, maxAgents, maxPeopleAlone })` in `lib/agent-chips.ts`. With no agents people keep their old limit of 3 plus their own "+N". With agents, at most 2 agents (1 in the narrow card) and people fill the rest of 4 (3 in the card); one "+N" covers whatever is left out (chips take it as `moreCount`). Chips also overlap like the people avatars (`-space-x-1.5`). Rendered with 3 people and 3 agents: the list cell shows 2 people, 2 agents and "+2"; chip right edge stays inside the `w-36` cell at 1440 (920 vs 963), 1024 and 768; at 390 the card row ends at 341 of 390, no page overflow. The Board card with 3 people, 2 agents and "+1" fits too (763 vs card edge 788 at 1440).
4. Chips are now a `button` (focusable, `focus-visible` ring `ring-base-content ring-offset-1`, like Task 7), so the tooltip opens on keyboard focus; verified with Tab (ring on, tooltip lists "Claude Code (api) working, ..."). I used a button, not `tabIndex` on a `role="img"`, because Biome's `noNoninteractiveTabindex` forbids the latter. Distinguishing hint: `agentInitials(names)` keeps normal initials unless two names in the same group collide; then it uses the first letter of the first word plus the first letter of the last word ("Claude Code (api)" gives "CA", "(docs)" gives "CD"), and a digit if that still collides. Applied in chips and in the detail block.
5. One shared interval (see 1) replaces the per-block interval, so the double mount in the panel costs nothing extra.
6. Non-color cue: a live agent gets a green ring around the avatar (replacing its border) as well as the dot; the tooltip and `aria-label` say "working"; the detail block keeps the words "Working now". An ended agent is dimmed and labeled "ended" in the tooltip.
7. `docs/agents.md`: "The Sprint view (list rows and board cards)."
8. `getActiveSprintView`: `agentAssignees` is non-optional in the action's task type and in `SprintTask`. The early returns (no active sprint, empty sprint) have `tasks: []`, so there is no task element to carry the field; every real task gets `toAgentChips(...)`.

Checks (Docker): `pnpm typecheck` clean, `pnpm lint:tokens` clean, `pnpm test` 172 files / 2681 tests passed. Biome: new and changed files clean (the three Biome findings in touched older files, `noJsxPropsBind`, `noUnnecessaryConditions`, `noShadow`, `noLabelWithoutControl`, are on lines I did not touch).

Rendered (BrowserOS Neo, fresh stack kanbanica-t8 on 3940, seeded by SQL, torn down): list rows at 1440, 1024, 768, 390; board at 1440 and 390; task page at all four widths (no horizontal overflow, headings checked); the inbox drawer at 768 (sidebar block with "CA"/"CD") and 390 (sidebar hidden, no gap). Lapse check: a claim last seen 29 minutes 15 seconds before page load turned off "Working now" on its own at the next minute tick, with no reload; a seeded claim 2 hours stale shows no ring or dot.

Not rendered: the Sprint list and board after this round (only typecheck and the shared component), light mode.

## Fix round 2

Merged 88d3059 (fast-forward from 9bdb28b) and ran the full check on the merged result.

1. Corner marks hidden by the next chip: each avatar in a chip row gets a descending z-index (`stack`), so earlier chips sit on top and their robot mark (bottom right) and live dot (top right) are never painted over. Rendered by eye (zoomed clone of a Board card with two live chips and "+1") in dark and light: robot mark and dot visible on both chips.
2. Enter, Space and click on a chip are swallowed (`stopPropagation`), so it only opens its tooltip. Verified by keyboard on the Backlog board and the Sprint board: the path stays put, the tooltip opens; click does nothing either.
3. Screen readers: the button is labelled "Agents on this task" and `aria-describedby` points to an `sr-only` span inside it listing each agent and its state ("Claude Code (api), working; Claude Code (docs), working; Codex session"). I did not point at the tooltip itself because its content is not mounted while closed. The button stays a button (Biome).
4. Hydration: `ServerNowProvider` (in `hooks/use-minute-tick.ts`, mounted in the workspace layout with the server's `Date.now()`) feeds `getServerSnapshot`, so the server render and the hydrating client render read the same clock instead of the client's own; after hydration the live clock takes over. The provider is a `createElement` call because the file is `.ts`. Not exercised: I did not watch the console for a hydration warning at the 30-minute edge.
5. Fallback to `workingSince`: `isAgentLive` had none, but the loader did: `loadAgentAssigneesByTask` set `lastSeenAt: row.lastSeenAt ?? row.workingSince`, which made a never-seen claim look live to the client. The loader now keeps `lastSeenAt` as `Date | null`, `AgentAssigneeView`, `AgentChipData` and `TaskAgentRow` accept null, and `isAgentLive` returns false without it. Tests: a loader test (never-seen claim has `lastSeenAt: null`, `live: false`) and `isAgentLive` / `toAgentChips` with null.
6. A fresh claim reads "Working now for less than a minute" (date-fns `formatDistance` through `formatWorkingFor`, the same helper as Task 7's "working for <duration>"); seen as "for 1 minute" on a rendered task. Left as is.
7. The "+N" is its own focusable bubble with its own tooltip and label listing the hidden people, then the hidden agents ("agent", plus "working" or "ended"). `AgentAssigneeChips` takes `hiddenPeople: string[]` instead of `moreCount`; the list row passes the names. The bubble sits `ml-1.5` so the chip row does not cover the "+".

Checks (Docker, merged): `pnpm typecheck` clean, `pnpm lint:tokens` clean, `pnpm test` 178 files / 2839 tests passed. Biome: new and changed lines clean (older findings in `task-list-row.tsx`, `agent-assignment-service.ts` and its test remain, none on lines I touched).

Rendered (BrowserOS Neo, stack kanbanica-t8 on 3940, seeded by SQL, torn down): Backlog board dark and light (zoomed card), Sprint list light 1440, Sprint board light 1440 (chips right edge inside the card, no page overflow), keyboard on board cards (Backlog and Sprint), task page at 390 (no overflow).
Not rendered: 768 and 1024 this round (unchanged layout from round 1), dark Sprint view.
