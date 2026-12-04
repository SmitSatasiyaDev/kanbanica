# Solution: internal helpers exposed as server actions

**What changed:**

- `server/pinned-task.ts` and `server/list-pin.ts`: removed the `"use server"`
  directive. Each file now starts with a comment saying it holds internal
  helpers and the caller must authorize first. The function signatures are
  unchanged.
- `spaceRecipientUserIds` moved from `app/actions/space.ts` to the new
  `lib/space-recipients.ts` (no `"use server"`). Its space lookup is now scoped
  to the workspace (`space.id` and `space.workspaceId`), and it returns `[]`
  when the space is not in that workspace.
- `findOrCreateTagsByNames`, `TAG_COLORS` and `randomTagColor` moved from
  `app/actions/task-tag.ts` to the new `lib/tags.ts` (no `"use server"`).
  `createTag` keeps using `randomTagColor` from there.
- Callers now import from the new modules:
  - `app/actions/space.ts` (`archiveSpace`, `unarchiveSpace`)
  - `lib/services/task-service.ts` (`createTask`; the dynamic import of the
    action module became a static import, since the new module does not pull
    in the auth stack)
  - `lib/import-export/bulk-import-tasks.ts`
- `lib/use-server-boundary.test.ts` fails if either `server/*.ts` file becomes
  a `"use server"` module again, or if the two helpers are exported from the
  action modules again.

**Callers of the `server/*.ts` helpers:** only route handlers, and each checks
the session (401) before calling them:

- `app/api/tasks/[taskId]/pin/route.ts`: resolves the task and checks
  `canAccessSpace` on its project before `pinTask`. `unpinTask` and
  `isTaskPinned` act only on the session user's own pins.
- `app/api/tasks/[taskId]/pin-to-list/route.ts`: `requireSpacePermission` on
  the task's own project before `pinTaskToList` / `unpinTaskFromList`.
- `app/api/workspaces/[workspaceId]/pinned-tasks/route.ts` and
  `.../reorder/route.ts`: `getWorkspaceMembership` before `getPinnedTasks` /
  `reorderPinnedTasks`.
- `app/api/lists/[listId]/pinned-tasks/reorder/route.ts`:
  `requireSpacePermission` on the list's project before `reorderListPins`.

**Why it works:** Without the directive, a module's exports are plain functions
that only server code can import. Clients reach pinning only through the route
handlers above, which take the user from the session and authorize the derived
location before calling a helper. The moved helpers are likewise only called by
code that has already authorized.
