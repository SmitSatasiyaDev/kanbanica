# 0.10.0 final fix wave: server, lib, tests, docs (one agent, one pass)
Source: the final whole-branch review of main(3448c95)..ec04b8e. The owner's rule is: don't defer anything. A separate UI agent owns components/** (see the end of this file), so don't edit components/**.

Lead rulings:
- R1 (review I1): agents DO notify their own owner when they address the owner directly. Keep the owner as a recipient when `actorAgentId` is set and the trigger is a direct address (`task_assigned` and the mention triggers). Watcher/broadcast traffic from the owner's own agent stays filtered. Update plan decision 10 in docs/agents.md § Notifications, docs/mcp.md §13, the CLAUDE.md Agents section, and tests in create-notification.test.ts.
- R2 ("type-change recompute"): `updateStatus` with `type` set and `dashboardCategory` undefined sets `DASHBOARD_CATEGORY_BY_TYPE[type]`.

Items (file:line refers to ec04b8e):
1. I3: the agent refusal must not consume rate limits. Add `agentRefusal?: string` to ToolDef in lib/mcp/server.ts. In `define`, when `actor.agent` is set and `def.agentRefusal` exists, return `errorResult(def.agentRefusal)` before `writeBlocked` and the rate limits. Set it on create_project (AGENT_PROJECT_ERROR), mark_notifications_read and list_notifications (AGENT_NO_INBOX_ERROR). Keep the service checks. Tests: an agent calling these consumes no rate-limit counters.
2. M1: in `getListLocation` (lib/services/project-service.ts ~98-101), replace the `agentMaySee` check with `if (!(await actorCanAccessSpace(actor, found.workspaceId, found.spaceId))) return null;`. In create_task's run, map `res.error === "Forbidden"` to "You need Edit permission on this project to create tasks." and add that to SAFE_ERRORS. Tests: an owner-unreachable list and a no-grant list both answer "List not found…".
3. M2: avatar orphan handling. `setAgentImage` runs in a transaction that locks the agent row FOR UPDATE, reads the previous image and returns it. The route deletes that returned previous key. Wrap `setAgentImage` in try/catch: on failure call `removeStoredFile(newKey)`, return 404 for AgentError NOT_FOUND and rethrow otherwise. Also in app/api/admin/workspaces/[id]/route.ts (~131): before the workspace delete, select `agent.image` for the workspace and storage.delete each (non-fatal). Tests.
4. M3: in lib/agents.ts, `updateAgent` also renames the agent's api_token rows in the same transaction. `issueAgentToken` builds the audit info from the locked row. `revokeAgentToken` takes the agent row FOR UPDATE first, inside a transaction. Tests.
5. M4: remove "date" from docs/agents.md § What gets stamped, and from the plan's decision 13 text if it's quoted anywhere in docs.
6. M5 (server half): create lib/agent-constants.ts, with no DB import, exporting AGENT_NAME_MAX_LENGTH, AGENT_GRANT_LEVELS, GrantLevel and MAX_AGENTS_PER_WORKSPACE. lib/agents.ts re-exports them. The UI agent switches the client imports.
7. M6 (server half): `loadTaskDetail` (task-service.ts ~799) returns `reporterAgent.ownerName` (the user.name of t.reporterId). In lib/author.ts:60, `onBehalfOf` uses `f.userName ?? f.userEmail ?? DELETED_USER_LABEL`. Tests.
8. M7: in app/api/me/notifications/route.ts, the two count queries also `leftJoin(agent, eq(agent.id, notification.actorAgentId))`, and the search `or(...)` adds `ilike(agent.name, like)`. Update the docs/agents.md § Notifications line. Tests.
9. M8: lib/mcp/server.ts ~323 and ~680: "written by people" becomes "written by people or agents". assign_task text: "userId defaults to the token's own user; for an agent token that is the person it acts for."
10. M9: docs/agents.md:3, drop the "may still change" caveat and give the final status. Delete "Known limits" once items 3 and 4 land. CLAUDE.md MCP "Actor + services": add "or an agent actor". docs/mcp-user-guide.md "## Agents": the setup command now registers a per-agent server name `kanbanica-<agent-slug>` (the UI agent implements it), not the "same command".
11. M10 tests: lib/activity-log.test.ts `agentId: ""` case; join-assert tests for leftJoin(agent) in space-activity, workspace-overview and /api/me/notifications; task-service-write.test.ts ~672/~686 `mockResolvedValue` changed to `mockResolvedValueOnce`.
12. T1: re-wrap the comment at lib/activity-log.ts:60-63. db/schema/agent.ts:6-9 comment: "purgeUser deletes the owner's agent tokens; the agent row stays".
13. 0.9.0 parks:
   a. lockList (status-service.ts ~115) uses `.for("no key update")`. createProject's workspace lock stays FOR UPDATE.
   b. Enum guard: createStatus and updateStatus validate `type` and `dashboardCategory` against fixed arrays before the transaction and return a new fixed error, which goes in SAFE_ERRORS. Tests.
   c. Extra tests: MCP ADMIN createList succeeds; a restricted-token or GUEST create_project with copyStatusesFrom is refused before any copy read; read-token update_status is refused; token-restricted create/update/delete_status get not-found.
   d. Mock-constant drift: in lib/mcp/server.test.ts and app/api/mcp/route.test.ts, mocks use `vi.mock(path, async (orig) => ({ ...(await orig()), fn: mocks.fn }))` instead of hand-copied constants.
   e. Archived structure changes: createList, createStatus, updateStatus and deleteStatus refuse when `ctx.isArchived` or `ctx.spaceIsArchived`, with the existing "List not found" / "Project not found" messages. Tests.
   f. R2 above. Test.
Write tests first where behavior changes. Keep every other message and code unchanged.

UI agent owns (don't touch): I2 serverName prop and agent-aware reveal text, I4 expiry select on issue, M5 client imports, M6 UI (filter reset, import order, the panel using reporterAgent.ownerName, truncate wrapper, grant hint), the avatarPreviewUrl helper and test, the quick-actions picker, plus browser findings.
