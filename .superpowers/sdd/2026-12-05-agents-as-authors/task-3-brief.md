### Task 3: Access cap in services + MCP agent rules

**Files:**
- Create: `lib/services/actor-access.ts`, `lib/services/actor-access.test.ts`
- Modify: `lib/services/workspace-gate.ts`, `lib/services/task-context.ts`, `lib/services/task-service.ts` (permission calls only), `lib/services/comment-service.ts` (`requireSpaceAccess` and its callers), `lib/services/attachment-service.ts` (permission calls), `lib/services/project-service.ts`, `lib/services/notification-service.ts`, `lib/services/project-create-service.ts`, `lib/mcp/server.ts`
- Tests: `lib/services/task-context.test.ts`, `lib/services/project-create-service.test.ts`, `lib/services/task-service-write.test.ts`, `lib/mcp/server.test.ts`

**Interfaces:**
- Consumes: `Actor.agent` (Task 1). Grants are present on agent actors from Task 2; tests build actors by hand.
- Produces (`lib/services/actor-access.ts`):
  ```ts
  export function agentMaySee(actor: Actor, spaceId: string): boolean;               // true for non-agents
  export function capByAgent(actor: Actor, spaceId: string, level: SpaceLevel | null): SpaceLevel | null; // min(level, grant); null without a grant
  export function actorSpacePermission(actor: Actor, workspaceId: string, spaceId: string): Promise<SpaceLevel | null>;
  export function actorCanAccessSpace(actor: Actor, workspaceId: string, spaceId: string): Promise<boolean>;
  export function actorAccessibleSpaceIds(actor: Actor, workspaceId: string, archivedOnly?: boolean): Promise<string[]>; // owner's ids ∩ grant keys
  export function actorCheckSpaceAccess(actor: Actor, workspaceId: string, spaceId: string, minLevel: SpaceLevel): Promise<SpaceAccess>; // owner "ok" + grant below minLevel -> "forbidden"
  export function actorRequireViewAccess(actor: Actor, workspaceId: string, spaceId: string): Promise<{ error: string } | null>;
  export function actorRequireEditAccess(actor: Actor, workspaceId: string, spaceId: string): Promise<{ error: string } | null>; // { error: "Forbidden" } like lib/permissions
  ```
  Non-agent actors: each async wrapper calls its `@/lib/permissions` counterpart exactly once with `actor.userId` and returns the result unchanged. Agent actors: `!agentMaySee` returns `null` / `false` / `"not_found"` / `{ error: "Forbidden" }` with no call; otherwise call the owner function, then cap.
- Produces (call sites): every permission call in `lib/services/*.ts` that passes `actor.userId` is replaced by the matching `actor*` wrapper (today: `task-service.ts` in `listMyTasks`, `searchTasks`, `loadTaskDetail`, `getTask`, `setTaskStatus`, `assignTask`, `createTask`, `createSubtask`, `updateTask`, the attachment read path; `comment-service.ts` `requireSpaceAccess(actor, ...)`; `attachment-service.ts` upload rule and `readAttachment`; `project-service.ts` four `getAccessibleSpaceIds`; `notification-service.ts` one). The assignee check `canAccessSpace(r.userId, ...)` stays.
- `resolveTaskContext(taskId, actor)`: after the existing MCP membership check, `if (actor && !agentMaySee(actor, spaceId)) return null;` (pure, no query).
- `authorizeWithGate`: uses `actorCheckSpaceAccess` instead of `checkSpaceAccess(actor.userId, ...)`.
- `project-create-service.ts`: `export const AGENT_PROJECT_ERROR = "Agents can't create projects.";` `createProject` returns it right after the read-only check when `actor.agent` is set, before any query.
- `lib/mcp/server.ts`: `const AGENT_NO_INBOX_ERROR = "Agents have no inbox.";` `list_notifications` and `mark_notifications_read` return `errorResult(AGENT_NO_INBOX_ERROR)` when `actor.agent` is set, before the service call. `SAFE_ERRORS` gains `[AGENT_PROJECT_ERROR, AGENT_PROJECT_ERROR]`. The per-call log line adds `agent=${actor.agent?.id ?? "-"}` after `token=`.

- [ ] **Step 1: Write the failing tests.**
  - `actor-access.test.ts` (`vi.mock("@/lib/permissions")` with `vi.fn`s): `"web actor: each wrapper calls lib/permissions once with the user id and returns its result"`; `"agent without a grant: not_found / false / null / Forbidden, and lib/permissions is not called"`; `"view grant caps an Admin owner: view ok, edit forbidden"`; `"full_access grant never exceeds an edit owner"` (`actorSpacePermission` -> `"edit"`); `"agent grant on a project the owner can't see is not_found"` (owner `canAccessSpace` false, `getSpacePermission` null); `"public project, owner without a row: view ok, edit forbidden even with an edit grant"`; `"accessible ids are the owner's ids that have a grant"` (owner `[s1,s2,s3]`, grants `{s2,s4}` -> `[s2]`).
  - `task-context.test.ts`: `"agent without a grant on the task's project resolves to null"`; `"agent with a grant resolves"`; `"agent whose owner is a GUEST resolves to null"`.
  - `project-create-service.test.ts`: `"createProject refuses an agent before any query"` (`AGENT_PROJECT_ERROR`, `db.select` not called); `"createList by an agent with an edit grant is refused; with full_access it succeeds"`.
  - `task-service-write.test.ts`: `"setTaskStatus by an agent with a view grant is refused although the owner is Admin"`.
  - `server.test.ts`: `"list_notifications and mark_notifications_read refuse agent tokens"` (`isError`, text `"Agents have no inbox."`, service mocks not called); `"create_project passes the agent refusal through"`.
- [ ] **Step 2: Run to see them fail.** Run in Docker: `pnpm vitest run lib/services lib/mcp/server.test.ts`. Expected: new tests FAIL.
- [ ] **Step 3: Implement** `actor-access.ts`, then swap the call sites, `resolveTaskContext`, `authorizeWithGate`, `createProject` and the MCP changes.
- [ ] **Step 4: Prove no permission call keeps the owner id.** Run: `grep -rnE -A2 "(requireViewAccess|requireEditAccess|requireFullAccess|checkSpaceAccess|canAccessSpace|getSpacePermission|getAccessibleSpaceIds)\(" lib/services lib/mcp --include="*.ts" --exclude="*.test.ts"`. Expected: the only hits are inside `actor-access.ts` and the assignee check on `r.userId`.
- [ ] **Step 5: Run everything.** Run in Docker: `pnpm vitest run lib/services lib/mcp app/actions && pnpm typecheck && pnpm test`. Expected: PASS, with every pre-existing `*-scope.test.ts` unchanged.
- [ ] **Step 6: Commit** `feat(agents): cap agent access by project grants`.

**Acceptance:** an agent reaches only granted projects, never above its owner's level; web behavior and query order unchanged; agents can't create projects or read the owner's inbox.

---

