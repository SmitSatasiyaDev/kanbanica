### Task 1: Status service (list, create, update, delete) + workspace gate + web wrappers

**Files:**
- Create: `lib/services/workspace-gate.ts`
- Create: `lib/services/status-service.ts`
- Create: `lib/services/status-service.test.ts`
- Modify: `lib/services/task-service.ts` (delete the private `actorCanUseWorkspace`, lines ~149-164; import it from `workspace-gate.ts`)
- Modify: `app/actions/list.ts` (`createListStatus`, `updateListStatus`, `deleteListStatus`, `getListStatuses` become wrappers; remove the local `DEFAULT_STATUSES`, `statusNameTaken`, `duplicateStatusError`, `getNextStatusOrderIndex` once unused; `createList` and `duplicateList` keep working, `createList` now importing `DEFAULT_STATUSES` and `statusRowsFor` from the service until Task 2 replaces it)
- Create: `docs/bugs/<date>-bug-status-type-change-removes-last-closed-status.md` + `docs/bugs/<date>-solution-status-type-change-removes-last-closed-status.md`
- Create: `docs/bugs/<date>-bug-delete-status-crashes-on-archived-tasks.md` + `docs/bugs/<date>-solution-delete-status-crashes-on-archived-tasks.md`

**Interfaces:**
- Consumes: `Actor`, `READ_ONLY_ERROR` (`lib/services/actor.ts`); `authorizeList`, `authorizeStatus`, `isDenied` (`lib/services/resource-context.ts`); `getWorkspaceMembership` (`lib/permissions.ts`); `normalizeHexColor` (`lib/status-color.ts`); `notDeleted` (`lib/task-visibility.ts`); `refreshWorkspace` (`lib/realtime/refresh.ts`).
- Produces (later tasks rely on these exact names):

```ts
// lib/services/workspace-gate.ts
// false when a token restriction excludes the workspace, or (MCP only) the
// actor is not an ACTIVE non-GUEST member. Web actors: true, no DB query.
export async function actorCanUseWorkspace(actor: Actor, workspaceId: string): Promise<boolean>;

// lib/services/status-service.ts
export type StatusType = "OPEN" | "ACTIVE" | "CLOSED";
export type DashboardCategory = "OPEN" | "WORKING" | "REVIEW" | "COMPLETED";
export type StatusSeed = { name: string; color: string; type: StatusType; dashboardCategory: DashboardCategory; orderIndex: number };
export type StatusView = StatusSeed & { id: string };
export const DEFAULT_STATUSES: readonly StatusSeed[];                 // values in Design decision 11
export const DUPLICATE_NAME_CODE = "DUPLICATE_NAME";
export const STATUS_IN_USE_CODE = "STATUS_IN_USE";
export const LAST_CLOSED_STATUS_ERROR = "A list must have at least one closed status";
export const STATUS_USED_BY_HIDDEN_TASKS_ERROR =
  "Archived or trashed tasks still use this status. Restore and move them, or delete them permanently, first.";
export type StatusServiceError = {
  error: string;
  code?: typeof DUPLICATE_NAME_CODE | typeof STATUS_IN_USE_CODE;
  taskCount?: number;                                                  // set with STATUS_IN_USE only
};
// New rows for `listId`, one fresh createId() each, same order as `seeds`.
export function statusRowsFor(listId: string, seeds: readonly StatusSeed[]): (StatusView & { listId: string })[];
export async function listStatuses(actor: Actor, listId: string):
  Promise<{ ok: true; workspaceId: string; listId: string; statuses: StatusView[] } | StatusServiceError>;
export async function createStatus(actor: Actor, listId: string,
  input: { name: string; color: string; type: StatusType; dashboardCategory?: DashboardCategory }):
  Promise<{ ok: true; workspaceId: string; listId: string; status: StatusView } | StatusServiceError>;
export async function updateStatus(actor: Actor, statusId: string,
  patch: { name?: string; color?: string; type?: StatusType; dashboardCategory?: DashboardCategory }):
  Promise<{ ok: true; workspaceId: string; listId: string; status: StatusView } | StatusServiceError>;
export async function deleteStatus(actor: Actor, statusId: string):
  Promise<{ ok: true; workspaceId: string; listId: string; statusId: string } | StatusServiceError>;
```

