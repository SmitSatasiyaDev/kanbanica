### Task 4: Tag and link services, web link actions, links in task detail data

**Files:**
- Create: `lib/services/tag-service.ts`, `lib/services/tag-service.test.ts`
- Create: `lib/services/task-link-service.ts`, `lib/services/task-link-service.test.ts`
- Create: `app/actions/task-link.ts`, `app/actions/task-link-scope.test.ts`
- Modify: `app/actions/task-dependency.ts` (import `wouldCreateCycle` from the service; nothing else), `app/actions/task-dependency-scope.test.ts` (must pass unchanged)
- Modify: `lib/services/task-service.ts` (the final block of `loadTaskDetail` only)

**Interfaces:**
- Consumes: Task 1 (tables, `lib/task-links.ts`, cursor kind `tags`, events); `resolveTaskContext`, `actorRequireEditAccess`, `actorCanAccessSpace`, `actorAccessibleSpaceIds`, `actorCanUseWorkspace`, `withActorSource`, `actorAgentId`, `findOrCreateTagsByNames`.
- Produces (`tag-service.ts`):
  ```ts
  export const TAGS_NOT_FOUND_ERROR: string; export const AGENT_TAG_CREATE_ERROR: string; export const TAG_NAME_ERROR: string;
  export type TagView = { id: string; name: string; color: string };
  export function listTags(actor: Actor, opts: { workspaceId: string; query?: string; limit?: number; cursor?: string }): Promise<{ ok: true; items: TagView[]; nextCursor: string | null } | TaskServiceError>;
  export function resolveTagIds(actor: Actor, workspaceId: string, names: string[], opts: { createMissing: boolean }): Promise<{ ok: true; ids: string[] } | TaskServiceError>;
  export function setTaskTags(actor: Actor, taskId: string, input: { add?: string[]; remove?: string[]; createMissing?: boolean }): Promise<{ ok: true; tags: TagView[]; changed: boolean } | TaskServiceError>;
  ```
  - `listTags`:
    - `actorCanUseWorkspace`, else `"Workspace not found"`.
    - Order `lower(name)`, `id`. `query` is a case-insensitive substring. Cursor kind `tags`. Default 100, max 200.
  - `resolveTagIds`:
    - Names are trimmed. 1 to 50 characters, else `TAG_NAME_ERROR`.
    - Matching is case-insensitive within the workspace.
    - Missing names: `createMissing` false → `TAGS_NOT_FOUND_ERROR`; `actor.agent` → `AGENT_TAG_CREATE_ERROR`; otherwise `findOrCreateTagsByNames`.
  - `setTaskTags`:
    - Read-only → `READ_ONLY_ERROR`. Then `resolveTaskContext`, then Edit.
    - Resolve `add` (with `createMissing`) and `remove` (never creates; unknown names are ignored).
    - Insert `onConflictDoNothing().returning()` and delete `.returning()`.
    - One `tag_added` / `tag_removed` per changed tag, with `withActorSource(actor, { tagName })`.
    - Refresh when changed. Return the task's tags after the change.
