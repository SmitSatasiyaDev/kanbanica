# Merge of 0.12 + 0.13 into the 0.14 branch

Branch `wt-14-merge13`: `feat/pm-integrations` (3febf7d) plus `wt-13-merge12` (857faf8, 0.13.0 with 0.12.0 merged in). The 0.14 branch already held an older 0.13 (c19a00d), so only six files conflicted. `CLAUDE.md`, `CHANGELOG.md`, `README.md` and `db/` have no difference between c19a00d and 857faf8, so nothing needed merging there. The docs merged without conflict.

## Conflicts and how each was resolved

| File | Resolution |
|---|---|
| `lib/status-landing.ts` | One `doneStatus(db, listId)` returning `{ id, name, role }`. `doneStatusId` delegates to it. See below. |
| `lib/status-landing.test.ts` | Kept both sides' tests: the 0.12 pick-with-name test, the 0.14 "role lets a caller refuse a cancelled fallback" test, a null-role test, and the 0.14 `statusIdByRole` block and import. `fakeDb` rows may carry `role`. |
| `app/actions/task.ts` (`getTaskActivity`) | Both redactions, in order: `redactHiddenActivityTargets` (0.12), then `redactEpicActivity` (0.14). They share one memoized `actorAccessibleSpaceIds(webActor(session), workspaceId)` lookup. Dropped the `getAccessibleSpaceIds` import 0.12 added (now unused; the actor wrapper calls it for a web actor). |
| `app/actions/space-activity.ts` | Same pattern: the memoized lookup is built before the conditions, feeds the search, then `redactHiddenActivityTargets`, then `redactEpicActivity`. |
| `lib/description-sections.ts` | Kept 0.14's `findSection` refactor (`const { start, end } = found`) and 0.12's `matched` (heading as stored, whitespace collapsed, a leading `#` kept). 0.12's inline `level`/`next`/`end` computation is gone: `findSection` does it. |
| `lib/services/task-service.ts` | Imports: kept 0.14's `StatusType` and 0.12's `deleteAttachmentFiles`; dropped the `storage` import, which 0.12's inline-image cleanup no longer uses. The `updateTask` body took 0.12's cleanup block and kept 0.14's `clearTrashedEpicMembers` call (auto-merged, no conflict). |

`app/actions/workspace-overview.ts` merged without a conflict and already applies both redactions (`redactHiddenActivityTargets`, then `redactEpicActivity`). `lib/services/task-link-service.ts`, `lib/mcp/server.ts` and the other test files merged without conflict.

Two follow-on fixes after the merge:

- `lib/services/task-service.test.ts`: 0.12's "leaves out the attachments of a deleted comment" test assumed the attachment select is the last query of `getTask`. 0.14 reads the card key prefix after it. The test now queues that select and reads the second-to-last where clause.
- `app/actions/epic-activity-redaction.test.ts` gained a case per reader proving a page holding both a link row and an epic change gets both redactions (link names gone, visible epic title kept).

## doneStatus unification

`lib/status-landing.ts` has one query: `doneStatus` returns `{ id, name, role: StatusRole | null } | null` (first CLOSED status, `done` role first, then board order, then id `COLLATE "C"`). `doneStatusId` returns `doneStatus(...)?.id ?? null`.

Callers: `markAllSprintTasksDone` (`app/actions/sprint.ts`, 0.12) reads `.id` and `.name`. The GitHub merge move (`lib/services/git-effects-service.ts`, 0.14) reads `.id` and `.role` and refuses `cancelled`. Its test mock returns `{ id, role }` and still passes (the name is unused there).

## Search oracle fix (epic titles)

Ledger ruling: the project activity search must not match the stored title of an epic the viewer cannot open.

Test first: `app/actions/space-activity-search.test.ts` got "matches an epic_changed row's epic titles only for epics the viewer can open". It failed because `searchableActivityMeta` only knew the link and dependency keys (the where clause had no `epic_changed` branch).

Code:

