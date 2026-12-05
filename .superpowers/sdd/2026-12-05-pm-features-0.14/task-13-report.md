# Task 13 report: docs and the CLAUDE.md block

Branch `wt-14-task13`, from `feat/pm-integrations` (f4b9aac), with `wt-14-task11` (a5a103c) merged (clean). No push.

## Result

- Docs written against the merged code (webhook handler, effects service, token scopes, MCP server, epic, template and custom field services, the Task 7 to 12 reports and the lead's notes).
- `docs:check`: `scripts/sync-readme.mjs --check` run in `node:26-bookworm-slim` with only the worktree mounted: "README's image-tag block is already in sync with package.json." The image has no corepack, so `pnpm docs:check` itself could not run there; the script is the whole command (`package.json` `docs:check`). The container, the `kanbanica-14t13-node-modules` volume and the empty `node_modules` mount point are removed.
- Nothing ran on the Mac host.

## Files changed

- Created: `docs/git-integration.md` (setup, card keys and closing keywords, effects and the auto-status table, security, response code table, troubleshooting by GitHub delivery status, data model and job, limits, tests).
- `docs/mcp.md`: header status line; `api_token.scope` row and the `Actor` type; §5.1 (six rows, the scope note, the 49 count, the delete and archive sentence); §5.2 annotations; §6 security; §13 and §14.3 scope sentences; §16 `whoami` scope values; new "## 17. PM integrations (0.14.0)" (tools table, scope ladder and tool map, `mark_duplicate`, archive, custom fields, card templates and the `missing` JSON, epics, gates and fixed errors, content notices).
- `docs/mcp-user-guide.md`: intro, token step 3, new "Choosing a token scope", tools table (49 rows, scope column), archive sentence, new "Epics, templates and fields" worked flow, agent notes (`comment` token can name a session, not `start_work`; default scope `tasks`), Safety line.
- `docs/integrations.md`: GitHub webhooks switch (getter, Orbit page, save action section, subsection, restart table); webhook secrets in the `APP_SECRET` rotation section.
- `docs/task-model.md`: title and status, pieces table, new sections Epics, Card keys, Card templates, activity rows, copying and import notes, "Not built yet", Migrations (0047 above 0046), tests table.
- `docs/permission-model.md`: workspace and project tables, rules for epics, custom field values, card templates and GitHub, "Token scopes (0.14.0)", rules for new code, tests table.
- `docs/agents.md`: scope sentences, data model row, new "PM integrations and agents (0.14.0)" (scopes, what the new tools allow, templates apply to agents, what stays with people, GitHub is not an agent), display filter note, tests table.
- `docs/trash.md`: one paragraph on trashed epics (follow-up).
- `docs/bugs/2026-12-06-solution-activity-search-finds-hidden-epic-titles.md`: "title (and, on link and `marked_duplicate` rows, its number)", dependency rows are title only.
- `lib/activity-redaction.ts`: the JSDoc of `redactHiddenActivityTargets` now lists `marked_duplicate` (comment only).

## What the docs say, where the lead notes asked for it

- User guide: default scope `tasks`; a `comment` token can name a session but not `start_work` (also in `mcp.md` §14.3, `agents.md`, `permission-model.md`).
- Tool count 49 (43 + 6) everywhere; `archive_task` and `unarchive_task` replace the "only `delete_status`" sentence in `mcp.md`.
- Extra output keys: template refusal JSON with `notice`, `mark_duplicate` `note`, `notice` on both list tools, name caps (200) and description cap (1000).
- Webhook order with the IP peek before the id check, a 429 for a bad id logs `binding=-`, `last_delivery_at` is telemetry (no `updated_at`, no refresh).
- Stale PR events after a merge or close are a full no-op. A merge never moves to a `cancelled`-role status.
- Troubleshooting: switch off hides the Integrations page, so turn it on in Orbit to manage or remove; no card key prefix means every event is ignored.
- Redaction: `link_*`, `dependency_*`, `marked_duplicate` (exact) and `epic_changed`; search never matches the first three, epics only while visible; the reader's own project counts as open when archived.
- CI: the "Real Postgres" rows name the opt-in tests and flags (seven CI steps: waiting queue, activity redaction, card template, custom field, epic, git binding, git effects).
- Final-wave UI: remove confirmation described as Cancel plus a filled red button (label not named); "N of 20 repositories connected" always shown; copyable Payload URL per repository. Template text alignment is not mentioned.
- `0047` appears in `docs/task-model.md` § Migrations only (plus the CHANGELOG and DEPLOYMENT text below). `git-integration.md` says "the 0.14.0 migration (`pm_integrations`)".

## CLAUDE.md edits for the lead

### 1. New section after "### Card Type, Refs, Links and Status Roles"

```markdown
### Epics, Card Templates, Token Scopes and GitHub
- **Epics:** `task.epic_id` (self FK, `ON DELETE SET NULL`). A member is a top-level non-epic task; the epic is a live top-level `type = 'epic'` task in the same workspace. Edit on the member's project, View on the epic's; cross-project is allowed. Readers treat an epic that is trashed, not an epic, or in a project the viewer can't open as "no epic" and never send the raw id (use `loadEpicSummaries`, `epicIsVisibleSql`, `noEpicSql`; decide the project from the list, never `task.spaceId` alone). A new path that copies tasks decides what happens to `epic_id`. Logic in `lib/services/epic-service.ts`. One level of subtasks stays the rule (epic → card → subtask).
- **Card templates:** `task_template` (project row wins over workspace row, one per type). `applyCardTemplate` runs in `createTask`/`createSubtask` for every actor, before the transaction: an empty description gets the body; `enforce` refuses with `code: "TEMPLATE_REQUIREMENTS"` and `missing`. Duplicates, list copies, CSV import and the onboarding sample are exempt. A repeat create by `externalRef` returns before the template check. Only web actors write templates (project: Full Access, workspace: Owner/Admin). A new task-creating path outside those two functions decides whether templates apply.
- **Custom field values:** `lib/services/custom-field-service.ts` for web and MCP (web wrappers pass `coerce: false`); MCP value coercion in `lib/custom-fields/mcp-values.ts`. A new validator message that may reach MCP must match `FIELD_VALUE_MESSAGE_PATTERN`.
- **Token scopes:** `read < comment < tasks < write` (`lib/token-scopes.ts`). Every MCP tool declares `minScope`; `define` refuses first, before the agent refusals, the session check and the rate limits. A tool is read-only exactly when its scope is `read`. Unknown stored scopes read as `read`. A new tool adds itself to `TOOL_SCOPES` in `lib/mcp/server.test.ts`. The tool count is 49.
- **GitHub:** platform switch `integration_settings.github_webhooks_enabled` (nullable: DB → `GITHUB_WEBHOOKS_ENABLED` → off). Per-repository secrets in `git_repository_link`, encrypted with `encryptSecret`, shown once, 24 h grace on rotation; only Owner/Admin through the web. The webhook route (`app/api/integrations/github/[repoLinkId]/webhook`) is a named exception to "API routes check session first": it verifies the HMAC with `timingSafeEqual`, de-duplicates by `(repo_link_id, delivery_id)` and by body hash, ignores pull request events older than 7 days, and applies effects in the route (not a job) so `refreshWorkspace` works. Check order: platform switch → IP failure bucket peek (429) → id shape → declared length → content type → binding → body → signature → binding limit → headers → JSON → repository → event → claim → apply. The per-IP bucket counts failed requests only. `git_webhook_delivery` is a delivery log keyed by `received_at` (no `created_at`/`updated_at`), pruned after 8 days by `git.delivery-prune`. `last_delivery_at` is telemetry (no `updated_at`, no refresh). Webhook writes use the system writer (`system:github`, shown as "GitHub") and only the binding's workspace: `applySystemStatusChange` and `upsertExternalLinkRow` are the only system writes. A new system writer id goes in `SYSTEM_ACTORS` (`lib/author.ts`), and every reader of activity or notification rows passes the user id to `authorDisplay`. Never log bodies, signatures or secrets. See `docs/git-integration.md`.
```

### 2. Replace the delete and archive sentence in "MCP Server & API Tokens" → Rules

Old: "Delete and archive tools are allowed (today only `delete_status`; statuses have no archive state, so there is no `archive_status`) when they enforce exactly the same permission and safeguards as the matching web action."

New: "Delete and archive tools are allowed (today `delete_status`, `archive_task` and `unarchive_task`; statuses have no archive state, so there is no `archive_status`; nothing deletes a task) when they enforce exactly the same permission and safeguards as the matching web action."

### 3. Same bullet: replace "read-scope tokens are refused on every mutation."

New: "Tokens have a scope, `read < comment < tasks < write`; each tool declares its `minScope` and a lower token is refused before any rate limit (a read-scope token on any mutation, as before)."

### 4. Other one-line edits

- "Database" bullet "All tables have `createdAt` and `updatedAt`": append "Exception: `git_webhook_delivery` is a delivery log keyed by `received_at`."
- "Auth" bullet "All API routes check session first, return 401 if missing.": append "Exception: the GitHub webhook route authenticates by HMAC (see GitHub)."
- "Account Deletion" → "Comments & activity logs are NOT deleted": append "`git_repository_link.created_by` and `task_template.created_by` are plain text with no FK, safe when orphaned. `system:github` is a plain author id, not a user."
- "Feature Docs" table: change the task model row to "Task model (types, refs, links, status roles, epics, card templates)" and add `| GitHub integration | `docs/git-integration.md` |`.
- "Integrations" section: add one clause to the resolution-order paragraph: "`github_webhooks_enabled` is a nullable boolean like `password_signup_enabled`; no restart."

## CHANGELOG lines for 0.14.0

```markdown
## [0.14.0] - <release date>

### Added
- Epics. A card can belong to an epic from a picker on the task page and panel, or with
  `epicId` over MCP. An epic shows its tasks with a progress bar, and cards show an epic
  chip on List and Board, with an Epic filter. Epics and their members can sit in
  different projects, and people see only the epics in projects they can open.
- Card templates. An admin gives each card type a starting description and can require
  sections and fields (Project Settings and Workspace Settings → Card templates). With
  Enforce on, a card can't be created until its required sections have their own text
  (a screenshot alone doesn't count) and its required fields are set. A refused create
  says what to do, for example "add your own text under Steps to reproduce; set
  Priority." The create-task dialog fills the template in when the Type changes and
  shows the requirements under the title. Template text keeps its alignment. A
  project's template wins over the workspace's, and a project page previews the
  inherited one. The rule applies to people and agents alike.
- Card keys. Set a Card key prefix in Workspace Settings → General, and every card has a
  key like `KAN-123`, shown on the task and copyable.
- GitHub integration. Connect a repository in Workspace Settings → Integrations and
  pull requests and branches that name a card key link to the card. Cards can move to In
  Progress, In Review and Done by status role (a switch per repository). Each
  repository has its own webhook secret, shown once and rotated with a 24-hour overlap.
  An instance admin turns it on in Orbit → Settings → GitHub webhooks. It is off by
  default.
- Token scopes. Tokens and agents now have four scopes: Read only, Read and comment,
  Read and edit tasks and Full access. Each includes the ones before it.
- MCP: `mark_duplicate`, `archive_task`, `unarchive_task`, `list_custom_fields`,
  `set_custom_field` and `list_card_templates`; `epicId` on `create_task` and
  `update_task`; `customFields` on `create_task` and `create_subtask`; `epicId` on
  `list_tasks`; and `key`, `epic`, `epicProgress` and `customFields` on `get_task`. The
  server now has 49 tools.

### Changed
- A new API token defaults to Read and edit tasks. Tokens and agents you already have
  keep their power: Read only is unchanged, and the old Read and write is now called Full
  access.
- Archiving or unarchiving a task that is already in that state no longer writes a second
  activity entry.
- Every card creator, including agents, is now held to the card template of the card's
  type.

### Fixed
- Dialogs no longer leave a strip at the bottom of the screen uncovered by the overlay.
- The On and Off badges in Orbit settings, and the progress bar and filter chips on
  small screens, meet contrast and tap-target sizes.

### Upgrade notes
- Migration `0047_pm_integrations` runs automatically on start. It adds `task.epic_id`,
  `workspace.card_key_prefix`, `integration_settings.github_webhooks_enabled` and the
  tables `task_template`, `git_repository_link` and `git_webhook_delivery`. It deletes
  nothing. It takes a short lock on `task` and gives up after 5 seconds, so stop the app
  first or run it again at a quieter time. See `DEPLOYMENT.md`.
- GitHub webhooks are off until you turn them on. They need a public `APP_URL` and a proxy
  that passes POST bodies up to 2 MiB. See `docs/git-integration.md`.
- A new job, `git.delivery-prune`, deletes old webhook delivery records daily. The worker
  must be running.
- Subtasks that sit under an epic from 0.12.0 are not converted into epic members.
```

(The two Fixed lines describe released components changed by the UI tasks. Check them against v0.13.0 before the release: Dialog overlay `m-0` is in `components/ui/dialog.tsx`; the On/Off badge is `components/orbit/settings/on-off-badge.tsx` and applies to the MCP, Authentication and Notifications forms that shipped before. Drop a line if you consider it noise.)

## DEPLOYMENT.md section for the lead

Add after "### Upgrading to 0.13.0 (no migration)":

```markdown
### Upgrading to 0.14.0 (migration 0047, PM integrations)

Back up first, as in § 7. Migration `0047_pm_integrations` deletes no rows and changes no existing value, but it adds a column and a constraint to `task`. It runs automatically on start: the compose `migrate` service does this. On other platforms, run `pnpm db:migrate:prod` with the new image before starting the app. The worker must be running: it schedules the daily `git.delivery-prune` job. What to expect while it runs:

- It limits its own lock waits. The first statement is `SET LOCAL lock_timeout = '5s'`. If a lock can't be taken within 5 seconds, the statement fails, the migration rolls back and nothing is half applied. Run it again at a quieter time, or stop the app first. The setting lasts until the end of the migration transaction. The migrator applies all pending migrations in one transaction, so when you skip several releases, the migrations after 0047 get the same 5-second limit.
- What it adds to `task`: the nullable `epic_id` column, a partial index on it, a self foreign key (`ON DELETE SET NULL`) and a CHECK that a task is not its own epic. The `ADD COLUMN` takes an `ACCESS EXCLUSIVE` lock on `task`, held until the whole file finishes, so reads and writes on `task` wait for that time. It is short on most instances and grows with the number of rows in `task`.
- What else it adds: `workspace.card_key_prefix` (nullable, with a CHECK), `integration_settings.github_webhooks_enabled` (nullable) and three empty tables, `task_template`, `git_repository_link` and `git_webhook_delivery`. No backfill.

What changes for people on the instance:

- Tokens and agents keep what they could do. A token that was Read only stays Read only, and Read and write is now called Full access. New tokens default to "Read and edit tasks".
- Card templates start empty, so nothing changes for card creation until an admin saves a template with Enforce on.
- GitHub webhooks are off. To use them, turn them on in Orbit → Settings → GitHub webhooks (or set `GITHUB_WEBHOOKS_ENABLED=true` while the switch has never been saved). `APP_URL` must be reachable from GitHub, and the proxy must pass POST bodies up to 2 MiB (the nginx example's `client_max_body_size 45m;` is enough). The webhook's per-IP failure limit needs the client IP header of § 6 ("Client IP and rate limiting"); without it that limit is skipped, and the per-repository limit still applies.
- Rotating `APP_SECRET` also makes each repository's webhook secret unreadable. The webhook answers 503 until you open Workspace Settings → Integrations and choose "Regenerate secret" for each repository, then paste the new secret into GitHub. See `docs/integrations.md` § 5.

A local development database that applied an earlier draft of 0047 must be reset (`pnpm db:reset`, which deletes local data), because the migration was edited after it first ran.
```

## Open questions

1. The remove-repository button label after the final wave (the code today is an outline "Remove"; the notes say a filled destructive layout). The docs say "Cancel and a filled red button" and don't name the label. Update if it becomes "Delete".
2. Resolved in the follow-up (merge of `feat/pm-integrations` at 346eed4): template bodies keep `textAlign` (`left|center|right|justify` on paragraphs and headings, also accepted in MCP descriptions); link `class`, `target`, `rel` and the ordered list `type` are stripped on save. Documented in `docs/task-model.md` § Card templates and `docs/mcp.md` §17.6, along with the new refusal wording, the quick-add sentence, the create dialog layout, the 20-section limit with its count, the inherited-template preview and the project delete text. `docs/trash.md` gained the trashed-epic line (open question 4 is closed).
3. Ruling 1 says "0047" appears in exactly two places. The CHANGELOG and `docs/task-model.md` have it; the DEPLOYMENT.md text above also names it, as the 0.11.0 to 0.13.0 sections do. Rename mechanically if the number changes.
4. Closed: `docs/trash.md` now says a trashed epic reads as "no epic" on its members until restored.
5. `pnpm docs:check` was run as its underlying script (no corepack in `node:26-bookworm-slim`).
6. The two CHANGELOG "Fixed" lines depend on the final wave landing (Dialog `m-0`, On/Off badge, mobile tap targets). Drop them if the final wave drops those.

## Worth remembering (project map lines for the lead)

- `docs/git-integration.md`: the GitHub integration spec (setup, card keys, effects table, security, response codes, troubleshooting). Add to the CLAUDE.md Feature Docs table.
- `docs/mcp.md` §17 is the 0.14.0 section (scopes, six tools, templates, custom fields, epics); `docs/task-model.md` holds Epics, Card keys, Card templates and the 0047 migration.
- Cleanup duty: a new MCP tool updates the scope map table in `docs/mcp.md` §17.2, the tool table in `docs/mcp-user-guide.md`, and the count (49 today) in `docs/mcp.md`, the guide and the CHANGELOG.
