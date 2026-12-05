# Task 13 (docs), lead's notes

Items the brief can't know. Each one must be reflected in the docs (or CLAUDE.md block) as stated; check every claim against the code on `feat/pm-integrations`.

## From the ledger
- `docs/mcp-user-guide.md` ~228: the default scope for a new token is now `tasks` (reword "Prefer Read only"). ~207: a `comment` token can name a session but cannot `start_work`.
- CLAUDE.md "Delete and archive tools are allowed (today only `delete_status`…)" is stale: `archive_task` and `unarchive_task` exist. The CLAUDE.md block for the lead (in your report) must replace that sentence.
- MCP tool count is 49. New tools: `list_custom_fields`, `list_card_templates`, `set_custom_field`, `mark_duplicate`, `archive_task`, `unarchive_task`. `update_task` and `create_task` gain `epicId`. Extra output keys: template refusal `notice`, `mark_duplicate` `note` (when a comment was given and commentId is null), `notice` on both list tools (see task-9-report.md "Fix round 1").
- Webhook check order (task-8-report.md "Fix round 1"): platform switch → IP bucket peek (429) → binding id shape (404, charged) → declared length → … A 429 for a bad id logs `binding=-`. `last_delivery_at` is telemetry (no updated_at, no refresh).
- Stale PR events after a merge or close are a full no-op (no move, no title change, no activity). A merge never moves a card to a `cancelled`-role status.
- Troubleshooting: with the GitHub switch off, the workspace Integrations page is not found; turn GitHub webhooks on in Orbit to manage or remove repositories. Without a card key prefix, every GitHub event is ignored (the Integrations page warns).
- `JSDoc` of `redactHiddenActivityTargets` in `lib/activity-redaction.ts` should list `marked_duplicate` (code comment; include it — you may edit that comment only). The `docs/bugs/2026-12-06-solution-*` doc says "title and number" for all families; dependency rows have a title only.
- Activity redaction covers link_*, dependency_*, marked_duplicate (exact) and epic_changed; the project search never matches those title keys for link/dependency/marked_duplicate rows (even same-project), and for epics only when the epic is visible. The reader's own project counts as open even when archived.
- Opt-in Postgres tests now run in CI (seven steps).
- Card templates: task-11-report.md describes the UI. A template body may lose text alignment on save today (pending fix); describe the rule the fix lands (the lead will tell you) or leave alignment out.

## Final-wave items that change docs (will be fixed in code; describe the fixed behavior)
- The GitHub remove confirmation uses the standard filled destructive Delete layout.
- Integrations page: "N of 20 repositories connected" always shown; copyable payload URL per repository.

## Output
- The CLAUDE.md block for the lead, the CHANGELOG lines for 0.14.0 and the DEPLOYMENT.md "Upgrading to 0.14.0 (migration 0047)" text go in your report (the lead applies them at release). Read the 0.12.0 and 0.13.0 entries for style.
