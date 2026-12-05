# MCP Projects, Lists and Statuses + Copy Statuses Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use anthology-superpowers:subagent-driven-development (recommended) or anthology-superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let MCP agents create projects, lists and statuses, edit and delete statuses (#53), let a new project copy the statuses of an existing project on the web and over MCP (#54), and let agents read a list's statuses without a task (#55); ship as 0.9.0.

**Architecture:** The logic of `createSpace`, `createList`, `createListStatus`, `updateListStatus`, `deleteListStatus` and `getListStatuses` moves into two new services that take an `Actor` (`lib/services/status-service.ts`, `lib/services/project-create-service.ts`). The server actions become thin wrappers (session -> `webActor` -> service), and six new MCP tools in `lib/mcp/server.ts` call the same services, so permission checks, safeguards, validation and `refreshWorkspace` calls are identical on both paths. Copying statuses is one extra input on `createProject`, with a source resolver in the status service.

**Tech Stack:** Next.js 16 server actions, Drizzle ORM (Postgres), `@modelcontextprotocol/sdk` 1.32.2 + zod 4, Vitest 5 (node env, mocked DB via `test/authz-mock.ts`), React 19 + the `components/ui/` primitives.

**Spec:** the cards in the lead's brief (#53, #54, #55), the owner's scope change (CLAUDE.md MCP rules on branch `feat/mcp-projects-lists-statuses`, commit `a6c1c73`: delete and archive tools allowed when they enforce exactly the web action's permission and safeguards; no bulk tools), `docs/mcp.md` (sections 4, 5, 11), `docs/permission-model.md`. Rulings made here are listed under "Design decisions".

## Design decisions (read first)

1. **Status scoping: per list only.** `list_status.list_id` (FK, cascade) is the only owner of a status (`db/schema/list.ts`). Projects have no statuses of their own. A new project gets one list named "List" with four default statuses; every new list gets the same four. The Sprint board mixes statuses of all lists in a project, but they are still list rows. So `create_status` and `list_statuses` take `listId`, `update_status` and `delete_status` take `statusId`, and "copy statuses from a project" means "copy the statuses of that project's first active list".
2. **Source list for copying (#54):** the source project's first non-archived list ordered by `orderIndex ASC, createdAt ASC, id ASC`, the same order as the sidebar (`app/(app)/[workspaceId]/layout.tsx`). Its statuses are copied with name, color, type and `dashboardCategory`, in `orderIndex, id` order, renumbered `1000, 2000, ...`. No active list, or a first list with no CLOSED status: refuse with a fixed message and write nothing. Without `copyStatusesFrom`, the default four are used as today.
3. **#55: new tool `list_statuses(listId)`, not a `listId` alternative on `list_task_statuses`.** (a) One required argument is easier for a model than "taskId or listId" (the `get_task` either-form needs a runtime check and an extra error path). (b) The agent holds a `listId` from `list_lists` / `create_list` / `create_project`, and the tool name matches that noun. (c) It can return `color` and `dashboardCategory`, which `update_status` needs, without changing `list_task_statuses`' output contract. (d) The web `getListStatuses` becomes a wrapper over the same service. Cost: one more tool.
4. **Delete yes, archive not planned.** `delete_status` mirrors the web `deleteListStatus` through one shared service function, `deleteStatus`. `archive_status` is **not** in this plan: statuses have no archive state (no column on `list_status`, no web action), so there is no web action whose permission and safeguards it could mirror. Building it needs an owner decision (new column, what an archived status means on the board, list, sprint and task pickers). Raised as an open question; no task depends on it. No bulk tools.
5. **Status safeguards (shared by web and MCP):**
   - Create, update, delete need **Full access** on the status's project (today's web level).
   - **Type change of the last CLOSED status is refused** with `"A list must have at least one closed status"` (bug fix: today `updateListStatus` allows it and `complete_task` then fails).
   - **Delete is refused while active tasks use the status** (non-archived, not in the Trash): `Reassign or delete the ${n} task(s) using this status first`, plus `code: "STATUS_IN_USE"` and `taskCount`. Today the count also includes trashed tasks; trashed tasks move to the next rule.
   - **Delete is refused while archived or trashed tasks use the status**: `"Archived or trashed tasks still use this status. Restore and move them, or delete them permanently, first."` (bug fix: today the delete hits `task.status_id`'s `ON DELETE NO ACTION` foreign key and the server action throws an unhandled error).
   - **Deleting the last CLOSED status is refused** (`"A list must have at least one closed status"`, as today).
   - **The last OPEN status may be deleted**, as on the web today: `createTask` falls back to the list's first status when no OPEN status exists (`defaultStatusId`, `lib/services/task-service.ts`).
6. **Create tools count against the create limit.** `create_project`, `create_list` and `create_status` use `creates: true` (`mcp:create:<userId>`, 30/min, plus `mcp:write`, 60/min). `update_status` and `delete_status` count against the write limit only.
7. **Permissions equal the web:** create project = workspace OWNER/ADMIN (`createSpace`); create list = Full access on the project (`createList`); create/update/delete status = Full access (`*ListStatus`); list statuses = View (`getListStatuses`); copy source = View on the source project (`canAccessSpace`, non-archived) in the same workspace. MCP adds only the token rules: read-scope tokens refused on writes, token workspace restriction, no access where the owner is a GUEST.
8. **No activity log entries and no notifications.** The web actions write neither (`writeActivityLog` is task-scoped), so the services don't either. Every mutation calls `refreshWorkspace(workspaceId)` as the web actions do today.
9. **No schema change, no migration.**
10. **Existing web messages are kept**, with one intended change: `createList` on a project the caller cannot see now answers `"Project not found"` (was `"You need Full Access to create lists in this space"`), per `docs/permission-model.md` section 10. One assertion in `app/actions/list-scope.test.ts` changes. No other existing test may change.
11. **Default statuses have one source:** `DEFAULT_STATUSES` in `lib/services/status-service.ts`, with the `app/actions/list.ts` values (Todo `#6B7280` OPEN/OPEN 1000, In Progress `#3B82F6` ACTIVE/WORKING 2000, Review `#F59E0B` ACTIVE/REVIEW 3000, Done `#10B981` CLOSED/COMPLETED 4000). `createSpace`'s copy used order 0..3; relative order is the same, so nothing visible changes. `app/actions/onboarding.ts` keeps its own set (different colors, out of scope).

## Global Constraints

- Follow `CLAUDE.md` on the base branch. New project/list/status logic lives in `lib/services/*` and takes an `Actor`; server actions and MCP tools only call it.
- Location always comes from the resource's own row (`authorizeSpace` / `authorizeList` / `authorizeStatus`, `lib/services/resource-context.ts`). The only caller-supplied location is `create_project`'s `workspaceId`, checked against the actor's membership.
- MCP rules: read-scope token -> `"This token is read-only."` (`READ_ONLY_ERROR`, `lib/services/actor.ts`) before any DB call; a token restricted to another workspace, or used by someone who is a GUEST in the target workspace, gets the tool's not-found message. No bulk tools.
- Token-gate failures always return the not-found message, even when the authorizer would say forbidden (no existence probing).
- The token gate for **web** actors makes no DB query (keeps the select order the existing `*-scope.test.ts` files rely on).
- Every service mutation calls `void refreshWorkspace(workspaceId)` after its write, with the workspace from the resolved row.
- MCP error text reaching the model comes only from `SAFE_ERRORS` or fixed strings in `lib/mcp/server.ts`; unknown errors stay `"Something went wrong. Try again later."`.
- UI: only `components/ui/` primitives (Select, Label), daisyUI tokens (`text-base-content/60` for muted text), `rounded-md` on the trigger. User-facing copy says "project", never "space".
- US English in code, comments, docs and UI copy.
- Bug fix documentation: one `docs/bugs/{YYYY-MM-DD}-bug-<title>.md` + `{YYYY-MM-DD}-solution-<title>.md` pair per fixed bug, date = the day the fix is committed.
- Tests, typecheck, lint and build run in Docker, mounting only the worktree root, run from that root (the named volume keeps Linux `node_modules` off the host):
  `docker run --rm -v "$PWD":/w -v kanbanica_node_modules:/w/node_modules -w /w node:26-bookworm-slim bash -c 'npm i -g pnpm@12.15.0 >/dev/null 2>&1 && pnpm install --frozen-lockfile >/dev/null && <CMD>'`
  Below, "Run in Docker: `<CMD>`" means that command with `<CMD>` filled in. For `pnpm build` add `-e DATABASE_URL=postgresql://build:build@localhost:5432/build -e APP_SECRET=build-time-placeholder-value-000000000000 -e NEXT_TELEMETRY_DISABLED=1` before the image name (same values as CI).
- `pnpm lint` is advisory in CI and has a backlog; lint only touched files: `pnpm exec biome check <files>` must report no new findings.
- Commits end with the attribution line from the session's system reminder. PRs target `main`.

## PR split and order

| PR | Branch | Tasks | Branch from | Targets |
|----|--------|-------|-------------|---------|
| A | `feat/mcp-projects-lists-statuses` (exists; holds the CLAUDE.md rule change `a6c1c73`) | 1, 2, 3 | that branch as is | `main` |
| B | `feat/copy-project-statuses` | 4, 5, 6 | PR A's branch after Task 3 | `main` (rebase onto `main` once A merges) |

- Tasks 1 -> 2 -> 3 run in order (2 imports Task 1's service; 3 calls both).
- Task 4 needs Tasks 2 and 3 in its base: it edits `project-create-service.ts`, `status-service.ts`, `lib/mcp/server.ts`, `server.test.ts` and the MCP docs.
- **Task 5 (web picker) may run in parallel with Tasks 1-4.** Its files (`components/workspace/create-space-modal.tsx`, `components/workspace/workspace-shell.tsx`) overlap with no other task. It depends only on the `createSpace` signature in Task 4's Interfaces, so its typecheck passes once Task 4 is in the same branch; run its final typecheck after merging Task 4.
- Task 6 (release) is last in PR B, after 4 and 5.

## Review Focus

1. **An agent changes the type of a list's only CLOSED status.** Expect a refusal (`"A list must have at least one closed status"`), not a list where `complete_task` breaks. Test: Task 1, `updateStatus` "refuses to change the last CLOSED status".
2. **Deleting a status that only archived or trashed tasks use.** Expect the fixed "Archived or trashed tasks still use this status..." refusal, not a database error. Test: Task 1, `deleteStatus` "refuses when only archived or trashed tasks use it".
3. **A project creator later demoted to GUEST** still holds a `FULL_ACCESS` row (`docs/permission-model.md` section 1). Over MCP they must get "not found" from every new tool, never a write. Tests: Task 1 and Task 2, "GUEST over MCP gets not found despite full access".
4. **Status names that differ only by case or surrounding spaces** ("done " vs "Done") on create and on rename. Expect the duplicate refusal with `code: "DUPLICATE_NAME"`. Test: Task 1, "duplicate ignores case and spaces".
5. **`copyStatusesFrom` pointing at an archived project, a project in another workspace, or a project with no lists.** Expect a fixed error and no project, list or status rows written. Tests: Task 4.

---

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

### Task 2: Project and list creation service + web wrappers

**Files:**
- Create: `lib/services/project-create-service.ts`
- Create: `lib/services/project-create-service.test.ts`
- Modify: `app/actions/space.ts` (`createSpace` becomes a wrapper; remove its local `DEFAULT_STATUSES`)
- Modify: `app/actions/list.ts` (`createList` becomes a wrapper; `duplicateList` keeps using the list order-index helper)
- Modify: `app/actions/list-scope.test.ts:232-234` (the one intended change, Design decision 10: expect `{ error: "Project not found" }`)

**Interfaces:**
- Consumes: Task 1 (`actorCanUseWorkspace`, `DEFAULT_STATUSES`, `statusRowsFor`, `StatusView`, `StatusServiceError`, `DUPLICATE_NAME_CODE`); `allowedWorkspaces` (`lib/services/task-context.ts`); `authorizeSpace`, `isDenied` (`resource-context.ts`); `getWorkspaceMembership` (`lib/permissions.ts`).
- Produces:

```ts
// lib/services/project-create-service.ts
export const PROJECT_ADMIN_ERROR = "Only Admin and Owner can create Spaces";   // today's web text
export type CreateProjectInput = {
  workspaceId: string; name: string; color: string; isPrivate: boolean; logoEmoji?: string | null;
};                                                                              // Task 4 adds copyStatusesFrom
export async function createProject(actor: Actor, input: CreateProjectInput): Promise<
  | { ok: true; workspaceId: string; projectId: string; listId: string; listName: string; statuses: StatusView[] }
  | StatusServiceError>;
export type CreateListInput = { name: string; color?: string | null; description?: string | null };
export async function createList(actor: Actor, projectId: string, input: CreateListInput): Promise<
  | { ok: true; workspaceId: string; projectId: string; listId: string; name: string; statuses: StatusView[] }
  | StatusServiceError>;
// Next order index for an active list in the project (max + 1000); app/actions/list.ts duplicateList imports it.
export async function nextListOrderIndex(projectId: string): Promise<number>;
```

Behavior, in this order:
- `createProject`: read scope -> `READ_ONLY_ERROR`. Role lookup: MCP actor -> `(await allowedWorkspaces(actor, input.workspaceId))[0]?.role` (applies the token restriction, the GUEST rule and the ACTIVE-workspace check); none -> `{ error: "Workspace not found" }`. Web actor -> `(await getWorkspaceMembership(actor.userId, input.workspaceId))?.role` (today's single lookup). Role not OWNER/ADMIN -> `PROJECT_ADMIN_ERROR`. Trimmed empty name -> `"Space name is required"`. Exact-name match in the workspace -> `{ error: \`A space named "${name}" already exists in this workspace\`, code: "DUPLICATE_NAME" }`. `orderIndex` = count of projects in the workspace. One transaction: insert `space` (`createdBy: actor.userId`), insert `spaceMember { userId: actor.userId, permission: "FULL_ACCESS" }`, insert `list { name: "List", orderIndex: 0, createdBy: actor.userId }`, insert `statusRowsFor(listId, DEFAULT_STATUSES)`. Then `refreshWorkspace(input.workspaceId)`. Return `listName: "List"` and the inserted statuses without `listId`.
- `createList`: read scope -> `READ_ONLY_ERROR`; `authorizeSpace(actor.userId, projectId, "full_access")`; `not_found` or gate false -> `"Project not found"`; `forbidden` -> `"You need Full Access to create lists in this space"`; trimmed empty name -> `"List name is required"`; `orderIndex = await nextListOrderIndex(ctx.spaceId)`; one transaction inserting the list (`color`, `description` default `null`) and `statusRowsFor(listId, DEFAULT_STATUSES)`; `refreshWorkspace(ctx.workspaceId)`.

- [ ] **Step 1: Write the failing tests** in `lib/services/project-create-service.test.ts` (same wiring and actors as Task 1; do not mock `@/lib/services/task-context`, so `allowedWorkspaces` reads its membership rows from `dbState.selectQueue`).

```ts
describe("createProject", () => {
  it("refuses a read token", ...)                         // READ_ONLY_ERROR; writes []
  it("refuses a MEMBER", ...)                             // web, memberships { "ws-1": "MEMBER" }; PROJECT_ADMIN_ERROR; writes []
  it("MCP: token restricted to another workspace", ...)   // { ...mcp, workspaceId: "ws-9" }; "Workspace not found"; writes []
  it("MCP: GUEST gets Workspace not found", ...)          // queue [[{ workspaceId: "ws-1", role: "GUEST" }]]; "Workspace not found"
  it("rejects a blank name", ...)                         // name "  "; "Space name is required"
  it("duplicate project name", ...)                       // web OWNER; queue [[{ id: "sp-x" }]]; code "DUPLICATE_NAME"; writes []
  it("OWNER creates project, member row, list and default statuses in one transaction", ...)
    // memberships { "ws-1": "OWNER" }; queue [] (name free), [{ value: 3 }]
    // db.transaction called once; writes in order: insert space (orderIndex 3, createdBy "u1"),
    // insert spaceMember (permission "FULL_ACCESS", userId "u1"), insert list (name "List", orderIndex 0),
    // insert listStatus with 4 rows whose { name, color, type, dashboardCategory, orderIndex } equal DEFAULT_STATUSES
    // refreshWorkspace toHaveBeenCalledWith("ws-1"); res.statuses.length === 4
});
describe("createList", () => {
  it("refuses a read token", ...)
  it("needs Full Access", ...)                            // perms edit; "You need Full Access to create lists in this space"
  it("hides a project in another workspace", ...)         // queue [spaceRow()]; "Project not found"; writes []
  it("GUEST over MCP gets not found despite full access", ...)  // memberships GUEST, perms full_access; "Project not found"
  it("creates the list with default statuses", ...)       // queue [spaceRow A], [{ maxIdx: 2000 }]; list insert orderIndex 3000; 4 status rows; refresh "ws-1"
});
```

- [ ] **Step 2: Run to see them fail.** Run in Docker: `pnpm vitest run lib/services/project-create-service.test.ts`. Expected: FAIL, module not found.

- [ ] **Step 3: Implement `project-create-service.ts`** per the behavior above.

- [ ] **Step 4: Rewire the web actions.** `createSpace(workspaceId, data)` -> `createProject(webActor(session), { workspaceId, ...data })`, returning `{ spaceId: res.projectId, listId: res.listId }` or `{ error }`. `createList(_w, spaceId, data)` -> the service's `createList` (import as `createListService` to avoid the clash), returning `{ listId }` or `{ error }`. Remove the actions' own `void refreshWorkspace` calls for these two (the services refresh). `duplicateList` imports `nextListOrderIndex` instead of the local helper. Update `list-scope.test.ts:232-234` to `{ error: "Project not found" }`.

- [ ] **Step 5: Run the tests.** Run in Docker: `pnpm vitest run lib/services/project-create-service.test.ts app/actions/list-scope.test.ts app/actions/space-scope.test.ts app/actions/list-duplicate-limit.test.ts`. Expected: all PASS.

- [ ] **Step 6: Typecheck and lint touched files.** Run in Docker: `pnpm typecheck && pnpm exec biome check lib/services/project-create-service.ts lib/services/project-create-service.test.ts app/actions/space.ts app/actions/list.ts`. Expected: clean.

- [ ] **Step 7: Commit.** Message `feat(services): shared project and list creation for web and MCP`.

---

### Task 3: MCP tools (list_statuses, create_project, create_list, create_status, update_status, delete_status) + docs

**Files:**
- Modify: `lib/mcp/server.ts`
- Modify: `lib/mcp/server.test.ts`
- Modify: `docs/mcp.md`, `docs/mcp-user-guide.md`, `docs/permission-model.md` (section 9), `CLAUDE.md` (MCP "Actor + services" bullet only; the Rules bullet is already updated on the base branch)

**Interfaces:**
- Consumes: Task 1 `listStatuses`, `createStatus`, `updateStatus`, `deleteStatus`, `DUPLICATE_NAME_CODE`, `STATUS_IN_USE_CODE`, `STATUS_USED_BY_HIDDEN_TASKS_ERROR`, `LAST_CLOSED_STATUS_ERROR`; Task 2 `createProject`, `createList`.
- Produces (the agent-facing contract; Task 4 extends `create_project`). New `ToolDef` flag `destructive?: boolean`: when true, write annotations use `destructiveHint: true` instead of `false`.

| Tool | Input (zod) | Returns | Flags |
|------|-------------|---------|-------|
| `list_statuses` | `listId: z.string()` | `[{ id, name, type, color, dashboardCategory }]`, board order | `readOnly: true` |
| `create_project` | `workspaceId: z.string()`, `name: z.string().trim().min(1).max(100)`, `color?: z.string().regex(/^#[0-9a-fA-F]{6}$/)` (default `"#3B82F6"`), `isPrivate?: z.boolean()` (default `false`) | `{ id, name, workspaceId, isPrivate, list: { id, name }, statuses: [{ id, name, type }], url }`, `url = ${APP_URL}/${workspaceId}/${projectId}/list/${listId}` | `readOnly: false, creates: true` |
| `create_list` | `projectId: z.string()`, `name: z.string().trim().min(1).max(100)` | `{ id, name, projectId, statuses: [{ id, name, type }], url }` | `readOnly: false, creates: true` |
| `create_status` | `listId`, `name: z.string().trim().min(1).max(100)`, `color: z.string().max(20)`, `type: z.enum(["OPEN","ACTIVE","CLOSED"])`, `dashboardCategory?: z.enum(["OPEN","WORKING","REVIEW","COMPLETED"])` | `{ id, name, type, color, dashboardCategory, listId }` | `readOnly: false, creates: true` |
| `update_status` | `statusId`, optional `name`, `color`, `type`, `dashboardCategory` (same zod as create) | same shape as `create_status` | `readOnly: false, idempotent: true` |
| `delete_status` | `statusId: z.string()` | `{ deleted: true, id, listId }` | `readOnly: false, destructive: true` |

Tool rules:
- `create_status` without `dashboardCategory` passes the type's default: OPEN -> `"OPEN"`, ACTIVE -> `"WORKING"`, CLOSED -> `"COMPLETED"` (tool level only; the service default stays `"OPEN"` for web parity).
- `update_status` with none of the four fields -> `isError` `"Pass at least one of name, color, type or dashboardCategory."`; service not called.
- `update_status` / `delete_status` service error `"Status not found"` -> `"Status not found. Use list_statuses to see valid ids."` (handled in the tool before `serviceError`; the shared `SAFE_ERRORS` entry talks about a task's list).
- `serviceError` additions: `code === DUPLICATE_NAME_CODE` -> `"That name is already used here. Pick another name."`; `code === STATUS_IN_USE_CODE` -> `` `${taskCount} task(s) still use this status. Move them to another status with set_task_status first.` `` (taskCount is a number from our own count, safe to show).
- New `SAFE_ERRORS` entries (exact): `"Only Admin and Owner can create Spaces"` -> `"Only workspace Owners and Admins can create projects."`; `"Space name is required"`, `"List name is required"`, `"Status name is required"` -> `"The name is required."`; `"You need Full Access to create lists in this space"` -> `"You need Full Access on this project to create lists."`; `"You need Full Access to manage statuses"` -> `"You need Full Access on this project to manage statuses."`; `"List not found"` -> `"List not found"`; `"Color must be a hex value like #3B82F6"`, `LAST_CLOSED_STATUS_ERROR`, `STATUS_USED_BY_HIDDEN_TASKS_ERROR` -> themselves.
- Update the `ToolDef.creates` comment to "Creates a task, project, list or status". In `create_task`'s description replace "ids from list_task_statuses on any task in the list" with "ids from list_statuses".
- Descriptions (exact text):
  - `list_statuses`: "List the statuses of a list, in board order, as [{ id, name, type, color, dashboardCategory }]. type is OPEN, ACTIVE or CLOSED. Statuses belong to a list, not to a project. Use it before create_task (statusId), set_task_status, update_status or delete_status. Get listId from list_lists."
  - `create_project`: "Create a project (also called a space) in a workspace. It starts with one list named List with the statuses Todo, In Progress, Review and Done. Needs the Owner or Admin role in the workspace. Returns the new project, its list and statuses, and a url. Project names must be unique in the workspace. Only create what the user asked for."
  - `create_list`: "Create a list in a project (get projectId from list_projects). It starts with the statuses Todo, In Progress, Review and Done. Needs Full Access on the project. Returns the list, its statuses and a url."
  - `create_status`: "Add a status to a list. color is a hex value like #3B82F6. type decides the board behavior: OPEN, ACTIVE or CLOSED (CLOSED counts as done). dashboardCategory (OPEN, WORKING, REVIEW, COMPLETED) only affects workspace analytics; it defaults from type. Names must be unique in the list. Needs Full Access on the project."
  - `update_status`: "Rename a status or change its color, type or dashboardCategory. Pass only the fields to change. A list must keep at least one CLOSED status. Needs Full Access on the project."
  - `delete_status`: "Permanently delete a status from its list. This cannot be undone. It is refused while any task uses the status (move those tasks with set_task_status first; archived and trashed tasks count too), and a list must keep at least one CLOSED status. Needs Full Access on the project. Confirm with the user before deleting."

- [ ] **Step 1: Write the failing tests** in `lib/mcp/server.test.ts`. Add mocks for `@/lib/services/status-service` (`listStatuses`, `createStatus`, `updateStatus`, `deleteStatus`, plus the real constant values `DUPLICATE_NAME_CODE: "DUPLICATE_NAME"`, `STATUS_IN_USE_CODE: "STATUS_IN_USE"`, `LAST_CLOSED_STATUS_ERROR`, `STATUS_USED_BY_HIDDEN_TASKS_ERROR` copied verbatim) and `@/lib/services/project-create-service` (`createProject`, `createList`).

```ts
// "tool list": rename to "registers the twenty-six tools ..."; add the 6 names to the sorted list;
//   list_statuses in the readOnlyHint list; update_status in the idempotent list;
//   create_project, create_list, create_status in the destructiveHint false / readOnlyHint false list;
//   expect(byName.get("delete_status")?.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: true }).
// "read-only tokens": add to `writes`:
//   ["create_project", { workspaceId: "w1", name: "P" }], ["create_list", { projectId: "s1", name: "L" }],
//   ["create_status", { listId: "l1", name: "QA", color: "#112233", type: "OPEN" }],
//   ["update_status", { statusId: "st1", name: "X" }], ["delete_status", { statusId: "st1" }]
//   and add the 5 service mocks to the not-called list.
describe("project, list and status tools", () => {
  it("create_project passes defaults and returns ids and url", ...)
    // createProject resolves { ok: true, workspaceId: "w1", projectId: "p1", listId: "l1", listName: "List",
    //   statuses: [{ id: "st1", name: "Todo", type: "OPEN", color: "#6B7280", dashboardCategory: "OPEN", orderIndex: 1000 }] }
    // createProject toHaveBeenCalledWith(writeActor, { workspaceId: "w1", name: "P", color: "#3B82F6", isPrivate: false })
    // JSON.parse(text) toEqual { id: "p1", name: "P", workspaceId: "w1", isPrivate: false, list: { id: "l1", name: "List" },
    //   statuses: [{ id: "st1", name: "Todo", type: "OPEN" }], url: "https://app.example.com/w1/p1/list/l1" }
  it("create tools count against the create limit", ...)
    // create_project, create_list, create_status: consumeRateLimits keys include "mcp:write:u1" and "mcp:create:u1"
    // update_status, delete_status: keys exactly ["mcp:write:u1"]
  it("create_status defaults dashboardCategory from type", ...)   // type CLOSED -> createStatus called with dashboardCategory "COMPLETED"
  it("update_status needs at least one field", ...)               // { statusId: "st1" } -> isError; updateStatus not called
  it("update_status and delete_status map Status not found", ...) // text "Status not found. Use list_statuses to see valid ids."
  it("maps a duplicate name to a fixed message", ...)             // createList resolves { error: 'A space named "x" ...', code: "DUPLICATE_NAME" } -> "That name is already used here. Pick another name."
  it("maps the admin error", ...)                                 // "Only Admin and Owner can create Spaces" -> "Only workspace Owners and Admins can create projects."
  it("delete_status returns the deleted id", ...)                 // deleteStatus resolves { ok: true, workspaceId: "w1", listId: "l1", statusId: "st1" } -> { deleted: true, id: "st1", listId: "l1" }
  it("delete_status explains tasks in use", ...)                  // { error: "Reassign ...", code: "STATUS_IN_USE", taskCount: 3 } -> "3 task(s) still use this status. Move them to another status with set_task_status first."
  it("delete_status passes the hidden-tasks and last-closed messages", ...)  // each reaches the model unchanged
  it("list_statuses returns the list's statuses", ...)            // 2 statuses; text equals [{ id, name, type, color, dashboardCategory }] x2 (no orderIndex)
  it("list_statuses maps List not found", ...)                    // text "List not found"
});
```

- [ ] **Step 2: Run to see them fail.** Run in Docker: `pnpm vitest run lib/mcp/server.test.ts`. Expected: FAIL (tool count, unknown tools).

- [ ] **Step 3: Implement the six tools** in `lib/mcp/server.ts` with `define(...)`: `list_statuses` after `list_task_statuses`; the five writes after `update_task`. Add the `destructive` flag to `ToolDef` and the annotations builder. Map service results to the output shapes above.

- [ ] **Step 4: Run the tests.** Run in Docker: `pnpm vitest run lib/mcp/server.test.ts app/api/mcp/route.test.ts`. Expected: PASS.

- [ ] **Step 5: Update docs.**
  - `docs/mcp.md`: new section "## 12. Phase 6: projects, lists and statuses (decided 2026-12-05)" with the tool table above, the status-scoping note (Design decision 1), the permission levels (7), the delete safeguards (5), "create tools count against `mcp:create`" (6), and "Not built: `archive_status` — statuses have no archive state, so there is no web action to mirror." In section 5.1, change the Phase 5 sentence ("They are specified in §11.1 (20 tools in total).") to mention Phase 6 and "26 tools in total". Replace section 5.1's note "**Never exposed:** delete, archive, trash, bulk operations, settings. Members are read-only through `list_members`." with: "**Never exposed:** bulk operations, the Trash and settings. Delete and archive tools exist only where they enforce exactly the matching web action's permission and safeguards (today: `delete_status`, section 12). Members are read-only through `list_members`." In section 6 ("The no-destructive-tools rule limits the damage") write "The narrow set of write tools, with no bulk tools, limits the damage." In section 11.4's table extend the `mcp:create:<userId>` row to `create_task`, `create_subtask`, `create_project`, `create_list`, `create_status`.
  - `docs/mcp-user-guide.md`: add rows `list_statuses` (read), `create_project`, `create_list`, `create_status`, `update_status`, `delete_status` (write). In Limits write "30 of them creating tasks, projects, lists or statuses". Replace line 77 ("There are no delete, archive or bulk tools.") with: "Statuses belong to a list. Creating a project needs the Owner or Admin role; creating a list or creating, changing or deleting a status needs Full Access on the project. `delete_status` is the only delete tool: it is refused while any task (including archived or trashed ones) uses the status, and a list always keeps at least one done status. There are no archive or bulk tools."
  - `docs/permission-model.md` section 9: add "Project, list and status changes go through `lib/services/project-create-service.ts` and `lib/services/status-service.ts`, the same code as the web actions, so the levels and safeguards are identical."
  - `CLAUDE.md`, MCP "Actor + services" bullet: "New task, comment, attachment, project, list or status logic goes in a service".

- [ ] **Step 6: Full verification for PR A.** Run in Docker: `pnpm test && pnpm typecheck && pnpm lint:tokens`, then the build command (Global Constraints) with `pnpm build`, then `pnpm exec biome check lib/mcp/server.ts lib/mcp/server.test.ts`. Expected: all tests pass, no type errors, lint:tokens clean, build succeeds.

- [ ] **Step 7: Manual acceptance** (local instance: `pnpm db:local` + `pnpm dev`, Claude Code connected per `docs/mcp-user-guide.md`). With an Owner write token: `create_project` -> an open browser tab's sidebar shows the project without reload; `create_list` in it; `list_statuses` on the new list; `create_status` "QA" ACTIVE; `update_status` "Done" to OPEN is refused; `delete_status` on "QA" succeeds and the board updates live; create a task in "Review", archive it, then `delete_status` "Review" -> the archived-or-trashed message; the same delete from the web Manage Statuses dialog shows the same message as a toast. With a read token: each write returns "This token is read-only.". With a MEMBER token: `create_project` -> "Only workspace Owners and Admins can create projects.".

- [ ] **Step 8: Commit** (`feat(mcp): project, list and status tools`), push `feat/mcp-projects-lists-statuses`, open PR A against `main` (#53, #55) with the PR attribution line from the session's system reminder.

---

### Task 4: Copy statuses from a project (service, web action, MCP param)

**Files:**
- Modify: `lib/services/status-service.ts`, `lib/services/status-service.test.ts`
- Modify: `lib/services/project-create-service.ts`, `lib/services/project-create-service.test.ts`
- Modify: `app/actions/space.ts` (`createSpace` data gains `copyStatusesFrom`)
- Create: `app/actions/space-create.test.ts`
- Modify: `lib/mcp/server.ts`, `lib/mcp/server.test.ts`, `docs/mcp.md` (section 12), `docs/mcp-user-guide.md`

**Interfaces:**
- Consumes: Tasks 1-3; `canAccessSpace` (`lib/permissions.ts`).
- Produces:

```ts
// lib/services/status-service.ts
export const COPY_SOURCE_NOT_FOUND = "Project to copy statuses from not found";
export const COPY_SOURCE_NO_LIST = "That project has no lists to copy statuses from";
export const COPY_SOURCE_NO_CLOSED = "That project's first list has no closed status, so its statuses can't be copied";
// Seeds from the source project's first active list (Design decision 2), renumbered 1000, 2000, ...
export async function statusSeedsFromProject(actor: Actor, workspaceId: string, sourceProjectId: string):
  Promise<{ ok: true; seeds: StatusSeed[] } | StatusServiceError>;

// lib/services/project-create-service.ts
export type CreateProjectInput = { ...as in Task 2...; copyStatusesFrom?: string | null };

// app/actions/space.ts (Task 5 calls this)
export async function createSpace(workspaceId: string, data: {
  name: string; color: string; isPrivate: boolean; logoEmoji?: string | null; copyStatusesFrom?: string | null;
}): Promise<{ spaceId: string; listId: string } | { error: string }>;
```

Behavior:
- `statusSeedsFromProject`: `canAccessSpace(actor.userId, workspaceId, sourceProjectId)` false -> `COPY_SOURCE_NOT_FOUND` (covers missing, other workspace, archived, invisible) with no DB query; select the first list `space_id = source AND is_archived = false ORDER BY order_index, created_at, id LIMIT 1`, none -> `COPY_SOURCE_NO_LIST`; select its statuses `ORDER BY order_index, id`; no CLOSED among them -> `COPY_SOURCE_NO_CLOSED`; map to seeds with `orderIndex: (i + 1) * 1000`.
- `createProject`: after the duplicate-name check and before the count and the transaction, when `copyStatusesFrom` is a non-empty string call `statusSeedsFromProject(actor, input.workspaceId, copyStatusesFrom)`; an error is returned as is (nothing written); success inserts `statusRowsFor(listId, seeds)` instead of the defaults. `null`, `undefined` or `""` -> defaults.
- MCP `create_project` gains `copyStatusesFrom?: z.string()`, described: "A projectId (from list_projects, same workspace). The new project's list gets the statuses of that project's first list. Default: Todo, In Progress, Review, Done." Append to the tool description: "Pass copyStatusesFrom to reuse another project's statuses." Add the three `COPY_*` messages to `SAFE_ERRORS`, each mapping to itself.

- [ ] **Step 1: Write the failing tests.**

```ts
// status-service.test.ts
describe("statusSeedsFromProject", () => {
  it("copies the first active list's statuses in order, renumbered", ...)
    // authz.memberships { "ws-1": "OWNER" }, authz.spaces { "space-A": "ws-1", "space-S": "ws-1" }
    // queue [{ id: "list-S1" }], [{ name: "Backlog", color: "#111111", type: "OPEN", dashboardCategory: "OPEN", orderIndex: 5 },
    //                             { name: "Shipped", color: "#222222", type: "CLOSED", dashboardCategory: "COMPLETED", orderIndex: 9 }]
    // seeds toEqual [{ name: "Backlog", ..., orderIndex: 1000 }, { name: "Shipped", ..., orderIndex: 2000 }]
  it("refuses a project in another workspace", ...)            // space-S -> "ws-2"; COPY_SOURCE_NOT_FOUND; db.select not called
  it("refuses an archived project", ...)                       // authz.archived ["space-S"]; COPY_SOURCE_NOT_FOUND
  it("refuses a project with no active list", ...)             // queue []; COPY_SOURCE_NO_LIST
  it("refuses when the first list has no CLOSED status", ...)  // COPY_SOURCE_NO_CLOSED
});
// project-create-service.test.ts
it("copyStatusesFrom inserts the copied statuses instead of the defaults", ...)  // status insert row names === ["Backlog", "Shipped"]
it("a bad copy source writes nothing", ...)            // source in ws-2 -> COPY_SOURCE_NOT_FOUND; dbState.writes []; db.transaction not called
it("copyStatusesFrom null keeps the defaults", ...)
// app/actions/space-create.test.ts (mock next/headers, @/lib/auth, @/lib/services/project-create-service)
it("passes copyStatusesFrom to the service and maps the result", ...)
  // createSpace("ws-1", { name: "P", color: "#3B82F6", isPrivate: false, copyStatusesFrom: "space-S" })
  // createProject toHaveBeenCalledWith(expect.objectContaining({ source: "web", userId: "u1" }),
  //   expect.objectContaining({ workspaceId: "ws-1", copyStatusesFrom: "space-S" }))
  // createProject resolves ok with projectId "p1", listId "l1" -> result toEqual { spaceId: "p1", listId: "l1" }
it("returns Unauthorized without a session", ...)
// server.test.ts
it("create_project passes copyStatusesFrom", ...)        // createProject called with objectContaining({ copyStatusesFrom: "s9" })
it("maps the copy errors", ...)                          // each COPY_* message reaches the model unchanged
```

- [ ] **Step 2: Run to see them fail.** Run in Docker: `pnpm vitest run lib/services/status-service.test.ts lib/services/project-create-service.test.ts app/actions/space-create.test.ts lib/mcp/server.test.ts`. Expected: FAIL on the new cases only.

- [ ] **Step 3: Implement** `statusSeedsFromProject`, the `createProject` branch, the `createSpace` pass-through and the MCP param.

- [ ] **Step 4: Run the tests.** Same command as Step 2. Expected: PASS.

- [ ] **Step 5: Docs.** `docs/mcp.md` section 12: add `copyStatusesFrom` to the `create_project` row and a "Copy statuses" paragraph (Design decision 2, the three errors, View on the source, same workspace). `docs/mcp-user-guide.md`: "`create_project` can copy the statuses of another project in the same workspace (`copyStatusesFrom`)."

- [ ] **Step 6: Typecheck and lint touched files.** Run in Docker: `pnpm typecheck && pnpm exec biome check lib/services/status-service.ts lib/services/status-service.test.ts lib/services/project-create-service.ts lib/services/project-create-service.test.ts app/actions/space.ts app/actions/space-create.test.ts lib/mcp/server.ts lib/mcp/server.test.ts`. Expected: clean.

- [ ] **Step 7: Commit.** `feat(projects): copy statuses from an existing project`.

- [ ] **Step 8 (lead ruling): fix `duplicateList` dropping `dashboardCategory`.** `duplicateList` (`app/actions/list.ts`) copies a list's statuses without `dashboardCategory`. Copy it too (reuse the same status-copy helper as Step 1 if the shapes match). Add a test in the existing list-action test file showing the copied statuses keep `dashboardCategory`, and add a `docs/bugs` pair (`duplicate-list-drops-status-dashboard-category`). Separate commit: `fix(lists): keep status dashboard category when duplicating a list`.

---

### Task 5: "Statuses" picker in the create-project dialog

**Files:**
- Modify: `components/workspace/create-space-modal.tsx`
- Modify: `components/workspace/workspace-shell.tsx` (pass the options at the `<CreateSpaceModal` render, ~line 417)

**Interfaces:**
- Consumes: `createSpace(workspaceId, { ..., copyStatusesFrom?: string | null })` from Task 4; `Select`, `SelectTrigger`, `SelectValue`, `SelectContent`, `SelectItem` (`components/ui/select.tsx`, `value` / `onValueChange` as in `components/workspace/invite-link-card.tsx`); `Label`.
- Produces:

```ts
export interface CopyStatusSource { id: string; name: string; logoEmoji: string | null; firstListName: string }
interface CreateSpaceModalProps { onOpenChange: (open: boolean) => void; open: boolean; workspaceId: string; copySources: CopyStatusSource[] }
```

Rules:
- `workspace-shell.tsx` builds `copySources` from its `spaces` prop (active projects the user can access; the server re-checks): `spaces.filter((s) => s.lists.length > 0).map((s) => ({ id: s.id, name: s.name, logoEmoji: s.logoEmoji, firstListName: s.lists[0].name }))`. `s.lists` is in sidebar order, so `lists[0]` is the list whose statuses get copied.
- New field after Visibility: `Label` "Statuses" and a `Select` (trigger `w-full`), value `"default"` by default. Items: `default` -> "Default (Todo, In Progress, Review, Done)", then one item per source, label `` `${logoEmoji ? `${logoEmoji} ` : ""}${name}` ``, value = project id. Hide the field when `copySources` is empty.
- Under the select, a muted hint (`text-base-content/60 text-xs`) only when a project is chosen: "Copies the statuses of the {firstListName} list in {name}."
- Submit passes `copyStatusesFrom: copyFrom === "default" ? null : copyFrom`. Reset to `"default"` after success with the other fields. A server error shows in the existing `toast.error(result.error)`.

- [ ] **Step 1: Implement** the prop, the field and the wiring.
- [ ] **Step 2: Typecheck and lint.** Run in Docker: `pnpm typecheck && pnpm lint:tokens && pnpm exec biome check components/workspace/create-space-modal.tsx components/workspace/workspace-shell.tsx`. Expected: clean (needs Task 4 in the branch).
- [ ] **Step 3: Manual check in the browser (BrowserOS neo) against `pnpm db:local` + `pnpm dev`.** As an Owner: open Create a Project; the Statuses select lists projects with lists; pick one whose first list has custom statuses; create; the new project's board shows those statuses in that order. Pick "Default": the four defaults. Light and dark theme: trigger radius, hover and focus ring match the dialog's other fields. Archive the chosen source project in another tab, then submit: toast "Project to copy statuses from not found" and no project is created.
- [ ] **Step 4: Commit.** `feat(projects): statuses picker in the create-project dialog`.

---

### Task 6: Release 0.9.0

**Files:**
- Modify: `package.json` (`"version": "0.9.0"`)
- Modify: `CHANGELOG.md` (new section under `## [Unreleased]`)
- Modify: `README.md` (generated image-tag block only, via `pnpm docs:sync`)

**Interfaces:** none.

- [ ] **Step 1: Bump the version** in `package.json` from `0.8.0` to `0.9.0`.
- [ ] **Step 2: Add the changelog section** directly under `## [Unreleased]`, heading `## [0.9.0] - YYYY-MM-DD` (the day PR B merges; the heading must match the version exactly, `docs/releasing.md`), with:
  - `### Added`: MCP tools `create_project`, `create_list`, `create_status`, `update_status`, `delete_status` (same permissions and safeguards as the web: Owner/Admin to create a project, Full Access for lists and statuses; a status in use, or the last closed status, can't be deleted) and `list_statuses` (a list's statuses without a task). New projects can copy the statuses of an existing project, in the create-project dialog and with `create_project`'s `copyStatusesFrom`.
  - `### Changed`: creating a project, list or status over MCP counts against the 30-per-minute create limit.
  - `### Fixed`: changing the type of a list's only closed status is refused, so every list keeps a done status. Deleting a status that only archived or trashed tasks use shows a clear message instead of failing with a server error.
  - No Upgrade notes (no migration, no env change).
- [ ] **Step 3: Sync the README block.** Run in Docker: `pnpm docs:sync && pnpm docs:check`. Expected: the generated block in `README.md` shows `ghcr.io/stack256org/kanbanica:0.9.0`; the check exits 0.
- [ ] **Step 4: Full verification for PR B.** Run in Docker: `pnpm test && pnpm typecheck && pnpm lint:tokens`, then the build command with `pnpm build`. Expected: all pass.
- [ ] **Step 5: Commit** `Kanbanica 0.9.0`, push `feat/copy-project-statuses`, open PR B against `main` (#54 + release) with the PR attribution line. After merge, CI on `main` then `release.yml` create tag `v0.9.0` and the GitHub Release; watch with `gh run watch`.

## Open questions (do not block any task)

1. `archive_status`: statuses have no archive state and no web action. Recommendation: do not build it; `delete_status` with its in-use refusal covers removal. If the owner wants it, it needs its own card: a `list_status.is_archived` column + migration, the web UI, and rules for the board, list view, sprint board and status pickers.
2. Found, not fixed: `duplicateList` copies statuses without `dashboardCategory` (`app/actions/list.ts`, status insert), so copies fall back to `"OPEN"` and skew Workspace Overview analytics. Candidate for a separate bug card.
