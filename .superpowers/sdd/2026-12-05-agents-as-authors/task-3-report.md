# Task 3 report: access cap in services + MCP agent rules

Status: DONE_WITH_CONCERNS (two files outside the brief's list were touched, see Deviations).
Branch `worktree-agent-a8722072bef098dc2`, commit 5fd3600 (base 6d56ce0). Not pushed.

## Built
- `lib/services/actor-access.ts` (new): `agentMaySee`, `capByAgent`, `actorSpacePermission`, `actorCanAccessSpace`, `actorAccessibleSpaceIds`, `actorCheckSpaceAccess`, `actorRequireViewAccess`, `actorRequireEditAccess`, signatures as in the brief.
  - Non-agent actors: one `lib/permissions` call with `actor.userId`, result unchanged. `actorAccessibleSpaceIds` forwards the third argument only when given, so web callers keep the exact call they made before.
  - Agent actors: no grant gives null / false / "not_found" / `{ error: "Forbidden" }` with no permissions call. Grant lookup uses `Object.hasOwn`, so names like `toString` are never a grant.
  - `actorRequireEditAccess` with a view grant answers Forbidden without calling the owner function (same result, one query fewer).
- `workspace-gate.ts`: `authorizeWithGate` uses `actorCheckSpaceAccess`. This is the single choke point for the 0.9.0 services: `listStatuses`, `createStatus`, `updateStatus`, `deleteStatus`, `createList`. Order unchanged: workspace gate first, then the capped permission check.
- `task-context.ts`: `resolveTaskContext` returns null when `agentMaySee` is false, after the MCP membership check (pure, no query).
- Call sites swapped to the `actor*` wrappers: `task-service.ts` (listMyTasks, searchTasks, loadTaskDetail, listTaskStatuses, setTaskStatus, assignTask, createTask, createSubtask, updateTask, getTaskCard), `comment-service.ts` (`requireSpaceAccess` now takes the actor), `attachment-service.ts` (upload rule, readAttachment), `project-service.ts` (four calls), `notification-service.ts` (one), `status-service.ts` (`statusSeedsFromProject`).
- `project-create-service.ts`: `AGENT_PROJECT_ERROR = "Agents can't create projects."`; `createProject` returns it right after the read-only check, before any query.
- `lib/mcp/server.ts`: `AGENT_NO_INBOX_ERROR = "Agents have no inbox."` for `list_notifications` and `mark_notifications_read` (before the service call); `SAFE_ERRORS` gains `[AGENT_PROJECT_ERROR, AGENT_PROJECT_ERROR]`; log line is now `token=<id> agent=<id|-> user=<id>`.

## Step 4 grep (no permission call keeps the owner id)
`grep -rnE -A2 "(requireViewAccess|...|getAccessibleSpaceIds)\(" lib/services lib/mcp --exclude="*.test.ts"` hits only:
- `actor-access.ts` (the wrappers);
- `task-service.ts:1384` `canAccessSpace(r.userId, ...)`: the assignee/mention check on another user, stays;
- `resource-context.ts:284` `authorize(userId, ...)`: takes a plain `userId` parameter and is called only from web server actions (`authorizeSpace/List/Status/...`). No service or MCP tool calls it with an actor. Left unchanged.

## TDD
- RED (new tests before any production change): 12 failed across `task-context`, `status-service`, `project-create-service`, `task-service-write`, `server.test.ts`; `actor-access.test.ts` failed first on the missing module.
- GREEN: `pnpm vitest run lib/services lib/mcp app/actions` -> 46 files, 822 tests pass.
- Full `pnpm test`: 154 files, 2142 tests pass. Every pre-existing `*-scope.test.ts` is unchanged.
- `pnpm typecheck` clean. `pnpm lint:tokens` clean.
- `biome check` on touched files: no new findings beyond the repo's existing patterns (`useImportsFirst` for `vi.mock` before imports, `useImportType` on `import { type X, y }`). `biome format` on my files is clean; `resource-context.ts` and `resource-context.test.ts` were already unformatted and are untouched.

## Tests added
- `actor-access.test.ts`: the seven names from the brief, plus a prototype-name case and a web no-op case.
- `task-context.test.ts`: the three from the brief.
- `project-create-service.test.ts`: refuse agent before any query; createList edit grant refused / full_access succeeds; agent without a grant gets "Project not found".
- `task-service-write.test.ts`: setTaskStatus with a view grant refused although the owner passes; control with an edit grant gets past the check.
- `server.test.ts`: no-inbox refusal for both tools, create_project passes the refusal through, log line with and without an agent.
- `status-service.test.ts` (extra, 0.9.0 coverage): listStatuses by grant, updateStatus with an edit grant refused, statusSeedsFromProject without a grant refused.

## Deviations (files outside the brief's list)
1. `lib/services/status-service.ts` + its test: `statusSeedsFromProject` called `canAccessSpace(actor.userId, ...)`. You asked for the cap to cover the 0.9.0 services, and the Step 4 grep would otherwise hit it, so I swapped it to `actorCanAccessSpace`.
2. `app/api/mcp/route.test.ts`: its `vi.mock("@/lib/services/project-create-service")` factory had no `AGENT_PROJECT_ERROR`, which `lib/mcp/server.ts` now imports, so the whole file failed. Added `AGENT_PROJECT_ERROR` to that mock (one line). Revert it only if you prefer another fix, but the file then fails.

## Concerns
- Task 2 must give agent actors `workspaceId = agent.workspaceId` (the token workspace restriction). `list_workspaces`, `allowedWorkspaces` and `actorCanUseWorkspace` rely on `actor.workspaceId`; grants are keyed by project id, so projects in other workspaces stay unreachable either way, but the workspace list would show every owner workspace without it.
- `list_members` and `getListLocation` are not capped (plan: `list_members` unchanged). For an agent without a grant, `create_task` on a list in an ungranted project answers via `createTask`'s Forbidden path, same as a web user without access.
- `mark_notifications_read` for an agent token passes `writeBlocked` (rate-limit counters) before the no-inbox refusal, since the refusal is inside `run`. A read-scope agent gets the read-only error first.

## For Task 4
`task-service.ts`, `comment-service.ts`, `attachment-service.ts`, `lib/mcp/server.ts` are changed only at permission calls, `requireSpaceAccess`'s signature (now `(actor, workspaceId, spaceId)`), the `SAFE_ERRORS`/log-line edits and the two notification tools. Task 4 can build on these.

## Project map line for the lead
`lib/services/actor-access.ts — agent-aware space access wrappers (owner's live access capped by agent grants)`. The project map file was not found in this worktree (`cat: .claude/memory/reference-project-map.md: No such file or directory`).

Docker: all containers ran with `--rm`; none remain. Skills used: anthology-superpowers:test-driven-development, anthology-superpowers:verification-before-completion.

## Fix round (review feedback)
Commit `fix(agents): hide lists in ungranted projects from create_task`.
- Important: `getListLocation` (`lib/services/project-service.ts`) now returns null after the `allowedWorkspaces` check when `!agentMaySee(actor, found.spaceId)`. Pure, no extra query, web actors unchanged. An ungranted list now looks like a missing list, and `resolveProjectUsers` no longer runs for it via `create_task`.
  - Test (`list-services.test.ts`): an agent with no grant on the list's project gets null; with a grant gets the location. It failed before the fix (`expected {...} to be null`).
- Grant-filter guard tests (test files only), each would fail if the call site used the owner's ids: `searchTasks` and `listMyTasks` (`task-service-write.test.ts`, owner sees sp-1 and sp-2, agent granted sp-2: the query params hold sp-2 and not sp-1); `listProjects`, `listLists`, `getCurrentSprint` (`list-services.test.ts`). These passed on first run because the Task 3 call sites were already capped; they are regression guards.
- Item 3 (stale comment in `attachment-service.ts:67`): left alone as asked.
- No edits to `task-service.ts`, `comment-service.ts`, `attachment-service.ts` or `lib/mcp/server.ts` in this round.
- Verification: full `pnpm test` 154 files, 2148 tests pass; `pnpm typecheck` clean; `biome format` clean on the touched files.
