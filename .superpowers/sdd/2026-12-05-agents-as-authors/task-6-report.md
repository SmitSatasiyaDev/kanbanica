# Task 6 report: Agents settings page

Status: DONE (with listed gaps). Worktree `.claude/worktrees/agent-a0d2f6683eeb5945b`, branch `worktree-agent-a0d2f6683eeb5945b`, commit a528910. Not pushed.

## Built
- `components/profile/token-reveal-dialog.tsx`: `TokenRevealDialog({ open, token, appUrl, onDone, title })`. Same behavior as before: Escape, outside click and X ignored; copy buttons with toast; filled-in Claude Code command; closes only on "I've copied it". Default title "Copy your token".
- `components/profile/api-tokens-card.tsx`: create form is now its own dialog; on success it closes and `TokenRevealDialog` opens.
- `components/profile/avatar-upload.tsx`: optional `uploadUrl` (default `/api/user/avatar`) for POST and DELETE; optional `label` (default "Profile photo"). The agent route returns `{ image: key }`, not `{ url }`, so the preview now also handles `data.image`. For a non-default `uploadUrl`, remove does `router.refresh()` instead of `window.location.reload()` (a reload would drop the surrounding dialog's edits).
- `components/workspace/settings-nav.tsx` (`showAgents`), `settings/layout.tsx` (`showAgents={await isMcpEnabled()}`).
- `app/(app)/[workspaceId]/settings/agents/page.tsx`: admin guard, `notFound()` when MCP is off, `listAgents`, non-archived projects in sidebar order, `env.APP_URL`, metadata title.
- `components/workspace/agents-settings.tsx`: header, New agent button (aria-disabled plus tooltip at the limit), table, row menu, empty state, reveal and the three confirmations (issue / revoke / delete).
- `components/workspace/agent-form-dialog.tsx`: create and edit; fields remount per open, so each open starts from saved values.
- `app/(app)/[workspaceId]/api-tokens/page.tsx`: hint line.

## Decisions to know about
- Client files cannot import `lib/agents.ts` (it imports the DB client). `MAX_AGENTS_PER_WORKSPACE` is passed as the `maxAgents` prop; the name limit (60) and grant levels are duplicated as local constants with a comment.
- "Issue new token" has no expiry control in the brief, so it sends 90 days.
- Grants on archived projects are not listed in the form; the form keeps them on save so access is not silently dropped. The "Projects" count counts listed projects only.
- Revoke and delete share the centered confirmation layout (Prohibit icon for revoke, Trash for delete); issue uses the normal left-aligned dialog.
- The setup command in the reveal dialog still says `kanbanica` as the server name, so a second agent on the same machine would collide. Left unchanged per "behavior unchanged"; worth a follow-up (server name prop).

## Checks (Docker, worktree mounted only)
- `pnpm typecheck`: clean. `pnpm lint:tokens`: clean.
- `pnpm vitest run components app lib`: 141 files, 2185 tests passed.
- Biome on touched files: only rule families already present in the repo's existing code remain (`noJsxPropsBind`, `noLeakedRender`, `noLabelWithoutControl` for Label + Select). Format, import order and import-type findings fixed on the new files.
- Containers `kbn-t6-*` and network removed.

## Rendered check (BrowserOS, local instance on a throwaway Postgres, dark theme, 1728 px window)
Verified: nav item shows; empty state; create dialog (long private project name truncates, lock icon); create "Release Bot" with View on one project and Edit on another; reveal dialog ignores Escape and outside click; row shows count 2, "Read and write", "Never used"; edit dialog opens with grants prefilled; issue-new-token confirm then reveal; revoke confirm then row shows "No token" and the menu drops "Revoke token"; delete confirm then empty state; personal token create flow still works with the extracted dialog; hint line on the personal tokens page; with MCP off the nav item is gone and `/settings/agents` shows Not found.
Fixed from what I saw: dialog overflowed to the right with a long project name (grid min-width); table pushed the row menu out of the card (cell nowrap, card padding).

## Not verified
- Avatar upload and remove through the dialog (needs a file picker; the route and the preview handling are untested in the browser).
- Light theme, widths 1024, 768 and 390, keyboard focus rings by eye, MEMBER redirect, the 25-agent limit tooltip, "Expired" and "Active · last used" token states, expiry and permission errors toasts.
- The desktop table is tight: at the settings shell's fixed 622 px content width, the agent name and "Never used" wrap onto two lines.
- The browser shares cookies across localhost ports, so another agent's app signed me out once; I signed in again.

## Worth remembering
Project map lines: `components/workspace/agents-settings.tsx, agent-form-dialog.tsx: Workspace Settings > Agents UI`; `components/profile/token-reveal-dialog.tsx: one-time token reveal dialog (personal tokens and agents)`; `app/(app)/[workspaceId]/settings/agents/page.tsx: agents page`.
