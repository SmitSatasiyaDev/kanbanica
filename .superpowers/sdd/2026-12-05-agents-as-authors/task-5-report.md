# Task 5 report: read models in app/ + duplicate copies

Status: DONE. Branch `worktree-agent-ae3f5a8168129d519` (base 6d56ce0). Not pushed.

## Built
- `app/actions/task.ts`: `getTaskActivity` rows gain `agentId`, `agentName`, `agentImage` (`leftJoin(agent, eq(agent.id, activityLog.agentId))` + `normalizeAgentFields`); fixed fallback uses `DELETED_USER_LABEL`. Exported `type TaskActivityEntry`. `duplicateTask`: copied subtasks keep `reporterAgentId`, the new parent gets `null`.
- `app/actions/list.ts`: `duplicateList` copies `reporterAgentId: t.reporterAgentId`.
- `app/actions/space-activity.ts`: `actorAgentId/Name/Image` (join + normalize); search `or(...)` adds `ilike(agent.name, pattern)`; `SpaceActivityEntry` extended.
- `app/actions/workspace-overview.ts`: recent-activity rows and the `recentActivity` type gain the same three `actorAgent*` fields.
- `app/api/me/notifications/route.ts`: list items gain `actorType`, `actorAgentId`, `actorAgentName`, `actorAgentImage`; agent joined on the list query only, the two count queries unchanged.

## Tests (TDD)
- RED (before production code): `task-activity-agent.test.ts` + `list-duplicate-limit.test.ts` -> 2 failed (deleted agent reads "Deleted agent"; duplicateList copies reporterAgentId), 9 passed. The other two new agent-row tests pass before the change by nature: the mocked db returns whatever rows the queue holds, so they pin the mapping/normalization, not the SQL join.
- Extra tests (not in the brief): `app/api/me/notifications/route.test.ts` (4 tests, incl. "agent joined on list query only"), and `duplicateTask` test in `app/actions/task-limit-enforcement.test.ts` ("subtasks keep reporterAgentId; the new parent gets none"). Mutation check: removing the `duplicateTask` line made that test fail; restored.
- GREEN: touched test files 28 passed. `pnpm typecheck` clean. Full `pnpm test`: 155 files, 2128 tests passed. No existing test changed.
- Docker containers `kbn-t5-*` ran with `--rm`; none remain.

## Lint
`pnpm exec biome check` on touched files: every finding is a pre-existing pattern (useImportsFirst on `vi.mock`-before-import, noIncrementDecrement, noAwaitInLoops, useImportType on existing import lines, and format findings where biome prefers a wider line than the repo's 80-col style). None from lines I added except the same `vi.mock`-before-import / 80-col style used across the repo.

## Concerns
- `workspace-overview.ts` has `unstable_cache` / snapshot use; if cached payloads from before deploy lack `actorAgent*`, they read `undefined` until the cache refreshes. UI (Task 7) should treat missing as null.
- `getTaskActivity` return type for consumers is now `TaskActivityEntry[]`; `meta` is `unknown` (same as before, from the json column).
- Notification search (`q`) does not match agent names (count queries unchanged per brief).

## Files
Modified: `app/actions/{task,list,space-activity,workspace-overview}.ts`, `app/api/me/notifications/route.ts`, `app/actions/list-duplicate-limit.test.ts`, `app/actions/task-limit-enforcement.test.ts`.
Created: `app/actions/task-activity-agent.test.ts`, `app/api/me/notifications/route.test.ts`.

## Project map
`.claude/memory/reference-project-map.md` read failed: "cat: .claude/memory/reference-project-map.md: No such file or directory". No map line needed (no new pieces besides tests).
