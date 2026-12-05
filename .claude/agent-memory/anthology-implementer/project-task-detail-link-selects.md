---
name: 'loadTaskDetail ends with link selects, and loadTaskLinks needs the effective project'
description: 'Where loadTaskLinks sits in the detail select order, why it looks up each blocker project, and the fixture shape for queue-fed tests'
metadata:
  type: project
  modified: 2026-12-05
---

loadTaskDetail ends with loadTaskLinks(actor, ctx, { blockedBy, blocks }): after the agent assignees come one project lookup (skipped when there are no blockers), the task_link rows, then the external links. Queue-fed tests that put a sentinel row after the agent assignees must add two empty rows (three with blockers) before it.

**Why:** the blocker rows loadTaskDetail already selects carry task.spaceId, which is null for subtasks and stale for old moves, so visibility must use effectiveTaskSpaceId. A lookup by blocker id costs one select and stays correct. Reading the loaded rows alone would hide subtask blockers.

**How to apply:** when you change the detail selects or add a queue-fed loadTaskDetail test, keep link selects last. Link visibility always compares against actorAccessibleSpaceIds; count hidden ones in hiddenCount, never name them.
