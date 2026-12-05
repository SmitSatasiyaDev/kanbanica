---
name: 'Working now is a claim on task_agent_assignee, kept alive by call heartbeats'
description: 'start_work/stop_work/touchWork/endWorkOnClose semantics and the test tables a new MCP tool must join'
metadata:
  type: project
  modified: 2026-12-05
---

Working now lives in the existing task_agent_assignee row (workingSince, lastSeenAt, note), not a new table, so the sweep guard and the loadWorking read model stay valid. startWork runs in one db.transaction under pg_advisory_xact_lock(hashtext(agentId)): a live claim only refreshes lastSeenAt/note (update guarded on working_since not null; if it matches nothing the call falls through to a fresh start) and logs nothing. The 10-claim limit counts live claims joined to task and list_status, so closed or trashed tasks do not count. touchWork (called by define() in lib/mcp/server.ts for any successful call whose args hold a string taskId) only extends a claim seen within WORK_LIVE_MS, so a lapsed claim returns only through start_work. setTaskStatus wraps endWorkOnClose in try/catch so revalidateTask always runs. Why: a lapsed claim must not come back silently or exceed the cap, and web actors must make no new write. How to apply: a new MCP write tool must be added to the read-only table, WRITE_CALLS, the tool-count and idempotent lists in lib/mcp/server.test.ts, and the tool counts in app/api/mcp/route.test.ts. The shared db mock (test/authz-mock.ts) now has db.execute (recorded in dbState.executed, for advisory locks) and records orderBy args in dbState.selectLog. Assert where-clauses by rendering the recorded and() results with PgDialect (the and spy is set up in the vi.mock of drizzle-orm in agent-assignment-service.test.ts).
