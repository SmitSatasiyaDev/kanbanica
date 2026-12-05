# Task 2 report: project and list creation service + web wrappers

Status: DONE. Commit `378b4fc` on `worktree-agent-a1fbb2ef48ea74d5e` (based on 3a7256c).

## What was built
- `lib/services/project-create-service.ts`: `createProject`, `createList`, `nextListOrderIndex`, `PROJECT_ADMIN_ERROR`, input types. Interfaces match the brief verbatim.
  - `createProject`: read scope -> `READ_ONLY_ERROR`; MCP role via `allowedWorkspaces(actor, workspaceId)` (none -> "Workspace not found"); web role via one `getWorkspaceMembership`; non OWNER/ADMIN -> `PROJECT_ADMIN_ERROR`; blank name; exact-name duplicate -> `code: "DUPLICATE_NAME"`; one transaction (space, spaceMember FULL_ACCESS, list "List" at 0, `statusRowsFor(DEFAULT_STATUSES)`); `refreshWorkspace(workspaceId)`.
  - `createList`: read scope -> `READ_ONLY_ERROR`; `authorizeWithGate(actor, resolveSpaceContext(projectId), "full_access")`; not_found -> "Project not found"; forbidden -> "You need Full Access to create lists in this space"; blank name; `nextListOrderIndex`; one transaction; `refreshWorkspace(ctx.workspaceId)`.
- Lead ruling applied: `authorizeWithGate` moved from `status-service.ts` to `lib/services/workspace-gate.ts` (exported, `minLevel` typed `SpaceLevel`). `status-service.ts` imports it; behavior unchanged. `createList` uses it via `resolveSpaceContext`, so the workspace gate runs before any "forbidden" answer (no `authorizeSpace` call; it returns a Denied with no context to gate).
- `app/actions/space.ts`: `createSpace` is a wrapper over `createProject(webActor(session), ...)`; local `DEFAULT_STATUSES` removed; unused imports (`list`, `listStatus`, `count`) removed.
- `app/actions/list.ts`: `createList` is a wrapper over the service (imported as `createListService`); local `getNextListOrderIndex` removed, `duplicateList` imports `nextListOrderIndex`; unused imports removed (`max`, `authorizeSpace`, `DEFAULT_STATUSES`, `statusRowsFor`).
- `app/actions/list-scope.test.ts`: the one intended change (now expects `{ error: "Project not found" }`).

## TDD evidence
- RED: `pnpm vitest run lib/services/project-create-service.test.ts` -> `Cannot find package '@/lib/services/project-create-service'` (module missing, 0 tests).
- GREEN: same file, 18 tests pass (9 createProject, 7 createList, 2 nextListOrderIndex). Beyond the brief's list I added: MCP non-member, MCP ADMIN success, createList blank name, createList token-restricted-to-other-workspace with view perm (proves gate answers not found, not forbidden).
- The `list-scope.test.ts` assertion change is covered by the wrapper rewire in the same commit; it passes now.

## Verification (all in Docker, mounting only the worktree)
- `pnpm vitest run lib/services/project-create-service.test.ts lib/services/status-service.test.ts app/actions/list-scope.test.ts app/actions/space-scope.test.ts app/actions/list-duplicate-limit.test.ts` -> 5 files, 75 tests passed. Task 1's `status-service.test.ts` unchanged and green (23).
- `pnpm typecheck` -> exit 0.
- Full `pnpm test` -> 148 files, 2028 tests passed.
- `pnpm exec biome check` on touched files: no findings in the new service file, `workspace-gate.ts`, `status-service.ts`, `space.ts`. Remaining findings are not from this change: `app/actions/list.ts` (useDestructuring at ~326, noIncrementDecrement at ~536-540, and a format diff at ~252, all in untouched code); `list-scope.test.ts` and the new test file hit `useImportsFirst` because imports follow `vi.mock` calls, the same pattern as the existing `*-scope.test.ts` and `status-service.test.ts` files.
- Docker containers were `--rm`; none remain. Shared `kanbanica_node_modules` volume left in place.

## Files changed
- Created: `lib/services/project-create-service.ts`, `lib/services/project-create-service.test.ts`
- Modified: `lib/services/workspace-gate.ts`, `lib/services/status-service.ts`, `app/actions/space.ts`, `app/actions/list.ts`, `app/actions/list-scope.test.ts`

## Concerns / notes
- `workspace-gate.ts` now type-imports from `resource-context.ts` (type-only, no runtime cycle).
- The web `createSpace` spreads `...data` into the service input; extra keys from a client are ignored because the service reads named fields only.
- Behavior difference to note: web `createSpace` duplicate-name error now also carries `code: "DUPLICATE_NAME"`; the wrapper returns only `{ error }`, so the web response is unchanged.
- Project map (`.claude/memory/reference-project-map.md`) does not exist in the worktree (Read failed: "File does not exist"). Suggested line for the lead: `lib/services/project-create-service.ts` - createProject/createList/nextListOrderIndex shared by web actions and MCP; `lib/services/workspace-gate.ts` - actorCanUseWorkspace + authorizeWithGate.
