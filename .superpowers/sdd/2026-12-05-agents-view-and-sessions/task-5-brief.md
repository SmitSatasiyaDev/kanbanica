### Task 5: Session sweep job

**Files:**
- Create: `lib/agent-session-sweep.ts`, `lib/agent-session-sweep.test.ts`
- Create: `lib/worker/handlers/agent-session-sweep.ts`, `lib/worker/handlers/agent-session-sweep.test.ts`
- Modify: `lib/worker/job-types.ts`, `lib/worker/boss.ts`, `lib/worker/job-types.test.ts`

**Interfaces:**
- Consumes: Task 1 columns, indexes and limits.
- Produces:
  ```ts
  // lib/agent-session-sweep.ts
  export type SweepStats = { ended: number; purged: number; batches: number };
  export function endIdleSessions(now: Date): Promise<number>;    // batches; also clears working on their assignee rows
  export function purgeWritelessSessions(now: Date): Promise<number>; // batches
  export function sweepAgentSessions(now?: Date): Promise<SweepStats>;
  ```
  - `endIdleSessions`: `update agent set ended_at = now, updated_at = now where id in (select id from agent where kind = 'session' and ended_at is null and last_seen_at < now - SESSION_IDLE_END_MS limit SESSION_SWEEP_BATCH) returning id`. Then clear `working_since` / `note` on `task_agent_assignee` rows of those ids. Repeat while a full batch comes back, up to `SESSION_SWEEP_MAX_BATCHES`.
  - `purgeWritelessSessions`: `delete from agent where id in (select id from agent where kind = 'session' and first_write_at is null and coalesce(ended_at, last_seen_at) < now - SESSION_PURGE_AFTER_MS limit SESSION_SWEEP_BATCH)`, in batches like above.
  - `JOB_NAMES.AGENT_SESSION_SWEEP = "agents.session-sweep"`. Registered in `boss.ts` like `TRASH_AUTO_PURGE`: a handler, `boss.schedule(JOB_NAMES.AGENT_SESSION_SWEEP, SESSION_SWEEP_CRON, {})` and one run on worker boot. The handler logs one line `[agent-session-sweep] done` with the stats.
- [ ] **Step 1: Write the failing tests.**
  - `agent-session-sweep.test.ts` (db mock in the `trash-auto-purge.test.ts` style):
    - `"ends sessions idle past 8 hours and clears their working rows"`.
    - `"purges only write-less sessions"` (the WHERE spy holds `isNull(agent.firstWriteAt)` and `eq(agent.kind, "session")`).
    - `"never touches named agents"`.
    - `"stops after a short batch"`, `"stops at 20 batches"`.
  - Handler test: `"returns the stats and logs one line"`.
  - `job-types.test.ts`: `"registers agents.session-sweep on SESSION_SWEEP_CRON"`.
- [ ] **Step 2: Run to see them fail.** Run in Docker: `pnpm vitest run lib/agent-session-sweep.test.ts lib/worker`. Expected: FAIL.
- [ ] **Step 3: Implement** to the interfaces above.
- [ ] **Step 4: Run.** Run in Docker: `pnpm vitest run lib/worker lib/agent-session-sweep.test.ts && pnpm typecheck && pnpm test`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(agents): sweep idle and empty agent sessions`.

**Acceptance:** thousands of daily sessions end within 15 minutes of passing the idle limit, and the ones that never wrote disappear a day later, while every session that wrote keeps its row.

---