- Produces (`task-link-service.ts`):
  ```ts
  export function wouldCreateCycle(taskId: string, dependsOnTaskId: string): Promise<boolean>; // moved verbatim from the action
  export type TaskLinkRef = { taskId: string; seqNumber: number; title: string; status: { name: string; color: string; type: string } | null; projectId: string; projectName: string };
  export type TaskLinksView = { blockedBy: TaskLinkRef[]; blocks: TaskLinkRef[]; relatesTo: TaskLinkRef[]; duplicateOf: TaskLinkRef | null; duplicates: TaskLinkRef[]; hiddenCount: number };
  export type ExternalLinkView = { id: string; kind: ExternalLinkKind; url: string; title: string | null; state: PrState | null; provider: "github" | "gitlab" | null; label: string; createdAt: string };
  export type LinkSummary = { pullRequests: number; prState: PrState | null; linkedTasks: number; duplicateOfNumber: number | null };
  export function linkTasks(actor: Actor, input: { taskId: string; targetTaskId: string; type: LinkType }): Promise<{ ok: true; changed: boolean } | TaskServiceError>;
  export function unlinkTasks(actor: Actor, input: { taskId: string; targetTaskId: string; type: LinkType }): Promise<{ ok: true; changed: boolean } | TaskServiceError>;
  export function addExternalLink(actor: Actor, taskId: string, input: { url: string; kind?: ExternalLinkKind; title?: string | null; state?: PrState | null }): Promise<{ ok: true; created: boolean; link: ExternalLinkView } | TaskServiceError>;
  export function updateExternalLink(actor: Actor, linkId: string, patch: { title?: string | null; state?: PrState | null }): Promise<{ ok: true; link: ExternalLinkView } | TaskServiceError>;
  export function removeExternalLink(actor: Actor, taskId: string, ref: { linkId?: string; url?: string }): Promise<{ ok: true; changed: boolean } | TaskServiceError>;
  export function loadTaskLinks(actor: Actor, ctx: TaskContext): Promise<{ links: TaskLinksView; externalLinks: ExternalLinkView[] }>;
  export function loadLinkSummaries(taskIds: string[]): Promise<Map<string, LinkSummary>>;
  ```
  - `linkTasks`:
    1. Checks, in order: read-only; `resolveTaskContext(taskId, actor)` (`"Task not found"`); Edit on it; self (`LINK_SELF_ERROR`); `resolveTaskContext(targetTaskId, actor)` plus `actorCanAccessSpace` (`LINK_TARGET_NOT_FOUND`); same workspace (`LINK_CROSS_WORKSPACE_ERROR`).
    2. `blocks`: Edit on the target too. Then `blocks` / `blocked_by`: an existing row → `changed: false`; `wouldCreateCycle` → `LINK_CYCLE_ERROR`; insert into `task_dependency` (`createId()` as the action does); log `dependency_added` on the dependent task with `withActorSource(actor, { dependsOnTaskId, depends_on_task_title })`.
    3. `relates_to`: normalize the pair, cap check (`LINK_LIMIT_ERROR`), insert `onConflictDoNothing().returning()`.
    4. `duplicate_of`:
       - The source's existing `duplicate_of` row: same target → `changed: false`; other target → `DUPLICATE_ALREADY_ERROR`.
       - The target has a `duplicate_of` row → `DUPLICATE_CHAIN_ERROR`.
       - Cap check, then insert. A unique violation → `DUPLICATE_ALREADY_ERROR`.
    5. When changed, log `link_added` `{ kind, targetTaskId, target_title, target_number }` on `taskId` and refresh both tasks' paths.
    - `createdBy = actor.userId`, `createdByAgentId = actorAgentId(actor) ?? null`.
  - `unlinkTasks`:
    - The same checks except the target's visibility: an invisible target can still be unlinked by id, because the row lives on a visible task. Edit is still needed on the target for `blocks`.
    - Deletes the matching row (normalized for `relates_to`). Logs `link_removed` or `dependency_removed`. `changed: false` when no row matched.
  - `addExternalLink`:
    - Edit on the task. `parseExternalUrl`, null → `EXTERNAL_URL_ERROR`. `kind` = given ?? inferred. `state` with a non-PR kind → `PR_STATE_KIND_ERROR`. `title` trimmed (empty → null).
    - An existing (`taskId`, `url`) row → update the fields that differ, log `external_link_updated` when any changed, `created: false`.
    - Otherwise a cap check (`EXTERNAL_LINK_LIMIT_ERROR`), insert, log `external_link_added`.
  - `updateExternalLink`: resolves the link's task (no row → `EXTERNAL_LINK_NOT_FOUND`), then Edit, then the same field rules.
  - `removeExternalLink`: exactly one of `linkId` / `url`. Matches only rows of `taskId`. Logs `external_link_removed`. `changed: false` when none matched.
  - `loadTaskLinks`:
    - `actorAccessibleSpaceIds(actor, ctx.workspaceId)` first.
    - Then one select per source: blockers, blocked, `task_link` rows in either direction, and external links. Each task join uses `effectiveTaskSpaceId` and `notDeleted()`.
    - Targets outside the accessible ids are dropped and counted in `hiddenCount`.
    - For `relates_to`, the other end is whichever side isn't `ctx.taskId`. For `duplicate_of`: rows with `taskId = ctx.taskId` → `duplicateOf`; rows with `targetTaskId = ctx.taskId` → `duplicates`.
    - Ordered by `seqNumber`.
  - `loadLinkSummaries`:
    - No query for `[]`. Otherwise three grouped selects: PR links per task with their states, `task_link` counts per task in either direction, and the `duplicate_of` target's `seqNumber`.
    - `prState` = the best state in the order `open` > `draft` > `merged` > `closed`.
