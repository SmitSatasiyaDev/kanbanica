---
name: 'Agent actors in task-service write tests need the real level ladder'
description: 'task-service-write.test.ts: an agent actor is refused unless the describe restores the permission helpers'
metadata:
  type: project
  modified: 2026-12-05
---

In lib/services/task-service-write.test.ts the permissions module is mocked with empty vi.fn. A test using an actor with an agent identity gets Forbidden from the agent access cap unless its describe block has a beforeEach that sets hasPermissionLevel to the real implementation (vi.importActual) and getSpacePermission to resolve full_access, plus an afterEach that resets both. The "agent authorship" describe is the pattern. Why: without it the service returns an error before any notification, and the failure looks like a missing feature. Also: MyTask is reused by listAgentTasks in agent-assignment-service.ts, so a new required field on MyTask needs that mapper updated too.
