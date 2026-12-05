# Task 2 report: status roles and templates (services, web actions, list duplication)

Branch `wt-pm-task2`, from `feat/pm-card-model` (Task 1 at 2092b75). Commit d3017fa.

Status: DONE_WITH_CONCERNS (concerns at the end; none block Tasks 3 to 6).

## What was implemented

- `createStatus` takes `role?: StatusRole | null`. An unknown role is refused with `INVALID_STATUS_VALUE_ERROR` before the transaction (`validStatusValues` now checks `role`, F13). A role that does not fit the type returns `ROLE_TYPE_ERRORS[type]` before any lock or write.
- `updateStatus` takes `role?: StatusRole | null` and returns `roleCleared`. The locked `currentStatusType` select became `currentStatusState` and returns `{ type, role }`, with `role ?? null` (a fixture row without a `role` key counts as no role). The same helper serves `deleteStatus`. No new select.
  - Resulting type = `patch.type ?? current type`.
  - `patch.role` given (including null): a role that does not fit the resulting type returns `ROLE_TYPE_ERRORS[resultingType]`; otherwise it is written. `roleCleared` stays false, because the caller asked.
  - `patch.role` absent and the current role does not fit the resulting type: `role = null` is written in the same update and `roleCleared` is true. A type change therefore never reaches `list_status_role_type_check`.
  - Role never touches placement: `defaultPosition`, `position`, `renumber`, `lockList` and `reorderStatuses` are unchanged. A role-only update makes no ordering query.
- `statusSeedsFromProject` already selected and copied `role` (Task 1); a test now pins it.
- `createProject`: `statusTemplate?: StatusTemplateId | null`. Seeds = copied ?? `STATUS_TEMPLATES[statusTemplate ?? "default"].seeds`. Template and copy source together return `TEMPLATE_AND_COPY_ERROR` before any query (after the read-scope and agent refusals).
- `createList`: `input: CreateListInput & { statusTemplate?; copyStatusesFrom? }`. Same both-given check, before any query. `statusSeedsFromProject(actor, ctx.workspaceId, id)` runs after the authorization, the blank-name check and `nextListOrderIndex`, and only when `copyStatusesFrom` is given.
- Web actions (`app/actions/list.ts`, `space.ts`): `createList` data gains `statusTemplate` and `copyStatusesFrom`; `createSpace` data gains `statusTemplate`; `createListStatus` and `updateListStatus` data gain `role`; `updateListStatus` returns `{ ok: true; roleCleared }`; `getListStatuses` returns `role` (F8).
- `duplicateList`: the status copy includes `role`; the task copy includes `type` and `externalRef: null`; after the dependency copy, `task_link` rows whose both ends are in the copied set are copied with new ids, `workspaceId` of the list, `createdBy` = the duplicating user. A `relates_to` pair goes through `normalizeRelatedPair` again (new ids can sort the other way); a `duplicate_of` keeps its direction. External links are not read or copied.
- Onboarding (F7): `app/actions/onboarding.ts` seeds carry roles `todo`, `in_progress`, `in_review`, `done` (own colors and indexes kept).
- Statuses settings page select gains `role` (F8). `ListStatusesSettings`'s `Status` interface is Task 9's.

## TDD evidence

RED (before any production code): `pnpm vitest run lib/services/status-service.test.ts lib/services/project-create-service.test.ts app/actions/space-create.test.ts app/actions/list-duplicate-limit.test.ts app/actions/onboarding-statuses.test.ts`.
Result: `Tests 31 failed | 176 passed (207)`. The failures were the expected ones: role not stored or validated, no `roleCleared`, no template or copy path in `createList`, no `task_link` copy, no `type` or role in the duplicate, no roles in onboarding. The passing new tests were ones the brief lists that Task 1 already satisfied (`listStatuses returns role`, `statusSeedsFromProject copies roles`, `default writes four seeds with roles`) and `createSpace passes statusTemplate through` (see Deviation 3).

GREEN, same command plus `list-scope.test.ts` and `space-scope.test.ts` (both unchanged): `Test Files 7 passed (7)`, `Tests 239 passed (239)` after fixing two test-setup mistakes of mine (the copy-source project needs a `view` perm for a MEMBER caller).

## Verification (fresh output, final state, in Docker `node:26-bookworm-slim`, worktree mounted)

- `pnpm typecheck`: no errors.
- `pnpm lint:tokens`: `lint:tokens: clean`.
- `pnpm db:generate`: `No schema changes, nothing to migrate` (no schema change in this task).
- `pnpm test`: `Test Files 185 passed (185)`, `Tests 2966 passed (2966)`.
- `pnpm exec biome check` on the touched files: remaining findings are all pre-existing (`useDestructuring` and `noIncrementDecrement` in `app/actions/list.ts`, three regex and loop findings in `onboarding.ts`) plus `useImportsFirst` in the test files that put `vi.mock` before imports, the pattern every service test here uses. No new rule shows up. The new `onboarding-statuses.test.ts` has the same `useImportsFirst` finding.

