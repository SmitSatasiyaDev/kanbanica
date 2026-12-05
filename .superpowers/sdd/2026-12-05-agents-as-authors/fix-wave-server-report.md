# Server fix wave report (0.10.0 final review)

Branch `worktree-agent-a241075f64465abdb`, based on ec04b8e. Commits, oldest first:

1. 1812966 fix(mcp): agent refusals skip rate limits and unify list errors
2. db6adab fix(agents): lock token revoke, keep token names and clean avatar files
3. 22cb3cf fix(statuses): no-key-update lock, enum guard and archived refusals
4. d0a87ad fix(agents): owner names, inbox search and direct-address notifications
5. 8905afe docs(agents): final status, notification rule and avatar, token and status behavior
6. 8366267 test: cover empty agent ids and the agent joins in activity feeds
7. cbfa229 feat(mcp): order statuses with reorder_statuses and position (items 14 and 15, one commit, see below)
8. a2e2093 fix(agents): delete agent avatar files in parallel on workspace force delete
9. c00bc9f style: format the files this wave touched

Final run, all in Docker (`node:26-bookworm-slim`, worktree mounted): `pnpm test` 162 files, 2451 tests, all pass. `pnpm typecheck` clean. `pnpm lint:tokens` clean. `pnpm lint` (biome) has many diagnostics that exist at ec04b8e (import-type style, imports-first in tests, unicode regex flags and others). I checked the files I touched: the only new-code finding was `noAwaitInLoops` in the admin workspace route, fixed in a2e2093. I ran `biome format --write` only on files where the diff held my lines, and reverted pre-existing format drift in `app/actions/list.ts`, `lib/services/resource-context.ts` and `test/authz-mock.ts`. No containers remain (`docker run --rm`).

TDD note: red runs were watched for items 1, 3 (agents), the status service tests, the create-notification tests and the status ordering tests. For items 2, 7 and 8 and the avatar route tests I wrote the tests first but did not run a red pass before the code.

## Per item

