# 0.14.0 final fix wave 2: report

Branch `wt-14fw2`, from `feat/pm-integrations` (cf3b932). Work commit: 8b3cd8f. Not pushed, not merged.

## Items

1. **Bug docs.** Five pairs in `docs/bugs/`, dated 2026-12-06, titles matching:
   - `required-date-field-blocks-web-create` (`prepareCustomFieldValues`)
   - `github-webhook-moves-cards-in-archived-lists` (`findCards`, `moveCard`)
   - `merge-fallback-picks-cancelled-status` (`doneStatus` `excludeCancelled`)
   - `activity-meta-keeps-hidden-epic-ids` (`redactEpicActivity`, and the search text from item 3)
   - `enforced-template-blocks-web-subtasks` (create modal subtask mode, web `createSubtask` fields)
2. **Stale docs.** `docs/mcp.md` (the epic bullet) and `docs/task-model.md` (the Activity paragraph and the search paragraph near the end) now say readers replace a hidden epic's id with `"hidden"` and that the search matches an epic's id, title and number only while the epic is visible.
3. **`searchableActivityMeta`** (`lib/activity-redaction.ts`): the hidden side's `from`/`to` key now goes with its title and number (`array['from','from_title','from_number']`). Comment updated. Tests: `app/actions/space-activity-search.test.ts` (rendered SQL) and `lib/activity-redaction.pg.test.ts` (real Postgres: a hidden epic's id is not searchable, a visible one's is, and with the private project open it is searchable again; the old "ids still match" line for `arp-e-vis` with no project open now expects only the duplicate row).
4. **`lib/services/epic-service.ts`**: the long comment above `redactEpicActivity` is rewrapped. Text unchanged.
5. **`app/actions/task-limit-enforcement.test.ts`**: new case "passes the create form's description and assignees to the subtask". It runs the real service on the mocked db and checks the task row holds the description and the watcher and assignee rows name the new task and user. The permissions mock gained `canAccessSpace` (the assignee check needs it).

## Tests and results (Docker node:24-bookworm-slim, worktree mounted, volume `kbn-14fw2-nm`)

- Red first for item 3: `pnpm vitest run app/actions/space-activity-search.test.ts` failed on the new `array['from','from_title','from_number']` expectation, then passed after the change.
- Item 5 mutation check: with `description` removed from the action's call to the service the new test failed; with only `assigneeIds` removed it failed again; restored, it passes (`git diff` of `app/actions/task.ts` is empty).
- `pnpm vitest run lib/activity-redaction.pg.test.ts` with a throwaway postgres:16 (migrations applied, `ACTIVITY_REDACTION_PG_TEST=1`): 1 passed.
- `pnpm vitest run app/actions lib/activity-redaction lib/services/epic-service.test.ts lib/services/custom-field-service.test.ts`: 51 files passed, 1 skipped; 668 tests passed.
- `pnpm typecheck`: clean.
- `pnpm test` (full): 4830 passed, 17 skipped, no failures.
- `biome check --linter-enabled=false` on the touched TS files: one format diagnostic, in the `lib/activity-redaction.pg.test.ts` import block, which this change did not touch. Nothing in the changed lines.

Cleanup: the postgres container, its network and the `kbn-14fw2-nm` volume are removed.

## Concerns

- The merge-fallback bug text in the brief says a merge "could file a card under a `cancelled`-role status". At the base (cf3b932) the webhook already refused a Cancelled target (`3febf7d`), so the real symptom there was a missed move: a list ordered Cancelled, then a role-less CLOSED status got no move. The first webhook version did file such cards as Cancelled. The bug doc says both.
- `app/actions/sprint.ts` (~622) still calls `doneStatus(db, listId)` without `excludeCancelled`, so "mark all done" can fall back to a Cancelled status when a list has no `done` role. Not in this round's scope; I did not change it.
- The brief's "~1005" for the test in `task-limit-enforcement.test.ts` does not match that file (254 lines at the base); I added the case in the existing `createSubtask` describe block.
- This report is in the worktree copy of `.superpowers` (committed after 8b3cd8f), because the shared-checkout path is not writable from the worktree.