## Exact interfaces for Task 6 (MCP) and the UI tasks

```ts
// @/lib/services/status-service
createStatus(actor, listId, input: {
  name: string; color: string; type: StatusType;
  dashboardCategory?: DashboardCategory; role?: StatusRole | null; position?: number;
}): Promise<{ ok: true; workspaceId; listId; status: StatusView } | StatusServiceError>;
// errors added: ROLE_TYPE_ERRORS[type] (role does not fit), INVALID_STATUS_VALUE_ERROR (role not in STATUS_ROLES)

updateStatus(actor, statusId, patch: {
  name?: string; color?: string; type?: StatusType;
  dashboardCategory?: DashboardCategory; role?: StatusRole | null; position?: number;
}): Promise<{ ok: true; workspaceId; listId; status: StatusView; roleCleared: boolean } | StatusServiceError>;

// @/lib/services/project-create-service
export const INVALID_TEMPLATE_ERROR = "Unknown status template.";   // new, see Deviation 2
CreateProjectInput.statusTemplate?: StatusTemplateId | null;
createList(actor, projectId, input: CreateListInput & {
  statusTemplate?: StatusTemplateId | null; copyStatusesFrom?: string | null;
}): Promise<{ ok: true; workspaceId; projectId; listId; name; statuses: StatusView[] } | StatusServiceError>;

// Web actions
createList(_ws, spaceId, { name; color?; description?; statusTemplate?: StatusTemplateId; copyStatusesFrom?: string }): { listId } | { error }
createSpace(ws, { ...; statusTemplate?: StatusTemplateId | null }): { spaceId; listId } | { error }
createListStatus(_ws, _space, listId, { name; color; type; dashboardCategory?; role?: StatusRole | null }): { statusId } | { error }
updateListStatus(_ws, _space, _list, statusId, { name?; color?; type?; dashboardCategory?; role?: StatusRole | null }): { ok: true; roleCleared: boolean } | { error }
getListStatuses(...): { id; name; color; type; dashboardCategory; orderIndex; role: StatusRole | null }[] | { error }
```

