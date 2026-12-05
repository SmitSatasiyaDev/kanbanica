# Solution: a subtask mode in the create dialog and the fields to fill a template

## What changed

- The create dialog (`components/task/create-task-modal.tsx`) takes `subtaskOf` (the parent's id and title) and `initialTitle`. In subtask mode it calls `createSubtask`, shows "Subtask of" and the parent's title above the title, fixes the list to the parent's, and hides the Epic row. The Required block, the custom field editors and the section rule are the same code as for a top-level create.
- A "More options" link (`components/task/subtask-more-options.tsx`) sits in the Board card's Add subtask popover and under the task page's subtask field. A quick subtask that an enforced template refuses (`isTemplateRefusal`, `lib/card-template-ui.ts`) shows the toast and then opens the dialog with the typed title.
- The web `createSubtask` action (`app/actions/task.ts`) now accepts `description`, `priority`, `dueDateEnd` and `assigneeIds` and passes each one to the service by name. A client still can't send other fields.
- `docs/task-model.md` has a "Subtasks on the web" paragraph.

## Files touched

- `components/task/create-task-modal.tsx`, `components/task/subtask-more-options.tsx`
- `app/(app)/[workspaceId]/[spaceId]/list/[listId]/_components/board-view.tsx`, `app/(app)/[workspaceId]/task/[taskId]/_components/task-detail-page.tsx`
- `app/actions/task.ts`, `app/actions/task-limit-enforcement.test.ts` (the priority and due date, then the description and assignees reach the service)
- `lib/card-template-ui.ts`, `lib/card-template-ui.test.ts`
- `docs/task-model.md`

## Why it works

The template is still checked once, in the service, for every route. The web now has a way to supply what the template asks for: the same form a top-level card uses, opened for a subtask, plus an action that forwards the fields the form collects. The quick fields keep working when the template is off or does not apply to subtasks of that type.
