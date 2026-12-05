### Task 7 (UI): My Tasks "Waiting on you" section and sidebar count

**Files:**
- Create: `lib/my-tasks-waiting.ts`, `lib/my-tasks-waiting.test.ts`
- Modify: `components/my-tasks/my-tasks-view.tsx`, `components/workspace/workspace-shell.tsx`

**Interfaces:**
- Consumes: `getWaitingOnMe`, `WaitingTask` (Task 3); `GET /api/me/waiting-on-me` (Task 3); `useRealtimeRefetch`.
- Produces: `export function splitWaitingFirst<T extends { id: string }>(waiting: T[], tasks: T[]): { waiting: T[]; rest: T[] }`, where `rest` excludes waiting ids.
- My Tasks:
  - Fetch `getMyTasks` and `getWaitingOnMe` together. Refetch both on `useRealtimeRefetch`.
  - When there are waiting tasks and no `focus` param: render the group `"Waiting on you"` (icon `HourglassMediumIcon` `text-warning`, count) before the other groups. The search filter applies to it.
  - Each row is `TaskRow` with a muted sub-line `"Moved here by {name} · {relative}"`; it adds `AgentBadge` when `movedBy.type === "agent"`, and uses `"Waiting since {relative}"` when there is no mover. `{relative}` comes from date-fns `formatDistanceToNow(..., { addSuffix: true })`.
  - The header count is the distinct total.
- Sidebar:
  - `useSWR<{ count: number }>("/api/me/waiting-on-me", fetcher, { refreshInterval: 30_000 })` plus `useRealtimeRefetch(() => mutate())`.
  - My Tasks `badge: count > 0 ? count : null`.
  - The link gets `aria-label` and `title` `"{n} waiting on you"` when `n > 0`.
- [ ] **Step 1: Write the failing test.** `my-tasks-waiting.test.ts`:
  - `"waiting tasks come first and leave the rest"`
  - `"no waiting tasks leaves the list as is"`
- [ ] **Step 2: Run to see it fail.** Run in Docker: `pnpm vitest run lib/my-tasks-waiting.test.ts`. Expected: FAIL.
- [ ] **Step 3: Build** the helper, the section, then the badge.
- [ ] **Step 4: Static checks.** Run in Docker: `pnpm typecheck && pnpm lint:tokens && pnpm exec biome check <touched files> && pnpm test`. Expected: PASS.
- [ ] **Step 5: Manual check** (BrowserOS neo, local instance):
  - An agent moves a task to Waiting on You: the section shows it within 30 s (or live), and the badge counts it.
  - Moving it out clears both.
  - A `?focus=` link hides the section.
  - Dark mode, narrow width.
- [ ] **Step 6: Commit** `feat(my-tasks): waiting on you section and sidebar count`.

**Acceptance:** a person sees what agents are waiting on, first, on any page through the badge.

---

