# Merge of released main (v0.13.0) into the 0.14.0 branch

Branch `wt-14-mergemain`, from `feat/pm-integrations` (83ce75c), then `git merge origin/main`. The merge base was 857faf8 (0.13.0 on the 0.14 branch), so everything main added since is in the merge.

## Conflicts and resolutions

Two files conflicted. Everything else merged without a conflict, including `lib/activity-redaction.ts`, `lib/status-landing.ts`, `components/ui/dialog.tsx`, the list, board and sprint views, `tooltip.tsx`, `dropdown-menu.tsx`, the docs and `.superpowers`.

| File | Conflict | Resolution |
| --- | --- | --- |
| `app/actions/task.ts` (`getTaskActivity`) | 0.14 passes its shared memoized `accessibleSpaceIds` to `redactHiddenActivityTargets`. Main passes its own `getAccessibleSpaceIds` closure plus `spaceId` as `readerSpaceId`. | Kept 0.14's shared lookup and the later `redactEpicActivity` call. The viewed project is now added to the shared set itself (see below). |
| `app/actions/space-activity.ts` (`getSpaceActivity`) | Same shape. | Same resolution. |

Both files no longer import or call `getAccessibleSpaceIds`; the shared set comes from `actorAccessibleSpaceIds(webActor(session), workspaceId)` as before.

### Checks that every release's behavior survived

- Reverse-applying main's own diff (`857faf8..origin/main`) over `app`, `components`, `lib` and `package.json` succeeds for every file except the two conflicted ones. Those two differ on purpose: the `readerSpaceId` argument is replaced by the shared set.
- The same reverse check over `CHANGELOG.md`, `CLAUDE.md`, `README.md`, `DEPLOYMENT.md` and `docs` fails only for `docs/task-model.md`. That file keeps main's text and 0.14's added `marked_duplicate` paragraph next to it.
- `lib/activity-redaction.ts` holds 0.14's `marked_duplicate` family and the epic search exclusion together with main's optional `readerSpaceId` argument.
- `lib/status-landing.ts` keeps the single `doneStatus` helper (id, name, role); `doneStatusId` wraps it.
- `components/ui/dialog.tsx` keeps `m-0` on `DialogOverlay`.
- `package.json` stays at 0.13.0.
- Migrations: the journal ends `0046_pm_card_model`, `0047_pm_integrations` with snapshots 0046 and 0047; main added no migration. `pnpm db:generate` reports "No schema changes, nothing to migrate" and leaves `db/migrations` unchanged.
- MCP tool count stays 49 (`lib/mcp/server.test.ts`, both assertions pass).

## Shared accessible set: the viewed project counts as open

`getAccessibleSpaceIds` leaves out archived projects. Main fixed that for the link redaction only, by passing `readerSpaceId`. 0.14 reads one memoized set in three places: the link redaction, `redactEpicActivity` and the search (`searchableActivityMeta`). Passing `readerSpaceId` alone would have fixed the first and left the other two stripping epic titles and ignoring epic titles in the search for the reader's own project.

Fix: in `getTaskActivity` and `getSpaceActivity` the memoized lookup appends the viewed `spaceId` when it is missing, so all three consumers see it. `readerSpaceId` stays an optional argument of `redactHiddenActivityTargets` (main's unit tests still cover it) but neither caller needs to pass it any more.

Tests, written first:

- `app/actions/epic-activity-redaction.test.ts`: new `describe.each` for `getTaskActivity` and `getSpaceActivity` with the project archived and the guard letting the read through (the mock's `canAccessSpace` and `requireViewAccess` are overridden, because the real guards also exclude archived projects). An `epic_changed` row keeps both epic titles, and a `link_added` row keeps the title of a target in the same project.
- `app/actions/space-activity-search.test.ts`: with the project archived, the rendered search condition tests the epic titles against a real project list (no `case when false then`), so the epic titles are searchable.
- Red before the fix: 5 failures (4 in the epic test file, 1 in the search test file). Green after: both files pass. A first draft of the search assertion (`params` contains `sp-1`) passed vacuously, because `list.space_id = $1` already holds that id; it was replaced with the `case when false` check.

## CI

`.github/workflows/ci.yml` already had main's waiting-queue step. Added six steps after it, in the same pattern (flag plus `DATABASE_URL`, default and json reporters, fail when the test is skipped, failed, or passed nothing), one for every other opt-in pg test found with `grep _PG_TEST`:

| Flag | Test file |
| --- | --- |
| `ACTIVITY_REDACTION_PG_TEST` | `lib/activity-redaction.pg.test.ts` |
| `CARD_TEMPLATE_PG_TEST` | `lib/services/card-template-service.pg.test.ts` |
| `CUSTOM_FIELD_PG_TEST` | `lib/services/custom-field-service.pg.test.ts` |
| `EPIC_PG_TEST` | `lib/services/epic-service.pg.test.ts` |
| `GIT_BINDING_PG_TEST` | `lib/services/git-binding-service.pg.test.ts` |
| `GIT_EFFECTS_PG_TEST` | `lib/services/git-effects-service.pg.test.ts` |

The seven `*.pg.test.ts` files in the tree are now all covered (waiting-queue was already).

## Check results

Run on the remote build host in `node:26-bookworm-slim` (pnpm 12.15.0), after the merge commit and with the CI change in the tree. Postgres was a throwaway `postgres:16` on a private Docker network, removed afterwards, along with the network, the synced copy and the `node_modules` volume (`--clean`; no root-owned `.next` blocked it).

| Command | Exit | Result |
| --- | --- | --- |
| `pnpm typecheck` | 0 | clean |
| `pnpm lint:tokens` | 0 | clean |
| `pnpm test` | 0 | 253 files passed, 7 skipped (the pg files); 4763 tests passed, 15 skipped |
| `pnpm docs:check` | 0 | README image-tag block in sync |
| `pnpm db:migrate` (empty database) | 0 | all migrations applied |
| waiting-queue pg | 0 | 1 passed, 0 failed, 0 skipped |
| activity-redaction pg | 0 | 1 passed, 0 failed, 0 skipped |
| card-template pg | 0 | 1 passed, 0 failed, 0 skipped |
| custom-field pg | 0 | 1 passed, 0 failed, 0 skipped |
| epic pg | 0 | 1 passed, 0 failed, 0 skipped |
| git-binding pg | 0 | 4 passed, 0 failed, 0 skipped |
| git-effects pg | 0 | 6 passed, 0 failed, 0 skipped |
| `pnpm db:generate` | 0 | "No schema changes, nothing to migrate"; `db/migrations` unchanged |

The new CI steps were not run in GitHub Actions; their commands were run by hand with the same flags and the same pass/fail/skip check.

## Notes

- `pnpm lint` (Biome) was not run: CI treats it as advisory.
- The project map `.claude/memory/reference-project-map.md` does not exist in this worktree (read failed: "File does not exist"), so no map line was changed.
