# Bug: workspace reads answer without checking workspace membership

## Symptom

Any signed-in user could call three server actions with another workspace's id and get data back, even though they had no role in that workspace:

- `getWorkspaceMembers(workspaceId)` returned every ACTIVE member of any workspace: user id, name, email, avatar and workspace role.
- `getWorkspaceTags(workspaceId)` returned every tag of any workspace.
- `getTaskLocation(workspaceId, taskId)` returned the `spaceId` and `listId` of a task. The caller's `workspaceId` was only a filter, and the action never checked that the caller could see the task's project.

Server actions are public POST endpoints, so the workspace id (a UUID) and task id can be sent by any logged-in client. The UI never offered this path, but nothing on the server stopped it.

## Where it happened

- `getWorkspaceMembers` and `getTaskLocation` in `app/actions/task.ts`.
- `getWorkspaceTags` in `app/actions/task-tag.ts`.

## Root cause

The three actions checked only that a session existed (`auth.api.getSession`). They never asked whether the signed-in user belongs to the workspace, or whether they may see the task's project:

- The two list reads filtered by `workspaceId` in SQL and trusted that the caller had a right to that workspace.
- `getTaskLocation` filtered by `taskId` and `workspaceId` and returned the row. A user who knew a task id and its workspace id got the location back with no permission check on the project.

The location ids matter beyond the leak itself. They are the input the cross-workspace id attacks need (an action that trusts a `spaceId` or `listId` from the client), so a leaked location made those attacks easier to aim.

## Impact

- Disclosure of member emails and roles of any workspace (useful for phishing and for choosing an account to target).
- Disclosure of tag names of any workspace.
- Disclosure of project and list ids of any task in any workspace.

No data could be changed through these three actions.
