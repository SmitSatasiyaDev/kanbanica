### Task 9: Release 0.10.0

**Files:** `package.json`, `CHANGELOG.md`, `README.md` (generated block via `pnpm docs:sync`)

- [ ] **Step 1:** Confirm 0.9.0 is on `main` and this branch is rebased on it; `package.json` reads `0.9.0`.
- [ ] **Step 2:** Set `"version": "0.10.0"`. Add `## [0.10.0] - <release day, YYYY-MM-DD>` to `CHANGELOG.md`:
  - `### Added`: Agents: workspace Owners and Admins create named agents in Workspace Settings → Agents, each with its own MCP token, avatar and project-level access (View, Edit or Full access, never more than the admin it acts for), revocable at any time. Agents don't take a member seat and can't sign in. Comments, created tasks, status changes, edits, assignments and notifications made through an agent's token show the agent with an "Agent" badge and "for <admin>". The task activity feed can show only people or only agents. MCP `get_task` and the notifications API mark each author as human or agent.
  - `### Changed`: Removing a member also revokes the tokens of agents that act for them in that workspace. Agent tokens can't create projects or read notifications.
  - `### Upgrade notes`: Migration `0044_agents_as_authors` adds two tables and five nullable columns; it runs automatically on start and needs no manual step. Existing comments and activity stay attributed to people.
- [ ] **Step 3:** Run in Docker: `pnpm docs:sync && pnpm docs:check && pnpm typecheck && pnpm lint:tokens && pnpm test`, then the build command with the build env vars: `pnpm build`. Expected: all PASS.
- [ ] **Step 4: Commit** `Kanbanica 0.10.0` (version, changelog and README block in the same commit). Open the PR to `main`; after merge, `gh run watch` until `release.yml` tags `v0.10.0`.

**Acceptance:** CI green on `main`; tag `v0.10.0` and the GitHub Release exist with the changelog section as body.
