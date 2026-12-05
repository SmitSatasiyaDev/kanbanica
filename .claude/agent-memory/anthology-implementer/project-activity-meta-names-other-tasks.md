---
name: 'Activity meta that names another task must be redacted on read'
description: 'link_*/dependency_*/marked_duplicate activity rows hold the other task title; every reader redacts them, and the reader own project counts as open even when archived'
metadata:
  type: project
  modified: 2026-12-06
---

Activity rows for link_added/link_removed (target_title, target_number), dependency_added/dependency_removed (depends_on_task_title) and marked_duplicate (target_title, target_number) name the other task. Writers include the names only when both tasks are in the same project. Every reader of activity_log meta (getTaskActivity, getSpaceActivity, getWorkspaceOverview) passes its rows through redactHiddenActivityTargets (lib/activity-redaction.ts), which strips the names for targets whose project the viewer cannot open, with one task lookup per page. Why: rows written before 0.12.0 still hold the names, and anyone who can open one task reads its whole feed. How to apply: a new reader of activity meta must call the helper; a new event type that names another task must be added to FAMILIES in that file. getAccessibleSpaceIds leaves out archived projects, so getTaskActivity and getSpaceActivity add the project being read to the one memoized accessible set that the link redaction, redactEpicActivity and the search all share (0.14 merge of main). A reader that adds the project to only one of the three leaves the others stripping titles in the reader own archived project. The project activity search now excludes link, dependency, marked_duplicate and not-openable epic names from the searched meta (searchableActivityMeta).
