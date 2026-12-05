### Task 10: Release 0.11.0

**Files:** `package.json`, `CHANGELOG.md`, `README.md` (generated block via `pnpm docs:sync`)

- [ ] **Step 1:** Confirm `v0.10.0` is tagged and this branch is rebased on `main`; `package.json` reads `0.10.0`.
- [ ] **Step 2:** Set `"version": "0.11.0"`. Add `## [0.11.0] - <release day, YYYY-MM-DD>` to `CHANGELOG.md`:
  - `### Added`:
    - Agent sessions: every MCP connection (Claude Code and other clients that keep their MCP session) registers itself as a disposable agent with no setup, and its comments, changes and tasks show under its own name with an Agent badge and "for <you>". Sessions can be named (`start_session`) and ended (`end_session`), and end by themselves after 8 idle hours.
    - Tasks an agent creates are assigned to it, and agents can take or leave tasks (`assign_agent`, `start_work`, `stop_work`, `list_agent_tasks`).
    - Agent assignees and "Working now" show on the task, List, Board and Sprint views.
    - A new Agents page after My Tasks shows, by person, what agents are working on now, what is assigned to them and what they finished in the last 7 days.
  - `### Changed`: writes made through a personal API token by a client that keeps its MCP session now show as an agent session acting for you, instead of under your own name. The MCP endpoint accepts `DELETE` to end a session.
  - `### Upgrade notes`: migration `0045_agents_view_and_sessions` adds a table, eight nullable or defaulted columns on `agent` and new indexes. It makes `agent.workspace_id` nullable and rebuilds the agent name index as a partial index. It runs automatically on start and needs no manual step. A new background job, `agents.session-sweep`, runs every 15 minutes.
- [ ] **Step 3:** Run in Docker: `pnpm docs:sync && pnpm docs:check && pnpm typecheck && pnpm lint:tokens && pnpm test`, then `pnpm build` with the build env vars. Expected: all PASS.
- [ ] **Step 4: Commit** `Kanbanica 0.11.0` (version, changelog and README block in one commit). Open the PR to `main`; after the merge, block on `timeout 170 gh run watch <id> || echo still running` until `release.yml` tags `v0.11.0`.

**Acceptance:** CI is green on `main`; the tag `v0.11.0` and the GitHub Release exist with the changelog section as the body.
