# 0.12.0 final fix wave: DOCS report

Branch `wt-12fw-docs`, commit 7fdc2ec on top of 03736b2. Only `docs/**` changed. `docs:check` (`node scripts/sync-readme.mjs --check`, node:26-bookworm-slim container, volume `kanbanica-12fwdocs-node-modules`, removed afterwards) passed. `grep -rn "CHECK AFTER FINAL WAVE" docs/` is empty.

Line numbers are in the files after the commit.

| Item | File and line |
|---|---|
| 1. Hidden counts split | `docs/task-model.md:199` (MCP `links.hiddenCount` counts blockers, web `hiddenLinkCount` is related and duplicate only), marker deleted (was 217). `docs/permission-model.md:101`. `docs/mcp.md:764` ("blockers included", plus the web count note). `docs/mcp-user-guide.md:118` ("blockers included"). |
| 2. Board complete/reopen | `docs/task-model.md:73` (toggle; a drag goes to the column dropped on). |
| 3. Done, never Cancelled | `docs/task-model.md:74` (`done`-role status, else first CLOSED). Also `:75`: the close-sprint "Mark all done" uses `doneStatusId` (BE item 6). |
| 4. Panel wording | `docs/task-model.md:206` ("task panel (inbox and deep link)"). |
| 5. Restore retry markers | `docs/trash.md:41` and `:72-74`, `docs/task-model.md:134`. Exact string "Some tasks changed while restoring. Try again." Markers removed. `docs/trash.md:75-76`: the "bound one by one with `sql.join`" bullet is now a neutral statement (no bind parameter per task), see concerns. |
| 6. Upgrade note | `docs/task-model.md:288` (OPEN status before "Todo"; clear the role to restore the old landing). |
| 7. UI and BE rulings | `docs/task-model.md:57` (status settings: "Role: ..." only when it differs from the name, one-line helps, Escape). `:105` (short template label). `:108` (onboarding uses `DEFAULT_STATUSES`, template colors). `:169` (trashed link ends count as absent, own trashed `duplicate_of` replaced; BE item 2). `:206` (Type row and Ref row in the properties card, view-only badge, empty save = Clear with undo, inline error texts, Escape). `:207` ("Duplicate of #N" line, inaccessible variant). `:208` (ref chip hidden under 28rem on every row, truncates, type-icon slot). `:209` (indicators focusable, tooltip on focus). `:213` (row-named accessible names, 36px). `:214` ("Link a task", SQL search, `#n` or `n`, up to 10; BE item 8). `:235` (activity meta only for same-project targets, read-side stripping; BE item 1). `:244` and `docs/import-export.md:135-138` (CSV unknown Type = warning, imports as `task`; epic on subtask stays an error). `docs/import-export.md`: removed the `Type "X" is invalid...` row from "Common errors", since it is no longer an error. |
| 8. Markers | none left in `docs/`. |

## Concerns

- The UI ruling's example "Full workflow (8 statuses)" counts one too few: the template has 9 statuses (`lib/status-templates.ts`). `docs/task-model.md:105` says "its name and how many statuses it has" without a number. UI should show 9.
- `docs/trash.md:75-76` (BE item 4): I could not know whether BE binds one array parameter or chunks, so the text states only the outcome (no bind parameter per task). Tighten it if BE's final approach is worth naming.
- The CSV unknown-Type warning text is BE's choice. I removed the old error row from the import-export error table and did not quote a warning message. Add one if the final text should be listed.
- The activity-meta paragraph (`task-model.md:235`) and the "Link a task" search text (`:214`) describe BE rulings 1 and 8 as stated. If BE changes the shape, re-check them.
- `CLAUDE.md` still has no "Feature Docs" row for `docs/task-model.md` (UI/docs Minor 14). That is the lead's.