Behavior, in this order (all writes: read scope -> `READ_ONLY_ERROR` first, before any DB call):
- Gate order everywhere: run the authorizer, then `actorCanUseWorkspace(actor, ctx.workspaceId)`; a gate failure returns the not-found message even when the authorizer said `forbidden`.
- `listStatuses`: `authorizeList(actor.userId, listId, "view")`; denied or gate false -> `{ error: "List not found" }`; then one select of the list's statuses ordered `orderIndex ASC, id ASC`.
- `createStatus`: `authorizeList(..., "full_access")`; `not_found`/gate -> `"List not found"`; `forbidden` -> `"You need Full Access to manage statuses"`; trimmed empty name -> `"Status name is required"`; `normalizeHexColor` null -> `"Color must be a hex value like #3B82F6"`; name taken in the list (`lower(trim(name))`, today's `statusNameTaken` SQL) -> `{ error: \`A group named “${name}” already exists in this list\`, code: "DUPLICATE_NAME" }`; `orderIndex` = max in list + 1000 (empty list -> 1000); insert with `dashboardCategory` defaulting to `"OPEN"`; refresh.
- `updateStatus`: `authorizeStatus(..., "full_access")`; `not_found`/gate -> `"Status not found"`; `forbidden` -> `"You need Full Access to manage statuses"`; name and color checks as in create (rename excludes its own id); if `ctx.type === "CLOSED"` and `patch.type` is set and not `"CLOSED"`, count other CLOSED statuses in `ctx.listId`, 0 -> `LAST_CLOSED_STATUS_ERROR`; update bound by `id = ctx.statusId AND list_id = ctx.listId`, with `updatedAt: new Date()`; re-select the row (missing -> `"Status not found"`); refresh.
- `deleteStatus`: authorize and gate as in update; then one `db.transaction` whose callback **returns** the outcome (no thrown sentinel strings): (1) count tasks with `status_id = id AND is_archived = false AND notDeleted()`; n > 0 -> `{ error: \`Reassign or delete the ${n} task(s) using this status first\`, code: "STATUS_IN_USE", taskCount: n }`; (2) count tasks with `status_id = id AND (is_archived = true OR deleted_at IS NOT NULL)`; > 0 -> `STATUS_USED_BY_HIDDEN_TASKS_ERROR`; (3) if `ctx.type === "CLOSED"`, count other CLOSED statuses in the list; 0 -> `LAST_CLOSED_STATUS_ERROR`; (4) delete bound by `id = ctx.statusId AND list_id = ctx.listId`. After a successful commit, refresh. No check on OPEN statuses (Design decision 5).

- [ ] **Step 1: Write the failing tests** in `lib/services/status-service.test.ts`. Wire `vi.mock("@/lib/permissions", async () => (await import("@/test/authz-mock")).permissionsMock())`, `vi.mock("@/lib/db", async () => (await import("@/test/authz-mock")).dbMock())`, `vi.mock("@/lib/realtime/refresh", () => ({ refreshWorkspace: vi.fn() }))`. Actors: `web = webActor({ user: { id: "u1", name: "Dana", email: "d@x.io" } })`, `mcp: Actor = { ...web, source: "mcp", tokenId: "tok" }`, `mcpRead = { ...mcp, scope: "read" }`. Default state: `authz.memberships = { "ws-1": "MEMBER" }`, `authz.perms = { "ws-1/space-A": "full_access" }`, `authz.spaces = { "space-A": "ws-1" }`; resolver rows from `listRow({ workspaceId: "ws-1", spaceId: "space-A", listId: "list-A" })` / `statusRow({ workspaceId: "ws-1", spaceId: "space-A", listId: "list-A", statusId: "st-A", type: ... })`, queued first in `dbState.selectQueue`. To assert where-clauses, record `eq`/`and` the way `app/actions/list-scope.test.ts` does.

```ts
describe("listStatuses", () => {
  it("returns the list's statuses for a viewer", ...)              // perms view; queue [listRow A], [rows]; expect { ok: true, listId: "list-A", statuses: rows }
  it("hides a list in another workspace", ...)                     // queue [listRow()] (ws-2); expect { error: "List not found" }; db.select called once
  it("GUEST over MCP gets not found despite full access", ...)     // memberships { "ws-1": "GUEST" }; actor mcp; expect "List not found"
  it("token restricted to another workspace gets not found", ...)  // { ...mcp, workspaceId: "ws-9" }; expect "List not found"
});
describe("createStatus", () => {
  it("refuses a read token before any query", ...)                 // READ_ONLY_ERROR; db.select not called; dbState.writes []
  it("needs Full Access", ...)                                     // perms edit; "You need Full Access to manage statuses"; writes []
  it("GUEST over MCP gets not found despite full access", ...)     // "List not found"; writes []
  it("inserts one normalized status and refreshes", ...)
    // input { name: " QA ", color: "f80", type: "ACTIVE" }; queue [listRow A], [] (name free), [{ maxIdx: 4000 }]
    // one insert into listStatus with { listId: "list-A", name: "QA", color: "#FF8800", type: "ACTIVE", dashboardCategory: "OPEN", orderIndex: 5000 }
    // refreshWorkspace toHaveBeenCalledWith("ws-1"); res.status.name === "QA"
  it("duplicate ignores case and spaces", ...)
    // name "done "; queue [listRow A], [{ id: "st-x" }]
    // toEqual { error: "A group named “done” already exists in this list", code: "DUPLICATE_NAME" }; writes []
  it("rejects a color that is not hex", ...)                       // color "blue"; "Color must be a hex value like #3B82F6"
});
describe("updateStatus", () => {
  it("hides a status in another workspace", ...)                   // queue [statusRow()]; "Status not found"; writes []
  it("refuses to change the last CLOSED status", ...)              // statusRow A type CLOSED; patch { type: "OPEN" }; queue [statusRow A], [{ remaining: 0 }]
                                                                  // toEqual { error: "A list must have at least one closed status" }; writes []
  it("allows it when another CLOSED status exists", ...)           // queue [statusRow A], [{ remaining: 1 }], [updatedRow]; ok; one update; refresh "ws-1"
  it("binds the update to the authorized list", ...)               // an and(...) call holds eq(listStatus.id, "st-A") and eq(listStatus.listId, "list-A")
  it("rejects a rename to another status's name", ...)             // code "DUPLICATE_NAME"; writes []
});
describe("deleteStatus", () => {
  it("refuses a read token", ...)                                  // READ_ONLY_ERROR; writes []
  it("hides a status in another workspace", ...)                   // "Status not found"; writes []
  it("GUEST over MCP gets not found despite full access", ...)     // "Status not found"; writes []
  it("refuses while active tasks use it", ...)                     // queue [statusRow A OPEN], [{ n: 2 }]
                                                                  // toEqual { error: "Reassign or delete the 2 task(s) using this status first", code: "STATUS_IN_USE", taskCount: 2 }; writes []
  it("refuses when only archived or trashed tasks use it", ...)    // queue [statusRow A OPEN], [{ n: 0 }], [{ n: 1 }]; STATUS_USED_BY_HIDDEN_TASKS_ERROR; writes []
  it("refuses to delete the last CLOSED status", ...)              // queue [statusRow A CLOSED], [{ n: 0 }], [{ n: 0 }], [{ remaining: 0 }]; LAST_CLOSED_STATUS_ERROR; writes []
  it("deletes the last OPEN status like the web does", ...)        // queue [statusRow A OPEN], [{ n: 0 }], [{ n: 0 }]; ok; one delete bound to id "st-A" and listId "list-A"; refresh "ws-1"
});
```

- [ ] **Step 2: Run the tests to see them fail.** Run in Docker: `pnpm vitest run lib/services/status-service.test.ts`. Expected: FAIL, cannot resolve `@/lib/services/status-service`.

- [ ] **Step 3: Implement `workspace-gate.ts` and `status-service.ts`** with the signatures and behavior above. Move task-service's private `actorCanUseWorkspace` body unchanged into `workspace-gate.ts` and import it back into `task-service.ts`. Name the count columns in the select (e.g. `{ n: count() }`) to match the test queues.

- [ ] **Step 4: Rewire the web actions in `app/actions/list.ts`.** Each keeps its exported signature and calls the service with `webActor(session)` after the session check (no session still returns `{ error: "Unauthorized" }`):
  - `createListStatus(_w, _s, listId, data)` -> `createStatus`; return `{ statusId: res.status.id }` or `{ error: res.error }` (drop `code`).
  - `updateListStatus(_w, _s, _l, statusId, data)` -> `updateStatus`; return `{ ok: true }` or `{ error }`.
  - `deleteListStatus(_w, _s, _l, statusId)` -> `deleteStatus`; return `{ ok: true }` or `{ error }`.
  - `getListStatuses(_w, _s, listId)` -> `listStatuses`; any error -> `{ error: "Unauthorized" }` (today's message); success -> `res.statuses`.

- [ ] **Step 5: Run the new and the existing tests.** Run in Docker: `pnpm vitest run lib/services/status-service.test.ts app/actions/list-scope.test.ts lib/services/task-service.test.ts lib/services/task-service-write.test.ts`. Expected: all PASS, with no edits to existing test files.

- [ ] **Step 6: Write the two bug-doc pairs.**
  - `status-type-change-removes-last-closed-status`: symptom (after changing the only CLOSED status to OPEN/ACTIVE, `complete_task` fails with "This list has no completed status." and the list has no done state); where (`updateListStatus`, `app/actions/list.ts`); root cause (only delete enforced the rule). Solution: guard in `updateStatus` (`lib/services/status-service.ts`), shared by web and MCP.
  - `delete-status-crashes-on-archived-tasks`: symptom (deleting a status used only by archived tasks throws an unhandled server error; trashed tasks were counted in the "Reassign or delete the N task(s)" message although they can't be reassigned); where (`deleteListStatus`); root cause (count filtered `is_archived = false` only, and `task.status_id` references `list_status` with `ON DELETE NO ACTION`). Solution: `deleteStatus` counts active tasks and archived/trashed tasks separately and refuses each with its own message.

- [ ] **Step 7: Typecheck and lint the touched files.** Run in Docker: `pnpm typecheck && pnpm exec biome check lib/services/workspace-gate.ts lib/services/status-service.ts lib/services/status-service.test.ts lib/services/task-service.ts app/actions/list.ts`. Expected: no errors, no new findings.

- [ ] **Step 8: Commit.** `git add` the files above; message `feat(services): shared status service for web and MCP` (+ attribution line).

---

