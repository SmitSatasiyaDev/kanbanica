---
name: 'Working now is a claim on task_agent_assignee, kept alive by call heartbeats'
description: 'start_work/stop_work/touchWork/endWorkOnClose semantics and the test tables a new MCP tool must join'
metadata:
  type: project
  modified: 2026-12-05
---

Working now lives in the existing task_agent_assignee row (workingSince, lastSeenAt, note), not a new table, so the Task 5 sweep guard and the Task 6 loadWorking read model stay valid. startWork upserts on (task_id, agent_id); a live claim (lastSeenAt within WORK_LIVE_MS) only refreshes lastSeenAt/note and logs nothing. The 10-live-claims limit is a plain count, not locked, so parallel starts can overshoot slightly. The define() wrapper in lib/mcp/server.ts calls touchWork after any successful tool call whose args hold a string taskId, reads included; the 60 s throttle is in the UPDATE WHERE. setTaskStatus calls endWorkOnClose whenever the resulting status is CLOSED, also when the status did not change, so a repeated complete_task still ends a stale claim. Why: the claim must outlive only as long as the agent keeps touching the task, and web actors must make no new write. How to apply: a new MCP write tool must be added to the read-only table, the WRITE_CALLS table and the tool-count and idempotent lists in lib/mcp/server.test.ts, and to the tool counts in app/api/mcp/route.test.ts. Assert where-clauses in agent-assignment-service.test.ts by rendering the recorded and() results with PgDialect (the and spy is set up in the vi.mock of drizzle-orm there).
