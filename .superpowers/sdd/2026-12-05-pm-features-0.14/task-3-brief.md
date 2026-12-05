### Task 3: Archive and mark-duplicate services

**Files:**
- Modify: `lib/services/task-service.ts` (append section `// ─── Archive ───`), `lib/services/task-link-service.ts` (append `markDuplicate`), `app/actions/task.ts` (`archiveTask`, `unarchiveTask` become wrappers).
- Create: `lib/services/task-archive.test.ts`, `lib/services/mark-duplicate.test.ts`.

**Interfaces:**
- Consumes: `statusIdByRole` (Task 1), `linkTasks`, `setTaskStatus`, `createComment`, `marked_duplicate`.
- Produces:
  ```ts
  // task-service.ts
  export function archiveTask(actor: Actor, taskId: string): Promise<{ ok: true; changed: boolean } | TaskServiceError>;
  export function unarchiveTask(actor: Actor, taskId: string): Promise<{ ok: true; changed: boolean } | TaskServiceError>;
  // task-link-service.ts
  export const CANCELLED_STATUS_MISSING_ERROR = "This list has no Cancelled status. Give a closed status the role cancelled first.";
  export function markDuplicate(actor: Actor, input: { taskId: string; duplicateOfTaskId: string; comment?: unknown /* Tiptap doc */ }):
    Promise<{ ok: true; changed: boolean; linked: boolean; status: { id: string; name: string; type: string }; commentId: string | null } | TaskServiceError>;
  ```
- The web wrappers keep their signatures and return `{ ok: true }` or `{ error }`.

- [ ] **Step 1: Write the failing tests.**
  - `task-archive.test.ts`:
    - `"archive needs Edit and clears the pin fields"`
    - `"archiving an archived task changes nothing and logs nothing"`
    - `"an agent write logs with withActorSource"`
    - `"a read-only token is refused"`
    - `"a trashed task is Task not found"`
    - `"refreshes the list path with the taskId only when changed"`
    - `"unarchive mirrors archive"`
  - `mark-duplicate.test.ts`:
    - `"no cancelled-role status refuses before linking"` (no write recorded)
    - `"links duplicate_of, then moves to the first cancelled status"`
    - `"a repeat changes nothing and posts no second comment"`
    - `"link errors pass through"`: chain → `DUPLICATE_CHAIN_ERROR`, other target → `DUPLICATE_ALREADY_ERROR`.
    - `"logs marked_duplicate once"`
    - `"a listless task gets the no-list error"`
- [ ] **Step 2: Run to see them fail.** Run in Docker: `pnpm vitest run lib/services/task-archive.test.ts lib/services/mark-duplicate.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** to Rulings 2 and 3.
- [ ] **Step 4: Run.** Run in Docker: `pnpm vitest run lib app/actions && pnpm typecheck && pnpm test`. Expected: PASS, and `task-scope.test.ts` is unchanged.
- [ ] **Step 5: Commit** `feat(tasks): archive and mark-duplicate services`.

**Acceptance:** the services behave exactly like the web archive, and `markDuplicate` is safe to repeat.

---

