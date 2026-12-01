# Solution: membership checks on workspace reads

Fixes `2026-12-01-bug-workspace-reads-without-membership-check.md`.

## What changed

- `getWorkspaceMembers` (`app/actions/task.ts`) calls `getWorkspaceMembership(session.user.id, workspaceId)` first. A user with no ACTIVE membership gets `{ error: "Unauthorized" }` and the member query never runs.
- `getTaskLocation` (`app/actions/task.ts`) now resolves the task with `resolveTaskContext(taskId)`, which reads the task's real workspace and space and already ignores trashed tasks. It returns `{ error: "Task not found" }` when:
  - the task does not exist (or is in the Trash, or its workspace is not ACTIVE);
  - the task's real workspace is not the `workspaceId` the caller sent;
  - `checkSpaceAccess(userId, ctx.workspaceId, ctx.spaceId, "view")` is not `"ok"`.

  Otherwise it returns the task's own `{ spaceId, listId }`. All three failure cases give the same message, so a caller cannot tell a missing task from a task they may not see. The old `"Task has no space association"` message is gone: a task with no resolvable space now resolves to no context, so it reports "Task not found".
- `getWorkspaceTags` (`app/actions/task-tag.ts`, fixed in Task 2 of the same phase) follows the same rule as `getWorkspaceMembers`: `getWorkspaceMembership(session.user.id, workspaceId)` returns null, so the action returns `{ error: "Unauthorized" }` before querying tags. This doc describes that fix from the phase plan.

Exported names, parameters and the `{ error }` shape are unchanged, so no caller changes.

## Why it works

The workspace id sent by the client is no longer the thing that grants access. Membership is read from the database for the signed-in user, and a task's location is derived from the task row and then checked against the user's permission on that project. A workspace the user is not in returns nothing, and a task in a project they cannot see is indistinguishable from a task that does not exist.

## Tests

- `app/actions/task-bulk-scope.test.ts`
  - `getWorkspaceMembers`: a non-member of ws-2 gets `Unauthorized` and `db.select` is never called; a member still lists their own workspace.
  - `getTaskLocation`: a member of ws-1 cannot locate a ws-2 task, naming the real workspace without permission there is refused, a user with view access still gets the location, and an unknown task is not found.
- The `getWorkspaceTags` test lives in `app/actions/task-tag-scope.test.ts` (Task 2).

## Files

- `app/actions/task.ts`
- `app/actions/task-tag.ts` (Task 2)
- `app/actions/task-bulk-scope.test.ts`
