### Task 6 (UI): Agents settings page

**Files:**
- Create: `app/(app)/[workspaceId]/settings/agents/page.tsx`
- Modify: `app/(app)/[workspaceId]/settings/layout.tsx`, `components/workspace/settings-nav.tsx`
- Create: `components/workspace/agents-settings.tsx`, `components/workspace/agent-form-dialog.tsx`
- Create: `components/profile/token-reveal-dialog.tsx` (extracted from `components/profile/api-tokens-card.tsx`); Modify: `components/profile/api-tokens-card.tsx` to use it
- Modify: `components/profile/avatar-upload.tsx` (optional `uploadUrl?: string`, default `"/api/user/avatar"`, used for POST and DELETE)
- Modify: `app/(app)/[workspaceId]/api-tokens/page.tsx` (one hint line)

**Interfaces:**
- Consumes: `listAgents`, `AgentSummary`, `AGENT_GRANT_LEVELS`, `MAX_AGENTS_PER_WORKSPACE` (Task 2); the six actions in `app/actions/agent.ts`; the avatar route; `isMcpEnabled()`; `requireWorkspaceAdminPage`; `env.APP_URL`.
- Produces:
  - `SettingsNav` prop `showAgents: boolean`; item `{ label: "Agents", href: \`/${workspaceId}/settings/agents\` }` after "Limits" when true. The layout passes `showAgents={await isMcpEnabled()}`.
  - Page: `requireWorkspaceAdminPage(workspaceId)`; `notFound()` when MCP is off; loads `listAgents`, the workspace's non-archived projects (`id`, `name`, `isPrivate`, sidebar order) and `env.APP_URL`; `export const metadata = { title: \`Agents — ${PRODUCT_NAME}\` }`.
  - `TokenRevealDialog({ open, token, appUrl, onDone, title })`: the existing one-time reveal behavior unchanged (ignores outside click and Escape, hides the X, copy button + toast, filled-in Claude Code command, closes only on "I've copied it").
- Screen (copy exact):
  - Header "Agents", muted line "Agents work through MCP under their own name and avatar. Each one acts for the admin who issued its token and can only reach the projects you grant." Primary button "New agent" (disabled with tooltip "This workspace has 25 agents." at the limit).
  - `Table`: avatar (`UserAvatar` with the agent image key) + name; "For" (owner name or "Deleted User"); "Projects" (count, or "None"); "Access" ("Read only" / "Read and write"); "Token" ("Active · last used <relative>", "Never used", "Expired", or "No token"); row `DropdownMenu`: "Edit", "Issue new token", "Revoke token" (only with a token), "Delete" (error color). Empty state: "No agents yet."
  - `AgentFormDialog` (create and edit): Name (`Input`, max 60); Access (`Select`: "Read only", "Read and write", default "Read and write"); Token expires (`Select`, create only: 30 / 90 (default) / 365 days / "Never"); Projects: one row per project, name + `Select` ("No access" default, "View", "Edit", "Full access"); muted note "An agent never gets more access than the admin it acts for." Edit mode adds `AvatarUpload` with `uploadUrl={\`/api/workspaces/${workspaceId}/agents/${agentId}/avatar\`}`. Submit "Create agent" / "Save". Errors from actions go to a toast and the dialog stays open.
  - After create or "Issue new token": `TokenRevealDialog` titled "Token for <name>". "Issue new token" first asks (Dialog): "Issue a new token for <name>? The current token stops working now, and the agent will act for you from now on." Buttons "Cancel" / "Issue token".
  - "Revoke token": confirmation Dialog "Revoke <name>'s token? The agent stops working until you issue a new token." Buttons "Cancel" / "Revoke".
  - "Delete": standard confirmation Dialog (centered `TrashIcon` in a red circle, title "Delete <name>?", description "Its token stops working and its past comments and activity will show as Deleted agent. This can't be undone.", full-width "Cancel" + "Delete").
  - After each action: `router.refresh()`.
  - Personal API tokens page: muted line under the token card "Want an agent's updates to show under its own name? Workspace Owners and Admins can create agents in Workspace Settings → Agents."
- [ ] **Step 1: Build** the extraction first (`TokenRevealDialog`, `AvatarUpload.uploadUrl`), then the page, nav and components.
- [ ] **Step 2: Static checks.** Run in Docker: `pnpm typecheck && pnpm lint:tokens && pnpm exec biome check <touched files> && pnpm vitest run components app lib`. Expected: PASS, no new findings.
- [ ] **Step 3: Manual check** in the browser (BrowserOS neo) against a local instance (`pnpm db:local` + `pnpm dev`): as Admin create "Release Bot" with View on project A and Edit on project B, copy the token, upload an avatar, edit grants, issue a new token (old token gets 401), revoke, delete. As a MEMBER the nav item is absent and `/settings/agents` redirects. With MCP off in Orbit the item is absent and the page 404s. Check dark mode, `rounded-xl` surfaces, focus rings.
- [ ] **Step 4: Commit** `feat(agents): agents settings page`.

**Acceptance:** an admin manages agents end to end from Workspace Settings; the token is shown once; the personal token page behaves as before.

---

