# Bug: activity feeds show the title and number of a task in a project the viewer can't open

## Symptom

A task's activity feed, a project's activity and the workspace overview named the other task of a link or a dependency, with its title and number, even when that task is in a project the viewer can't open. For example, "added a dependency on #12 Payroll migration" appeared for someone who has no access to the project that holds #12. The project activity search also found such a row by typing the hidden title.

## Where it happened

- `dependency_added` and `dependency_removed` rows, written since before 0.12.0.
- `link_added` and `link_removed` rows, written since 0.12.0.
- Readers: `getTaskActivity` (`app/actions/task.ts`), the project activity (`app/actions/space-activity.ts`) and the workspace overview (`app/actions/workspace-overview.ts`).

## Root cause

The writers (`lib/services/task-link-service.ts` and `app/actions/task-dependency.ts`) stored the other task's name in the activity row's `meta` whatever project it was in: `target_title` and `target_number` on link rows, `depends_on_task_title` on dependency rows. The readers returned `meta` as stored, so the viewer's access to the target was never checked. The project activity search matched on `meta::text`, so it also matched the stored title.
