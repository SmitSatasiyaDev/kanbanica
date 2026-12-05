# Task 7 report: Agents page and sidebar item

Status: DONE. Commit 0eca693 on worktree-agent-af8f7fa0374d4f7ca (base 09e1bc1). Not pushed.

## Changes

- `app/(app)/[workspaceId]/agents/page.tsx`: signed out goes to `/login`; MCP off gives `notFound()`; a non-member or GUEST is redirected to `/${workspaceId}`. Calls `getAgentsOverview(session.user.id, workspaceId, now)`. `metadata = { title: "Agents" }`.
- `components/agents/agents-view.tsx`: header, muted line, `Everyone` / `Only mine` Select (client filter on `ownerUserId`), three sections, 60 s `router.refresh()` while the tab is visible.
- `components/agents/owner-group.tsx`: avatar, "Your agents" / "<name>'s agents" ("Deleted User's agents" when the name is null), count.
- `components/agents/agent-task-row.tsx`: `#seq` + title link, project, status pill, agent name + `AgentBadge`, "via <via>", italic label, "Ended" badge (muted row), success dot with "since", note on one truncated line, "Working now" badge on assigned rows, "done <time>".
- `components/agents/format-agent-time.ts` (+ test): relative inside 24 h, a date and time after that, in the viewer's time zone (`useTimezone`); title attribute has the full date.
- `components/workspace/workspace-shell.tsx`: "Agents" item (`RobotIcon`, fill) right after My Tasks when `mcpEnabled && role !== "GUEST"`.

## Deviations from the brief

- `AgentsView` takes one extra prop, `generatedAt` (ISO). Relative times count from the server's clock so the server render and hydration print the same text. The page passes the same `now` to the overview.
- Empty states for "Only mine" use "None of your agents are working right now.", "No open tasks are assigned to your agents.", "Your agents haven't finished any tasks in the last 7 days." The "Everyone" strings are verbatim.
- Section headers carry a count; an assigned task with more than 3 agents shows 3 and a "Show N more" button.
- After 24 h, "done" shows a date and time ("done Dec 2, 7:34 PM") instead of a relative time (dashboard-copy rule).

## Checks (Docker, node:26-bookworm-slim, pnpm 12.15.0)

- `pnpm typecheck`: clean. `pnpm lint:tokens`: clean.
- `pnpm test`: 2457 passed (3 new in `format-agent-time.test.ts`).
- Biome on `components/agents` and the page: 3 findings left, all patterns used across the repo (`noJsxPropsBind` x2, `noLeakedRender` on an `emptyMine : emptyEveryone` ternary). `workspace-shell.tsx` has 100+ older findings; I did not add new ones in kind.

## Rendered (BrowserOS Neo, throwaway stack kanbanica-t7 on 127.0.0.1:3930, torn down)

Seeded by SQL: 3 users (owner, member, guest), a public and a private project, 5 sessions + 1 named agent, working/assigned/done rows.
- 1440 dark and light, 390 dark and light: no horizontal overflow (scrollWidth equals width at 390), headings one line, long title and long note truncate, "Ended" rows muted, "Show 1 more", done by date.
- Select opens; "Only mine" gives 3 / 4 / 1 rows.
- Live refresh: set one claim's `last_seen_at` 31 minutes back and ended one session; after about 60 s Working now went from 3 to 1 with the "Only mine" filter kept.
- Member: "Your agents" first, "Olivia Owner's agents" second, private-project task absent. Guest: no sidebar item, redirected to the workspace. MCP off: 404 and no sidebar item.
- Empty states (all three) at 1440 dark.

Not rendered: keyboard focus ring on the title link and "Show more" button (code uses `focus-visible:underline`, no ring on click); two live MCP sessions driving the page end to end (rows were seeded by SQL, not created by `start_work`); a 768 and 1024 width pass.

## Concerns

- "since 12 minutes ago" is the brief's "since <relative>" taken literally; it reads a little redundant. Consider "working for 12 minutes".
- An assigned task whose agents belong to several owners lists them all under the first unended agent's owner (Task 6's rule), so another person's agent can sit in "Your agents".
- Real-time: the page relies on `RealtimeProvider` plus the 60 s poll; nothing here calls `refreshWorkspace`.
- Project map line: `components/agents/*` and `app/(app)/[workspaceId]/agents/page.tsx` are the Agents page (`AgentsView` over `getAgentsOverview`); sidebar item in `workspace-shell.tsx`.
- Memory note `reference-local-app-browser-check.md` updated and committed with the code.

## Fix round 1

Merged `abaf660` first (clean, no conflicts). All nine review items done.

1. Focus: the title link and "Show more" now have `focus-visible:ring-2 focus-visible:ring-offset-1` and no ring on mouse click. I used `ring-base-content`, not `ring-ring/20`: in dark mode `--color-ring` is a dark green (about L 29) on a near-black ground, under 3:1, and at 20% opacity it was invisible in the first render. `ring-base-content` measured rgb(240, 242, 245) on rgb(22, 26, 32). Rendered with keyboard Tab and checked on both controls.
2. Biome on `components/agents` and the page: 0 findings (the two `noJsxPropsBind` handlers became `useCallback`s; the ternary in JSX became a variable).
3. Removed `hover:bg-base-200/30` from the row.
4. Title uses `line-clamp-2` with the `title` attribute; the note stays one line.
5. "working for <duration>" ("working for 12 minutes", "working for about 4 hours") via `formatWorkingFor`; the hover title says "Since <date and time>". No test asserted the old string.
6. "Working now" and "Ended" badges are `text-xs`.
7. `visibilitychange` also calls `router.refresh()` when the tab becomes visible; the listener and interval are cleaned up.
8. Tests: pure helpers moved to `components/agents/agents-model.ts` (`groupByOwner`, `filterByOwner`, `ownerGroupTitle`, row and filter types), 10 tests in `agents-model.test.ts`, plus `formatWorkingFor`. The repo does have a page-guard pattern (`lib/page-guards.test.ts`), so the page's inline checks moved into `requireAgentsPage` in `lib/page-guards.ts` (same order: login, MCP off gives not found, guest or non-member redirects to the workspace) with 7 tests added there. The page now calls it.
9. Rendered again (fresh stack, torn down): Tab focus on title link and "Show 1 more" at 1440 dark; 1024 and 768: no horizontal overflow, headings one line, two-line titles clamp.

Checks: `pnpm typecheck` clean, `pnpm lint:tokens` clean, Biome clean on my files, full `pnpm test` 171 files, 2613 tests passed.

Concern: `lib/page-guards.ts` and its test are outside the file list in the brief; the change is additive. The status-pill contrast and the missing "for <owner>" are left as ruled.