Messages Task 6 must add to `SAFE_ERRORS` (each is a plain string in the service): the three `ROLE_TYPE_ERRORS` values, `TEMPLATE_AND_COPY_ERROR`, `INVALID_TEMPLATE_ERROR` (zod's enum already blocks it over MCP, so it only matters if the tool passes an unchecked value). `INVALID_STATUS_VALUE_ERROR` keeps its text ("The status type or dashboard category is not valid"); see Concern 2.

## Deviations and decisions

1. **Role error is keyed by the resulting status type, as the brief says.** `createStatus`/`updateStatus` return `ROLE_TYPE_ERRORS[type]` where `type` is the status's (resulting) type. Task 1's report says the table is keyed by the type the role needs and suggests `ROLE_TYPE_ERRORS[ROLE_STATUS_TYPE[role]]`. The two differ: `done` on an OPEN status gives "The roles backlog, todo and on_hold need an OPEN status." (the brief and its test name, "with the OPEN-type message") instead of "The roles done and cancelled need a CLOSED status.". I followed the brief. Flipping it is one expression in each of the two functions plus the tests that use `ROLE_TYPE_ERRORS[...]`.
2. **`INVALID_TEMPLATE_ERROR` ("Unknown status template.") is new.** A crafted web call can send a template id that does not exist; without a guard `STATUS_TEMPLATES[id].seeds` throws a TypeError. Both `createProject` and `createList` refuse it before any query. This is a small addition beyond the brief; delete the guard and constant if unwanted.
3. **`createSpace passes statusTemplate through` cannot fail at runtime.** `createSpace` already spread the whole form into `createProject`, so the test passes before the type change; the change is type-only (it would fail `pnpm typecheck` without it). The test still pins the pass-through.
4. **The `task_link` copy is not gated by `copyDependencies`.** The brief says "after the dependency copy" and names no option; there is no UI toggle for links. With copyTasks on, every link between two copied tasks is copied. The tests set `copyDependencies: false` to isolate the links select.
5. **F19:** the duplicate tests extend `app/actions/list-duplicate-limit.test.ts` (a `describe("duplicateList — card model")` block, plus a `createId` mock fed from `h.createIds` for the swapped-pair test); `list-duplicate.test.ts` was not created.
6. **One new select in `duplicateList`** (the `task_link` read, last in the transaction, only when tasks are copied). It runs after every existing select, so queued fixtures are unaffected (`list-scope.test.ts` and `list-duplicate-limit.test.ts` pass; empty queue gives `[]`).
7. **Order of checks in `createList`:** read-scope refusal, then the template/copy input check (no query), then authorization, archived check, blank name, `nextListOrderIndex`, then the copy read. A caller who may not create lists can see the "not both" error first; it is pure input validation with no data in it.

## Self-review against the brief and the two coordinator notes

- Coordinator note 1 (type change must clear a fitting-less role; an explicit role in the same call is validated against the new type): `"a type change clears a role that no longer fits"`, `"an explicit role that doesn't fit the new type is refused"`, `"an explicit role that fits the new type is written with it"`, `"a fixture without a role key counts as no role"`.
- Coordinator note 2 (`duplicateList` drops `role`): fixed and tested in `"duplicateList copies roles and task types"`.
- F7: `onboarding-statuses.test.ts` (two tests). F8: `getListStatuses` type and the settings page select. F13: `role` in `validStatusValues` (tested for create and update), `role ?? null` under the lock (tested), `statusColumns` already had it. F18: `normalizeRelatedPair` used and tested with a forced id swap. F19: see Deviation 5.
- `0.10.0` pieces still work: `lockList`, `defaultPosition`, `position`, `reorderStatuses` untouched; their tests pass unchanged.

## Files changed

Modified: `lib/services/status-service.ts` (+test), `lib/services/project-create-service.ts` (+test), `app/actions/list.ts`, `app/actions/list-duplicate-limit.test.ts`, `app/actions/space.ts`, `app/actions/space-create.test.ts`, `app/actions/onboarding.ts`, `app/(app)/[workspaceId]/[spaceId]/list/[listId]/settings/statuses/page.tsx`.
Created: `app/actions/onboarding-statuses.test.ts`.
No schema, migration, or snapshot change.

## Concerns for the lead

1. Deviation 1 (role error keying). Decide which text you want before Task 6 and the UI copy rely on it.
2. `INVALID_STATUS_VALUE_ERROR` still reads "The status type or dashboard category is not valid", so a bad `role` gets a message that does not name role. I left the text alone because `docs/mcp.md` quotes it and Task 6 and 10 own those. It only appears for a crafted value (MCP zod and the UI select block it).
3. `lib/mcp/server.ts` is untouched: `update_status` ignores `roleCleared` and `create_status` has no `role` input until Task 6. `reorder_statuses` output does not include `role` yet (F13, Task 6).
4. The existing `updateStatus` callers in `lib/mcp/server.ts` read only `res.status`, so the added `roleCleared` field does not break them (typecheck passes).

## Worth remembering (project map)

No project map file exists in the worktree (`.claude/memory/reference-project-map.md`: `File does not exist`). Suggested line: "Status roles are validated and cleared in `lib/services/status-service.ts` (`createStatus`/`updateStatus`, `currentStatusState` under the list lock); new lists take statuses from `STATUS_TEMPLATES` or a copy source in `lib/services/project-create-service.ts`; onboarding keeps its own seed array in `app/actions/onboarding.ts`, so a change to the default statuses must touch both."

## Fix round 1

`feat/pm-card-model` (2b44c02) was merged into `wt-pm-task2` first; it fast-forwarded.

1. **Ruling (a), role error keyed by the role's own type.** `createStatus` and `updateStatus` return `ROLE_TYPE_ERRORS[ROLE_STATUS_TYPE[role]]`. `done` on an OPEN status now gives "The roles done and cancelled need a CLOSED status." This supersedes Deviation 1 and Concern 1 above. Tests flipped: "refuses done on an OPEN status" (now pins the exact CLOSED text), the three it.each cases (backlog/CLOSED, in_review/OPEN, cancelled/ACTIVE, each with the type the role needs), and both "doesn't fit" update tests (todo into CLOSED gives the OPEN text; done on an OPEN status that keeps its type gives the CLOSED text).
2. **Ruling (b), `INVALID_STATUS_VALUE_ERROR`** is now "The status type, dashboard category or role is not valid." (with the final period). A test pins the text. `docs/mcp.md` (Enum guard bullet) quotes the new text and lists `role`. This supersedes Concern 2.
3. **Ruling (d), links under `copyDependencies`.** In `duplicateList` the `task_link` select and insert moved inside `if (opts.copyDependencies)`, after the dependency copy. The link tests use `copyDependencies: true` (select count 2: dependencies, then links). New test: "no link is read or written when copyDependencies is false" (no transaction select, no `task_link` insert, tasks still copied). This supersedes Deviation 4 and the select note in Deviation 6.
4. **`statusTemplate: ""`.** `statusChoiceError` now checks `=== undefined || === null`, so `""` returns `INVALID_TEMPLATE_ERROR` (before any query). Tests for `createProject` and `createList`.
5. **`deleteStatus` select.** `currentStatusType` is back for `deleteStatus` (selects the type only); `updateStatus` keeps `currentStatusState` (type and role). No test queue shifted.

Verification (Docker, `node:26-bookworm-slim`): `pnpm typecheck` no errors; `pnpm lint:tokens` clean; `pnpm test` `Test Files 186 passed (186)`, `Tests 3011 passed (3011)`. `biome format` applied to the touched source and test files.
