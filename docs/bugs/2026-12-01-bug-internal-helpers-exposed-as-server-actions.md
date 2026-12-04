# Bug: internal helpers exposed as server actions

**Symptom:** Several helpers meant for trusted server code were exported from
modules marked `"use server"`. In Next.js every export of such a module is a
server action: a POST endpoint that any client can call with arguments of its
choosing. None of these helpers checked the session, and each took the acting
user or the location from its arguments.

**Where:**

- `server/pinned-task.ts` (`"use server"`): `pinTask(taskId, userId,
  workspaceId)`, `unpinTask(taskId, userId)`, `getPinnedTasks(userId,
  workspaceId)`, `reorderPinnedTasks(userId, workspaceId, orderedIds)`,
  `isTaskPinned(taskId, userId)`.
- `server/list-pin.ts` (`"use server"`): `pinTaskToList(taskId, actorId)`,
  `unpinTaskFromList(taskId)`, `reorderListPins(listId, orderedTaskIds)`.
- `app/actions/space.ts`: `spaceRecipientUserIds(workspaceId, spaceId)`, which
  returns the user ids of a project's audience. It also read the space by id
  alone, so a space of another workspace was treated as part of the given one.
- `app/actions/task-tag.ts`: `findOrCreateTagsByNames(workspaceId, names)`,
  which reads and creates tags in any workspace.

**Root cause:** The helpers were placed in `"use server"` files for
convenience. The only intended callers are route handlers and server code that
authorize first, but the directive also published them as actions that trust
the caller's `userId` / `actorId` / `workspaceId`. A caller could, for example,
read another user's pinned tasks, pin or reorder tasks as another user, or list
the members of another workspace's project.

**Reachability:** The action ids were registered. The production build
manifest from before the fix (`.next/server/server-reference-manifest.json`)
has an entry for all 8 exports of `server/pinned-task.ts` and
`server/list-pin.ts`, and for `spaceRecipientUserIds` and
`findOrCreateTagsByNames`. Their only workers are route handlers: the pin and
list-pin routes, the import `validate`/`confirm` routes and, for
`spaceRecipientUserIds`, the MCP route. No page or client component imports
them. Not verified is whether an action id whose only workers are route
handlers can be invoked by a client POST with a `Next-Action` header. The
helpers are treated as exposed: the ids exist, and a future client import would
make them callable with no further code change.