1. **I3, agent refusal skips rate limits.** `lib/mcp/server.ts`: new `agentRefusal?: string` on `ToolDef`; `define` returns it for an agent actor after the read-only check and before `writeBlocked`. Set on `create_project` (`AGENT_PROJECT_ERROR`), `mark_notifications_read` and `list_notifications` (`AGENT_NO_INBOX_ERROR`). Service checks kept. Tests in `lib/mcp/server.test.ts` ("agent tokens"): no `consumeRateLimits` call for the three, answer still given when the write budget is spent, a person still counts.
2. **M1, list location.** `getListLocation` now uses `actorCanAccessSpace`, for every actor. `create_task` maps a service `Forbidden` to "You need Edit permission on this project to create tasks." (`CREATE_TASK_FORBIDDEN_ERROR`, in `SAFE_ERRORS`). Tests: `lib/services/list-services.test.ts` (owner-unreachable list, no-grant list, both null), `lib/mcp/server.test.ts` (Forbidden mapping). Deviation: web actors now also go through `canAccessSpace` here, as the item says "replace the agentMaySee check".
3. **M2, avatar orphans.** `setAgentImage` runs in a transaction, locks the agent row `FOR UPDATE`, returns the previous key. The avatar route deletes the returned key, deletes the new file and rethrows (or answers 404 for NOT_FOUND) when saving fails; DELETE has the same 404 handling. `authorize` still calls `getAgentImage` for the 404 gate but no longer passes the image on. `app/api/admin/workspaces/[id]/route.ts` selects `agent.image` and deletes each file (non-fatal, `Promise.allSettled`) before the workspace delete. Tests: `lib/agents.test.ts`, the avatar `route.test.ts`, new `app/api/admin/workspaces/[id]/route.test.ts`.
4. **M3, tokens.** `updateAgent` renames all of the agent's `api_token` rows in the same transaction when a name is given. `issueAgentToken` builds name, scope and grant count from the locked row (grant count read in the transaction). `revokeAgentToken` takes the agent row `FOR UPDATE` in a transaction first and answers NOT_FOUND from the locked select. `issueAgentToken` keeps an early `loadAgent` so NOT_FOUND still comes before OWNER_NOT_ELIGIBLE. Tests in `lib/agents.test.ts`.
5. **M4.** "date" removed from docs/agents.md "What gets stamped". The plan's decision 13 text is not quoted in any doc.
6. **M5, server half.** `lib/agent-constants.ts` (no imports): `AGENT_NAME_MAX_LENGTH`, `AGENT_GRANT_LEVELS`, `GrantLevel`, `MAX_AGENTS_PER_WORKSPACE`. `lib/agents.ts` re-exports them. Tests: `lib/agent-constants.test.ts` (values, no imports), re-export check in `lib/agents.test.ts`.
7. **M6, server half.** `loadTaskDetail` joins from the task row to `agent` and `user` (task.reporterId) so `reporterAgent` is `{ id, name, image, ownerName }`, also for a deleted agent (name "Deleted agent", owner kept) and a deleted owner (`ownerName` null). `authorDisplay` uses `userName ?? userEmail ?? DELETED_USER_LABEL` for `onBehalfOf`. Tests: `lib/services/task-service.test.ts`, `lib/author.test.ts`.
8. **M7.** Both count queries in `/api/me/notifications` left-join `agent`, and the search `or(...)` has `ilike(agent.name, like)`. Doc line updated. Tests: `app/api/me/notifications/route.test.ts` (joins on all three queries, rendered SQL contains the agent name condition for all three, none without a search).
9. **M8.** Tool texts say "written by people or agents" (`CONTENT_NOTICE` and `get_task`), and `assign_task` has the new default-user sentence. Test on the listed descriptions and the `notice` field.
10. **M9, docs.** docs/agents.md header status, Known limits removed, avatar/token/notification/refusal text updated; CLAUDE.md MCP "Actor + services" says "or an agent actor" and the Agents section has Notifications and Tokens-and-files bullets; docs/mcp-user-guide.md "## Agents" describes the per-agent server name `kanbanica-<agent-slug>`; docs/mcp.md section 13 and 12 updated.
11. **M10 tests.** `lib/activity-log.test.ts` empty `agentId` cases (single and bulk); `app/actions/activity-agent-joins.test.ts` asserts `leftJoin(agent)` and the agent field mapping for space-activity and workspace-overview; the `/api/me/notifications` join asserts are item 8; `task-service-write.test.ts` two `mockResolvedValue` changed to `mockResolvedValueOnce`.
12. **T1.** Comment at `lib/activity-log.ts` re-wrapped; `db/schema/agent.ts` comment now says "purgeUser deletes the owner's agent tokens; the agent row stays".
13. **0.9.0 parks.**
    - a. `lockList` uses `.for("no key update")` (comment explains why). createProject's workspace lock stays FOR UPDATE.
    - b. `validStatusValues` checks `type` and `dashboardCategory` before the transaction in `createStatus` and `updateStatus`; new `INVALID_STATUS_VALUE_ERROR` ("The status type or dashboard category is not valid") in `SAFE_ERRORS`. Note the columns are Postgres enums, not text.
    - c. Tests added: MCP ADMIN `createList`; restricted-token and GUEST `createProject` with `copyStatusesFrom` refused before any list/status read; `updateStatus` read token; token-restricted create/update/delete status get not-found.
    - d. `lib/mcp/server.test.ts` and `app/api/mcp/route.test.ts` mock status-service and project-create-service with `async (orig) => ({ ...(await orig()), fn })`, plus a `@/lib/db` stub because the real modules import it.
    - e. Archived refusals: `createList` -> "Project not found" (project archived); `createStatus` -> "List not found" (list or project archived); `updateStatus` and `deleteStatus` -> "Status not found". Permission errors are still reported first. Deviation: update/delete use "Status not found", not "List not found", because that is those operations' own existing not-found message and the MCP maps it for the by-id tools. `StatusContext` gained `spaceIsArchived` (resolver selects `space.isArchived`; `statusRow` in `test/authz-mock.ts` has it).
    - f. R2: `updateStatus` with `type` and no `dashboardCategory` sets `DASHBOARD_CATEGORY_BY_TYPE[type]` (OPEN, WORKING, COMPLETED); an explicit category wins. The MCP server now imports the constants from the service instead of keeping copies.
