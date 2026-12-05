---
name: 'Activity meta that names another task must be redacted on read'
description: 'link_*/dependency_* activity rows hold the other task title; writers omit it across projects and every reader runs redactHiddenActivityTargets'
metadata:
  type: project
  modified: 2026-12-05
---

Activity rows for link_added/link_removed (target_title, target_number) and dependency_added/dependency_removed (depends_on_task_title) name the other task. Writers (lib/services/task-link-service.ts, app/actions/task-dependency.ts) include the names only when both tasks are in the same project. Every reader of activity_log meta (getTaskActivity, getSpaceActivity, getWorkspaceOverview) passes its rows through redactHiddenActivityTargets (lib/activity-redaction.ts), which strips the names for targets whose project the viewer cannot open, with one task lookup per page. Why: rows written before 0.12.0 still hold the names, and anyone who can open one task reads its whole feed. How to apply: a new reader of activity meta must call the helper; a new event type that names another task must be added to FAMILIES in that file. Known gap: getSpaceActivity search matches meta::text with ILIKE, so a search can still match a stripped title.
