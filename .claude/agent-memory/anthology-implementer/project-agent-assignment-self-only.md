---
name: 'Agents assign themselves; people only remove'
description: 'Agent assignment rules and the test gotchas they cause (assignee select order, targetAgentId, tool counts)'
metadata:
  type: project
  modified: 2026-12-05
---

task_agent_assignee rows are written only by the agent identity itself (assign_agent, assignSelf on create_task/create_subtask) through lib/services/agent-assignment-service.ts. A person removes one with removeAgentAssignee, which logs agent_assignee_removed under meta.targetAgentId, never agentId, because writeActivityLog lifts agentId into the actor stamp.
Why: the web has no agent picker (sessions are disposable), and a wrong stamp would show a person's removal as written by the agent.
How to apply: loadTaskDetail ends with one extra select (agent assignees), so getTask tests that feed db.select from an ordered queue need one more entry before the comments row. MCP tool counts are asserted in lib/mcp/server.test.ts and app/api/mcp/route.test.ts; bump both when adding a tool.
