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

