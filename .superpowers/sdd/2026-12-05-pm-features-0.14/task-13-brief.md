### Task 13: Docs and CLAUDE.md

**Files:**
- Create: `docs/git-integration.md`.
- Modify: `docs/mcp.md`, `docs/mcp-user-guide.md`, `docs/integrations.md`, `docs/task-model.md`, `docs/permission-model.md`, `docs/agents.md`.
- `CLAUDE.md`: the docs-writer applies the block below (0.11.0 ruling) and adds `docs/git-integration.md` to the Feature Docs table.

**Content:**
- `docs/git-integration.md`:
  - Setup: Orbit switch or `GITHUB_WEBHOOKS_ENABLED`; prefix; connect; the GitHub steps.
  - Card keys and closing keywords.
  - The effects and auto-status table (Ruling 11).
  - Security: signature, replay window, rotation and grace, rate limits, logging, isolation, `APP_SECRET` rotation → regenerate.
  - The response code table (Ruling 9).
  - Troubleshooting by GitHub delivery status.
  - Tests table.
- `docs/mcp.md` new "## 17. PM integrations (0.14.0)":
  - The six tools, the changed params and outputs, the scope ladder and tool map (Ruling 17), the template `missing` JSON shape.
  - Update the §5.1 tool list and the delete/archive rule sentence (`archive_task` / `unarchive_task` mirror the web).
  - The count N + 6.
- `docs/mcp-user-guide.md` "## Epics, templates and fields": `list_card_templates` → `create_task` with sections and `customFields` and `epicId` → `set_custom_field` → `mark_duplicate`. Plus choosing a token scope.
- `docs/integrations.md`: § "GitHub webhooks switch" (DB → `.env` → off); webhook secrets in the `APP_SECRET` rotation section.
- `docs/task-model.md`: § Epics (Ruling 18, F25 note), § Card templates (Ruling 16), § Migrations (0047).
- `docs/permission-model.md`:
  - Project table: Edit gains "put tasks in epics, set custom field values"; Full Access gains "project card templates".
  - Workspace: Owner/Admin "workspace card templates, GitHub repositories, card key prefix".
  - Token scopes section.
- `docs/agents.md`: agent scopes use the ladder.

**Proposed CLAUDE.md block** (new section after "### Card Type, Refs, Links and Status Roles"):

```markdown
### Epics, Card Templates, Token Scopes and GitHub
- **Epics:** `task.epic_id` (self FK, `ON DELETE SET NULL`). Members are top-level non-epic tasks; the epic is a live top-level `type = 'epic'` task in the same workspace. Readers treat an epic that is trashed, not an epic, or in a project the viewer can't open as "no epic". Logic in `lib/services/epic-service.ts`. One level of subtasks stays the rule.
- **Card templates:** `task_template` (project row wins over workspace row, one per type). `applyCardTemplate` runs in `createTask`/`createSubtask` for every actor: empty description gets the body; `enforce` refuses with `code: "TEMPLATE_REQUIREMENTS"` and `missing`. Duplicates, list copies and CSV import are exempt. A repeat create by `externalRef` returns before the template check.
- **Custom field values:** `lib/services/custom-field-service.ts` for web and MCP; MCP value coercion in `lib/custom-fields/mcp-values.ts`.
- **Token scopes:** `read < comment < tasks < write` (`lib/token-scopes.ts`). Every MCP tool declares `minScope`; `define` refuses first. Unknown stored scopes read as `read`.
- **GitHub:** platform switch `integration_settings.github_webhooks_enabled` (nullable: DB → `GITHUB_WEBHOOKS_ENABLED` → off). Per-repository secrets in `git_repository_link`, encrypted with `encryptSecret`, shown once, 24 h grace on rotation. The webhook route verifies HMAC with `timingSafeEqual`, de-duplicates by `(repo_link_id, delivery_id)`, ignores events older than 7 days, and applies effects in the route (not a job) so `refreshWorkspace` works. Webhook writes use the system writer (`system:github`, shown as "GitHub") and only the binding's workspace. Never log bodies, signatures or secrets. See `docs/git-integration.md`.
```

- [ ] **Step 1: Write** the doc changes, checking every name, message, constant and path against the merged code.
- [ ] **Step 2: Check.** Run in Docker: `pnpm docs:check`. Expected: PASS.
- [ ] **Step 3: Commit** `docs(pm): epics, card templates, scopes and GitHub integration`.

**Acceptance:** every Ruling appears in a doc, and the CLAUDE.md block is applied.

---