14. **R1 (owner notified when the agent addresses them).** `createNotifications` keeps the owner as a recipient when `actorAgentId` is set and the trigger is `task_assigned`, `mention_comment` or `mention_description` (`DIRECT_ADDRESS_TRIGGERS`); other agent traffic and people assigning themselves stay filtered. For the assignment case the callers skipped the actor themselves, so `assignTask`, `createTask` and `createSubtask` in `task-service.ts` no longer skip the owner when `actorAgentId(actor)` is set (this goes beyond the file list in the item, but without it the ruling has no effect). Mention callers already passed the ids through. Docs: agents.md Notifications, mcp.md section 13, CLAUDE.md, user guide. Tests: `create-notification.test.ts`, `task-service-write.test.ts`.

## Items 14 and 15 from the coordinator (cbfa229)

Item 14: `reorderStatuses(actor, { listId, statusIds })` in `lib/services/status-service.ts`: read-token refusal, `authorizeWithGate` full access (agents capped by grant), archived refusal, list-row lock (`no key update`) first, exact id set check ("The status ids must list every status of this list exactly once."), renumbering 1000, 2000, ... writing only changed rows (all bound to the list), `refreshWorkspace`, returns the statuses in the new order. Web `reorderListStatuses` is a thin wrapper; its messages ("List not found", "You need Full Access to reorder statuses") are kept. New tool `reorder_statuses(listId, statusIds[1..200])` (write limit, idempotent). `position` (0-based, integer from 0 in the tools, clamped in the service) on `create_status` and `update_status`; `update_status` accepts a position alone. SAFE_ERRORS entries for the mismatch message and the reorder Full Access message ("You need Full Access on this project to reorder statuses."). Tool count is now 27.

Item 15: default placement in `createStatus` and on a type change in `updateStatus` (`defaultPosition`): OPEN after the last OPEN (first when none), ACTIVE after the last ACTIVE, else after the last OPEN, else first, CLOSED at the end; renumbered in the same transaction under the lock. An explicit `position` overrides it. Type change with the same type or without a `type` does not move the status. Other paths: tests added for `createProject` with `copyStatusesFrom` (source order kept, even if not grouped), `createList` defaults order, `duplicateList` copying types and indexes, and the web `createListStatus` going through the new placement. Docs: docs/mcp.md section 12 ("Board order" bullets, tool table, rate limits), docs/mcp-user-guide.md (tools table and statuses paragraph), CLAUDE.md MCP Rules line.

Deviation: items 14 and 15 are one commit (cbfa229) because both rewrite the same `createStatus` / `updateStatus` code and the same tests; the coordinator allowed "together with". The commit body covers both.

Behavior changes worth a look:
- Web `reorderListStatuses` now refuses a stale or partial id list (previously it wrote whatever it was given) and an archived list. The settings UI sends the full grouped list, so normal use is unaffected.
- The web "add status" path now places a new status inside its type group instead of appending.
- Web `updateListStatus` with a changed `type` and no `dashboardCategory` now also changes the category (R2).

## Mocked select queues and tests changed because of new selects or behavior

