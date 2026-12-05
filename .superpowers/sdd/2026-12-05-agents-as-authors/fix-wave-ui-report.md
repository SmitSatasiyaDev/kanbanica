# 0.10.0 UI fix wave: report

Branch `worktree-agent-a5c2d2ce9a8c953f4`, base `ec04b8e`. All 15 items done. Rendered checks ran in BrowserOS Neo on the `kanbanica-accept10` stack (app + worker rebuilt from this worktree, DB and port 3920 kept), viewports set with CDP device metrics (1440, 1024, 768, 390).

## Per item

1. I2 server name and agent-aware warning. `components/profile/token-reveal-dialog.tsx` takes `serverName` (default `kanbanica`) and `forAgent`. `components/workspace/agent-server-name.ts` (`agentServerName`) builds `kanbanica-<slug>` (lowercase, `[^a-z0-9]+` to "-", trimmed, fallback "agent"); unit test `agent-server-name.test.ts`. Rendered: issuing a token for Agent E showed `claude mcp add --transport http kanbanica-agent-e ...` and "This token lets the agent act for you within its grants ... issue a new token."
2. I4 expiry on "Issue new token". `EXPIRY_OPTIONS` and `NEVER` are exported from `agent-form-dialog.tsx` and reused in `agents-settings.tsx`; default 90, sent as `expiresInDays` (null for Never). Rendered: dialog shows "Token expires: 90 days". The profile `api-tokens-card.tsx` keeps its own list (a user-token concern, outside the brief).
3. M5 client half. `lib/agent-constants.ts` created with `MAX_AGENTS_PER_WORKSPACE`, `AGENT_NAME_MAX_LENGTH`, `AGENT_GRANT_LEVELS`, `GrantLevel` (no DB import). `agent-form-dialog.tsx` imports from it; the duplicate `GrantLevel`, `NAME_MAX_LENGTH` and the "client file can't import" comment are gone. `agents-settings.tsx` has no duplicates (it receives `maxAgents` as a prop). `lib/agents.ts` was left untouched (the server agent owns it); it still defines the same three values until the lead reconciles.
4. M6 UI. (a) `task-activity-feed.tsx`: effect resets `authorFilter` to "all" when `hasAgentItems` goes false; `AuthorName` import moved into the sorted block. (b) `task-detail-panel.tsx` uses `reporterAgent.ownerName`, falling back to the members lookup (read through a typed cast because the server type does not carry `ownerName` yet; the cast stays valid once it does). Rendered with the fallback: "for Olivia Owner". (c) Muted line "View still allows comments and uploads." under the grant list; rendered.
5. `avatarPreviewUrl(data)` in `components/profile/avatar-preview-url.ts` (handles `{url}` and `{image}`), used by `avatar-upload.tsx`; node test `avatar-preview-url.test.ts` (4 tests).
6. Quick-actions picker. The overview payload had no first-list name, so I added `firstListName` to `WorkspaceOverviewData.projects` (see "Non-component edit") and `quick-actions.tsx` builds `copySources` from it (projects with a first list only). Rendered: Create Project dialog from the overview now shows the Statuses field.
7. BLOCKER Reporter row. `AuthorName` gets `wrapperClassName`; the Reporter row passes `wrapperClassName="min-w-0 flex-1"` and `className="min-w-0 max-w-full truncate text-xs"`. Rendered in the inbox side panel at 1440, 1024 and 768: name span 45px wide (was 3px), badge and "for Olivia Owner" visible, no horizontal overflow.
8. Agents table at 1440 (622px shell). Name cell `min-w-[12rem]`, `line-clamp-2`, `title`; Token `whitespace-nowrap`. The six columns still did not fit 622px (Token and actions stayed clipped), so "For" now sits under the name as a muted "for <owner>" line, and Projects is a muted "N projects" line under Access. Rendered at 1440: table width equals container width (622/622), no sideways scroll, all rows 65px, actions menu visible.
9. Below `sm` each agent is a stacked card: avatar, name, "for <owner>" and the actions menu on the first line, then Access ("Read and write, 1 project") and Token lines. Rendered at 390: no horizontal overflow, actions reachable.
10. Avatar after Remove. Root cause: `AvatarImage` unmounting left the shared status at "loaded", so the fallback stayed hidden. Fixed at the source in `components/ui/avatar.tsx` (the layout effect cleanup resets the status to "idle"), and the dialog avatar is keyed on has-image (`key={previewUrl ? "image" : "none"}`, not the URL, so a blob-to-server swap does not flash). Rendered: uploaded a PNG to Agent B, removed it; dialog shows "AB" initials and every table avatar shows initials without reload.
11. Notification titles. `notificationTitle(n, title)` in `notification-author.tsx` strips only the exact leading `<agentName> (agent)` to `<agentName>` when the row is an agent row; used in `notification-panel.tsx` and the inbox page. Stored titles unchanged. Unit test `notification-author.test.ts` (4 tests). Rendered at 1440 and 390: "Agent A commented on ..." with the Agent badge.
12. Badge text `text-[11px]` (was `text-2xs` = 10px).
13. Empty agent name: inline `p#agent-name-error` ("Give the agent a name."), `aria-invalid` and `aria-describedby` on the field, focus moved to it, cleared on typing; no toast. Rendered: red border, message, focused.
14. "Projects" legend now uses the label style (`font-semibold text-xs uppercase tracking-wide`); rendered, matches Name and Access.
15. 390 activity row: the "for <owner>" span is `whitespace-nowrap` (in `AuthorName`). Rendered on the task page at 390: "for Olivia Owner" stays on one line in both the activity row and the comment header.

## Non-component edits (call out)

- `app/actions/workspace-overview.ts`: one extra query (first active list name per accessible project, in sidebar order: `orderIndex`, `createdAt`, `id`) and `firstListName: string | null` on `projects`. Needed for item 6; `getWorkspaceLists` orders by name, which would mislabel the "first list" the server copies statuses from.
- `app/(app)/[workspaceId]/notifications/page.tsx`: two lines (import plus `notificationTitle(n, n.title)`). The inbox row is rendered in this page file, not in a component.
- `lib/agent-constants.ts`: created as the brief allowed.

## Checks

- Docker (node:26-bookworm-slim, only the worktree mounted): `pnpm typecheck` clean; `pnpm lint:tokens` clean; `biome format` clean on every touched file except the pre-existing formatting diff in `task-activity-feed.tsx` (not mine, left alone); full `pnpm test`: 162 files, 2332 tests passed.
- `biome check` (lint) shows many diagnostics on untouched legacy lines in the touched files; not addressed.

## Side effects on the acceptance stack

- Agent E's token was issued from the owner account to see the reveal dialog (it had none); its owner is now Olivia Owner instead of Adam Admin.
- Agent B got an avatar uploaded and removed (no net change). A test notification row was inserted and then deleted.
- Untracked scaffolding in `.superpowers/sdd/2026-12-05-agents-as-authors/`: `acceptance-compose.yml`, `.env.accept`, `ui-build.log`, `test-avatar.png`. Not committed.

## Not rendered

- Long agent names in the Reporter row (only "Agent A" was available), and the 1024 table layout (checked at 1440 and 390 only; layout is the same table below the `sm` breakpoint).
