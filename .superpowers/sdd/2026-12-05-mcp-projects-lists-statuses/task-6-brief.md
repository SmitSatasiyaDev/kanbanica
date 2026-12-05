### Task 6: Release 0.9.0

**Files:**
- Modify: `package.json` (`"version": "0.9.0"`)
- Modify: `CHANGELOG.md` (new section under `## [Unreleased]`)
- Modify: `README.md` (generated image-tag block only, via `pnpm docs:sync`)

**Interfaces:** none.

- [ ] **Step 1: Bump the version** in `package.json` from `0.8.0` to `0.9.0`.
- [ ] **Step 2: Add the changelog section** directly under `## [Unreleased]`, heading `## [0.9.0] - YYYY-MM-DD` (the day PR B merges; the heading must match the version exactly, `docs/releasing.md`), with:
  - `### Added`: MCP tools `create_project`, `create_list`, `create_status`, `update_status`, `delete_status` (same permissions and safeguards as the web: Owner/Admin to create a project, Full Access for lists and statuses; a status in use, or the last closed status, can't be deleted) and `list_statuses` (a list's statuses without a task). New projects can copy the statuses of an existing project, in the create-project dialog and with `create_project`'s `copyStatusesFrom`.
  - `### Changed`: creating a project, list or status over MCP counts against the 30-per-minute create limit.
  - `### Fixed`: changing the type of a list's only closed status is refused, so every list keeps a done status. Deleting a status that only archived or trashed tasks use shows a clear message instead of failing with a server error.
  - No Upgrade notes (no migration, no env change).
- [ ] **Step 3: Sync the README block.** Run in Docker: `pnpm docs:sync && pnpm docs:check`. Expected: the generated block in `README.md` shows `ghcr.io/stack256org/kanbanica:0.9.0`; the check exits 0.
- [ ] **Step 4: Full verification for PR B.** Run in Docker: `pnpm test && pnpm typecheck && pnpm lint:tokens`, then the build command with `pnpm build`. Expected: all pass.
- [ ] **Step 5: Commit** `Kanbanica 0.9.0`, push `feat/copy-project-statuses`, open PR B against `main` (#54 + release) with the PR attribution line. After merge, CI on `main` then `release.yml` create tag `v0.9.0` and the GitHub Release; watch with `gh run watch`.

## Open questions (do not block any task)

1. `archive_status`: statuses have no archive state and no web action. Recommendation: do not build it; `delete_status` with its in-use refusal covers removal. If the owner wants it, it needs its own card: a `list_status.is_archived` column + migration, the web UI, and rules for the board, list view, sprint board and status pickers.
2. Found, not fixed: `duplicateList` copies statuses without `dashboardCategory` (`app/actions/list.ts`, status insert), so copies fall back to `"OPEN"` and skew Workspace Overview analytics. Candidate for a separate bug card.
