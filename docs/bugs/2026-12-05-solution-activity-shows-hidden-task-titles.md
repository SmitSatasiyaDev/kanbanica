# Solution: store target titles only for same-project targets and redact them on read

## What changed

Write side: `link_added` and `link_removed` write `target_title` and `target_number`, and `dependency_added` and `dependency_removed` write `depends_on_task_title`, only when the other task is in the same project as the task. Otherwise the keys are left out. This is in `lib/services/task-link-service.ts` and `app/actions/task-dependency.ts`.

Read side: rows already stored before this change can still hold the keys. `redactHiddenActivityTargets` (`lib/activity-redaction.ts`) strips `target_title` and `target_number` from `link_*` rows and `depends_on_task_title` from `dependency_*` rows when the viewer can't open the target's project. It looks up all the target ids of a page in one query, not one per row. A target in the Trash reads "another task" until it is restored. The task feed, the project activity and the workspace overview all call it.

The project activity search (`app/actions/space-activity.ts`) no longer matches these three keys on `link_*` and `dependency_*` rows (other events are still searched whole), so a hidden title can't be found by searching.

## Files touched

- `lib/services/task-link-service.ts`
- `app/actions/task-dependency.ts`
- `lib/activity-redaction.ts` (new, holds the redaction helper)
- The three activity readers: `getTaskActivity` in `app/actions/task.ts`, `app/actions/space-activity.ts` and `app/actions/workspace-overview.ts`
- `docs/task-model.md` and `docs/permission-model.md` (the rule is described there)

## Why it works

New rows never carry a title or number from another project, so nothing hidden is stored. Old rows are filtered at the one point every reader passes through, using the viewer's own project access, so a row written before the change can't leak either. Taking the keys out of the search closes the last route, where the match result alone would reveal a hidden title.