- `loadTaskDetail`: after every existing select (and after the 0.11.0 agent-assignee load), `const { links, externalLinks } = await loadTaskLinks(actor, ctx);`, returned as `links` and `externalLinks`.
- Web actions (`app/actions/task-link.ts`, session → `webActor`, `"Unauthorized"` without a session):
  ```ts
  export async function addTaskLinkAction(taskId: string, targetTaskId: string, kind: TaskLinkKind): Promise<{ ok: true } | { error: string }>;
  export async function removeTaskLinkAction(taskId: string, targetTaskId: string, kind: TaskLinkKind): Promise<{ ok: true } | { error: string }>;
  export async function addExternalLinkAction(taskId: string, input: { url: string; kind?: ExternalLinkKind; title?: string; state?: PrState }): Promise<{ ok: true; link: ExternalLinkView } | { error: string }>;
  export async function updateExternalLinkAction(linkId: string, patch: { title?: string | null; state?: PrState | null }): Promise<{ ok: true } | { error: string }>;
  export async function removeExternalLinkAction(taskId: string, linkId: string): Promise<{ ok: true } | { error: string }>;
  ```

- [ ] **Step 1: Write the failing tests.**
  - `tag-service.test.ts`:
    - `"listTags pages by name with a tags cursor"`.
    - `"setTaskTags adds and removes by name case-insensitively and logs each change"`.
    - `"unknown names without createMissing are refused"`.
    - `"a named agent can't create tags"`.
    - `"a personal-token session can create tags"`.
    - `"read-only tokens are refused"`.
    - `"adding a tag the task has changes nothing"`.
    - `"a 51-character name is refused"`.
  - `task-link-service.test.ts`:
    - `"blocked_by writes a task_dependency row and logs dependency_added"`.
    - `"blocks needs Edit on the target"`.
    - `"a cycle is refused"`.
    - `"linking twice changes nothing"`.
    - `"relates_to is stored normalized and unlinks from either end"`.
    - `"duplicate_of to a second target is refused"`.
    - `"duplicate_of to a duplicate is refused"`.
    - `"an invisible target reads Target task not found"`.
    - `"a target in another workspace is refused after the visibility check"`.
    - `"the 101st link is refused"`.
    - `"loadTaskLinks hides targets outside the viewer's projects and counts them"`.
    - `"addExternalLink infers a GitHub PR and upserts by url"`.
    - `"state on a branch link is refused"`.
    - `"the 51st external link is refused"`.
    - `"removeExternalLink matches only the task's own rows"`.
    - `"loadLinkSummaries makes no query for an empty list and picks the best PR state"`.
    - `"agent writes stamp createdByAgentId and the activity agentId"`.
  - `task-link-scope.test.ts`:
    - `"each action is Unauthorized without a session"`.
    - `"passes the web actor and the ids through"`.
  - `task-dependency-scope.test.ts` passes unchanged.
  - `task-service.test.ts`: `"loadTaskDetail returns links and externalLinks from selects after all existing ones"`.
- [ ] **Step 2: Run to see them fail.** Run in Docker: `pnpm vitest run lib/services/tag-service.test.ts lib/services/task-link-service.test.ts app/actions/task-link-scope.test.ts lib/services/task-service.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** to the interfaces above.
- [ ] **Step 4: Run.** Run in Docker: `pnpm vitest run lib app/actions && pnpm typecheck && pnpm test`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(tasks): task links, external links and tag service`.

**Acceptance:** links of every kind can be made and removed through one service with the web's permission rules. The detail data shows them within the viewer's access.

---