- `lib/agents.test.ts`: the `issueAgentToken` queues are now [load], [locked row], [grant count] (was load, count, locked row); NOT_FOUND-while-locked queue is [load], []. Reason: the audit info and grant count come from inside the transaction after the lock. `setAgentImage` test re-installs the select locks after `dbState.reset()`.
- `lib/services/status-service.test.ts`: `expectListLockedFirst` asserts `"no key update"`. "inserts one normalized status" queues the list's statuses (Todo, Doing, Review) instead of a `max` row and expects index 4000 (was 5000 from `max`). Update tests with a type change queue an extra board read (`board()`) before the final select ("skips the check when it is no longer CLOSED" now expects 3 writes, "allows it when another CLOSED status exists" has the extra read, R2 and explicit-category tests too).
- `lib/services/list-services.test.ts`: `canAccessSpace` is now mocked to true in `beforeEach` because `getListLocation` calls it.
- `app/actions/list-scope.test.ts`: the old reorder test ("a foreign status id changes nothing, 2 writes") is replaced. A foreign id is now refused before any write; the new tests queue the list lock and the list's statuses.
- `app/api/workspaces/.../avatar/route.test.ts`: the previous key now comes from `setAgentImage`'s return value instead of `getAgentImage`.
- `app/api/me/notifications/route.test.ts`: the "agent join on the list query only" test now asserts the join on all three queries.
- `app/api/mcp/route.test.ts` and `lib/mcp/server.test.ts`: tool count 27, `reorderStatuses` mocks, real constants via `orig`.
- `test/authz-mock.ts`: `statusRow` has `spaceIsArchived: false`.

## Open points

- None of the items is deferred. The UI agent still needs: client imports from `lib/agent-constants.ts`, `reporterAgent.ownerName`, the `kanbanica-<agent-slug>` setup command, and the web reorder error toast already shows `res.error`.
- Memory: `.claude/agent-memory/anthology-implementer/project-status-and-project-row-locks.md` updated (committed in cbfa229).
## Re-review minors

Commits on top of df1ba45: bab5d89 (minors 1 and 2) and 60d3920 (minors 3 and 4).

1. `updateStatus` (`lib/services/status-service.ts`) recomputes `dashboardCategory` only when `patch.type` differs from the type read under the list lock. An explicit `dashboardCategory` still wins, and a patch with the type the status already has leaves the category alone. The old OPEN to OPEN test case in `lib/services/status-service.test.ts` was replaced by a changed-type case plus unchanged-type cases for OPEN, ACTIVE and CLOSED on a REVIEW-category row, and one for an explicit category with the same type. `docs/mcp.md` (Type change bullet) says the category is recomputed only on a real type change. The first bullet (position move) already said the same type does not move.
2. `lockList` now joins the project row, locks only the list row (`FOR NO KEY UPDATE OF list`), and returns `null` or `{ archived }`. `createStatus`, `updateStatus`, `deleteStatus` and `reorderStatuses` refuse inside the lock with the same messages as before. The earlier pre-transaction check stays as a shortcut. Tests: list and project archived at lock time, for all four functions, with rows queued after the lock so only the refusal stops the write. The shared `lockedList()` fixture carries the flags.
3. `components/task/task-detail-panel.tsx`: the dead `ownerName` cast is gone (`reporterAgent?.ownerName`).
4. `reorderListStatuses` (`app/actions/list.ts`) maps the service's id-set mismatch error to "The statuses changed in another tab. The list has been refreshed — try again." The MCP tool keeps the service text. The settings page already refreshes on error. `app/actions/list-scope.test.ts` expects the new text.

Final run in Docker: `pnpm test` 165 files, 2474 tests, all pass. `pnpm typecheck` clean. `pnpm lint:tokens` clean. `biome format` clean on the new lines (pre-existing drift in `app/actions/list.ts` left alone). No containers remain.

Concern: the lock select now joins `space`, so the project row is read inside the transaction. It is not locked (`of: list`), so a project archived at the same instant can still race, but the list row lock keeps status writes serialized against list archiving.

- Project map: reading `.claude/memory/reference-project-map.md` failed ("File does not exist"), so nothing was edited. Suggested line for the lead: `lib/agent-constants.ts` - client-safe agent limits (max agents, name length, grant levels), re-exported by `lib/agents.ts`; `lib/services/status-service.ts` - now also `reorderStatuses`, type-group placement and the archived/enum guards.
