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

