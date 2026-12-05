### Task 5: Read models in app/ + duplicate copies

**Files:**
- Modify: `app/actions/task.ts` (`getTaskActivity`, `duplicateTask`), `app/actions/list.ts` (`duplicateList`), `app/actions/space-activity.ts`, `app/actions/workspace-overview.ts` (recent activity query + its `actorName` type), `app/api/me/notifications/route.ts`
- Create: `app/actions/task-activity-agent.test.ts`
- Modify: `app/actions/list-duplicate-limit.test.ts`

**Interfaces:**
- Consumes: `agent` table, `normalizeAgentFields`, `authorTypeOf` (Task 1).
- Produces:
  - `getTaskActivity` rows gain `agentId`, `agentName`, `agentImage` (via `.leftJoin(agent, eq(agent.id, activityLog.agentId))`, then `normalizeAgentFields`). Export `type TaskActivityEntry` with the row shape for the UI.
  - `space-activity.ts` rows gain `actorAgentId`, `actorAgentName`, `actorAgentImage` (same join + normalize); the search `or(...)` adds `ilike(agent.name, pattern)`.
  - `workspace-overview.ts` recent-activity rows gain the same three `actorAgent*` fields.
  - `/api/me/notifications` list items gain `actorType: "human" | "agent"`, `actorAgentId`, `actorAgentName`, `actorAgentImage` (join on the list query only; the two count queries are unchanged).
  - `duplicateTask`: subtasks copy `reporterAgentId: t.reporterAgentId`; the new parent gets none (the web user made it). `duplicateList` copies `reporterAgentId: t.reporterAgentId`.

- [ ] **Step 1: Write the failing tests.**
  - `task-activity-agent.test.ts` (authz-mock pattern from `app/actions/task-scope.test.ts`): `"getTaskActivity returns agent fields for agent rows"`; `"a deleted agent's row reads Deleted agent"`; `"human rows have null agent fields"`.
  - `list-duplicate-limit.test.ts`: `"duplicateList copies reporterAgentId"`.
- [ ] **Step 2: Run to see them fail.** Run in Docker: `pnpm vitest run app/actions/task-activity-agent.test.ts app/actions/list-duplicate-limit.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** to the interfaces above.
- [ ] **Step 4: Run.** Run in Docker: `pnpm vitest run app && pnpm typecheck && pnpm test`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(agents): agent fields in activity, overview and inbox payloads`.

**Acceptance:** every payload that carries an activity or notification author also carries the agent fields; duplicates keep agent authorship of copied tasks.

---

