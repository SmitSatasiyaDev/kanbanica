# Bug: an enforced card template blocks every subtask created on the web, with no way to meet it

## Symptom

When the card template for the type `task` was enforced and required a section, Priority, an Assignee, a Due date or a custom field, adding a subtask on the web always failed with the template's "Required: ..." refusal. The Board card's "Add subtask" popover and the task page's subtask field only took a title, and nothing else on the web created a subtask, so the requirements could not be filled in.

## Where

- `createSubtask` in `app/actions/task.ts` (the web action) and the entry points that call it: the Board card popover (`app/(app)/[workspaceId]/[spaceId]/list/[listId]/_components/board-view.tsx`) and the task page (`app/(app)/[workspaceId]/task/[taskId]/_components/task-detail-page.tsx`).
- The create dialog, `components/task/create-task-modal.tsx`, which had no subtask mode.

## Root cause

Card templates (0.14.0) made the service's `createSubtask` apply the template of the subtask's own type, which is right. The web side was not updated to match. The web action took only a title, status, type, reference, tags and custom fields, so even a caller that wanted to send a description, priority, due date or assignees could not. The only full create form was top-level only, so a refused quick subtask had nowhere to go.