- `searchableActivityMeta(meta, eventType, accessibleSpaceIds)` (`lib/activity-redaction.ts`): link and dependency events still lose `target_title`, `target_number`, `depends_on_task_title`. An `epic_changed` event now loses `from_title`/`from_number` unless the `from` epic is visible, and `to_title`/`to_number` unless the `to` epic is visible. Other events are searched whole, as before.
- Visible means what `redactEpicActivity` and `loadEpicSummaries` mean: a live epic, not a subtask, in one of the viewer's projects. `epicIsVisibleSql` (`lib/services/epic-service.ts`) takes an optional second argument, the SQL of the epic id to test, so there is one definition. With no open project it is constant `false`, so every epic title is out.
- `getSpaceActivity` passes the viewer's accessible project ids (looked up once, shared with the two redactions).

The mocked db never evaluates SQL, so a real-Postgres opt-in test, `lib/activity-redaction.pg.test.ts` (flag `ACTIVITY_REDACTION_PG_TEST=1`, rows under the `arp-` prefix), covers: hidden epic title not found, visible one found, found again once the private project is open, a trashed epic reads as hidden, no open project strips all epic titles, the 0.12 link rule still holds, and other events are still searched whole. Bug/solution pair: `docs/bugs/2026-12-06-bug-activity-search-finds-hidden-epic-titles.md` and `...-solution-...`.

Decision: the strip is per viewer and per side (as ruled: "epics the viewer can't open"), not unconditional, so searching the title of an epic you can open keeps working.

## Migration chain

The merge changed nothing under `db/`: no migration or schema file differs between c19a00d and 857faf8. Journal order: idx 45 `0045_agents_view_and_sessions`, 46 `0046_pm_card_model`, 47 `0047_pm_integrations`. Snapshot ids chain: 0045 `fda5904f` is the prevId of 0046 (`1215a4a2`), which is the prevId of 0047 (`8aa40270`). So 0047 was already generated on top of 0046 and nothing was regenerated; 0047's SQL is unchanged.

Verified on an empty `postgres:16`: `pnpm db:migrate` applied all migrations, and `pnpm db:generate` printed "No schema changes, nothing to migrate".

## MCP tool count

49 (40 from 0.12, +3 from 0.13, +6 from 0.14). `app/api/mcp/route.test.ts` (two places) and `lib/mcp/server.test.ts` (`toHaveLength(49)` twice, including `TOOL_SCOPES`) already assert 49 and pass. `docs/mcp.md` §15 says 40 and §16 says 43, each about its own release; the 0.14 section is not written yet (T13).

## Checks (on the remote build host, node:26 container)

- `pnpm typecheck`: clean (after fixing a type in my new pg test).
- `pnpm lint:tokens`: clean.
- `pnpm docs:check`: "README's image-tag block is already in sync with package.json."
- `pnpm test`: 4715 passed, 15 skipped (the opt-in pg tests), 0 failed.
- `pnpm db:migrate` from empty, then `pnpm db:generate`: no changes.
- Opt-in pg tests, all with their flag and `DATABASE_URL` on the throwaway postgres:16, 7 files, 15 tests passed: `activity-redaction` (`ACTIVITY_REDACTION_PG_TEST`), `card-template-service` (`CARD_TEMPLATE_PG_TEST`), `custom-field-service` (`CUSTOM_FIELD_PG_TEST`), `epic-service` (`EPIC_PG_TEST`), `git-binding-service` (`GIT_BINDING_PG_TEST`), `git-effects-service` (`GIT_EFFECTS_PG_TEST`), `waiting-queue` (`WAITING_QUEUE_PG_TEST`).
- `pnpm lint` (biome) was not used as a gate: on the remote copy it reports thousands of formatting diagnostics across the tree (including `package.json` and `pnpm-workspace.yaml`, which the remote `pnpm install` touches), so it says nothing about this merge.
- Cleanup: the throwaway postgres container and its network are removed; the remote worktree copy and volume are cleaned.

## Concerns

- `docs/` has no text yet for the epic activity search rule; the 0.14 final wave (T13) should mention it next to the epic redaction.
- The final wave still needs to re-merge 0.12 round-2 fixes, as the ledger says.
