### Task 5: Epic service

**Files:**
- Modify: `lib/services/epic-service.ts` (replace the stub), `lib/services/task-service.ts` (`UpdateTaskPatch.epicId`, the type-change guards, the `loadTaskDetail` tail), `lib/services/task-list-service.ts` (`epicId` filter, item `epicId`), `app/actions/task.ts` (`updateTask` data `epicId`, `duplicateTask` keeps `epicId`), `app/actions/list.ts` (`duplicateList` remap).
- Create: `app/actions/epic.ts`, `lib/services/epic-service.test.ts`, `lib/services/task-service-epic.test.ts`, `app/actions/epic-scope.test.ts`.

**Interfaces (Produces):**
```ts
export type EpicRef = { id: string; seqNumber: number; title: string };
export type EpicProgress = { total: number; closed: number; hiddenCount: number };
export type EpicMember = { id: string; seqNumber: number; title: string; status: { name: string; color: string; type: string } | null; projectId: string };
export function checkEpicForCreate(...): ...; // final, Ruling 18
export function applyEpicChange(actor: Actor, ctx: TaskContext, epicId: string | null): Promise<{ ok: true; changed: boolean } | TaskServiceError>;
export function loadTaskEpic(actor: Actor, epicId: string): Promise<EpicRef | null>;
export function loadEpicProgress(actor: Actor, epicTaskId: string, workspaceId: string): Promise<{ progress: EpicProgress; members: EpicMember[] }>;
export function loadEpicSummaries(epicIds: string[], accessibleSpaceIds: readonly string[]): Promise<Map<string, EpicRef>>; // no query for []
export function searchEpics(actor: Actor, workspaceId: string, query: string, limit?: number): Promise<EpicRef[]>; // default 20, max 50, title ILIKE or #number
// app/actions/epic.ts
export async function searchEpicsAction(workspaceId: string, query: string): Promise<{ epics: EpicRef[] } | { error: string }>;
```
- `UpdateTaskPatch` gains `epicId?: string | null`. It is handled after the existing writes by `applyEpicChange`.
- Type change in `updateTask`:
  - To `epic` with an `epic_id` set → `EPIC_IN_EPIC_ERROR`.
  - From `epic` with live members → `EPIC_HAS_TASKS_ERROR`, checked before any write.
  - From `epic` with only trashed members → those members' `epic_id` is cleared in the same update.
- `loadTaskDetail` returns `epic: EpicRef | null`, and for epics `epicProgress` and `epicMembers`.
- `ListTasksFilters` gains `epicId?: string`, where `"none"` means `isNull`. `TaskListItem` gains `epicId: string | null`.

- [ ] **Step 1: Write the failing tests.**
  - `epic-service.test.ts`:
    - `"a member must be top-level and not an epic"`
    - `"the epic must be a live top-level epic in the same workspace"` (another workspace → `Epic not found`)
    - `"an archived epic is refused"`
    - `"View on the epic and Edit on the member are needed"`
    - `"a named agent without a grant on the epic's project gets Epic not found"`
    - `"retyping an epic with live members is refused"`
    - `"retyping with only trashed members clears them"`
    - `"a trashed epic reads as no epic"`
    - `"progress counts visible members and hides the rest"`
    - `"epic_changed is logged with from and to and refreshes both tasks"`
    - `"loadEpicSummaries makes no query for an empty list"`
  - `task-service-epic.test.ts`:
    - `"updateTask with epicId null removes membership"`
    - `"loadTaskDetail adds the epic select only when epic_id is set"` (select log)
    - `"no epicId means no new select for web actors"`
  - `task-list-service.test.ts`: `"epicId and none filter"`, `"items carry epicId"`.
  - `list-duplicate-limit.test.ts` harness: `"duplicateList remaps epic_id to the copied epic"`.
  - `epic-scope.test.ts`: `"searchEpicsAction is Unauthorized without a session"`.
- [ ] **Step 2: Run to see them fail.** Run in Docker: `pnpm vitest run lib/services/epic-service.test.ts lib/services/task-service-epic.test.ts lib/services/task-list-service.test.ts app/actions`. Expected: FAIL.
- [ ] **Step 3: Implement** to Ruling 18.
- [ ] **Step 4: Run.** Run in Docker: `pnpm vitest run lib app && pnpm typecheck && pnpm test`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(tasks): epics as parents`.

**Acceptance:** a card can join, leave and move between epics within the rules, and readers never show a trashed or hidden epic.

---

