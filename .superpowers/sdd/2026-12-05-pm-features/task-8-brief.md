### Task 8 (UI): Links on task views, link indicators, Links filter

**Files:**
- Create: `components/task/task-links.tsx`, `components/task/task-link-indicators.tsx`
- Modify: `components/task/task-detail-panel.tsx`, `app/(app)/[workspaceId]/task/[taskId]/_components/task-detail-page.tsx`
- Modify: `app/(app)/[workspaceId]/[spaceId]/list/[listId]/page.tsx` (`loadLinkSummaries(taskIds)` after every existing load), `.../_components/list-view.tsx`, `.../_components/board-view.tsx`, `components/task/task-list-row.tsx`
- Modify: `lib/filters/task-filter.ts`, `lib/filters/task-filter.test.ts`

**Interfaces:**
- Consumes: `TaskLinksView`, `ExternalLinkView`, `LinkSummary`, `loadLinkSummaries` and the five web actions (Task 4); the detail payload's `links` / `externalLinks` (Task 4); `searchTasksForDependency` (existing picker search); `toastWithUndo`.
- Produces:
  - `TaskLinks({ workspaceId, spaceId, taskId, links, externalLinks, canEdit, onChanged })`, rendered under the existing `TaskDependencies` in panel and page, with title "Links":
    - "Related", "Duplicate of", "Duplicates": one row per `TaskLinkRef`. Each row shows `#number`, title (linked to `/${workspaceId}/task/${taskId}`), a status pill and the project name.
    - "Pull requests and links": one row per external link. A kind icon (GitPullRequest, GitBranch, GitCommit, Link), the label (or title) as an external link (`target="_blank" rel="noopener noreferrer"`), and for PRs a state `Badge` ("Open" `badge-success`, "Draft" muted, "Merged" `badge-primary`, "Closed" `badge-error`). With Edit, the state is changed through a small `Select` calling `updateExternalLinkAction`.
    - With Edit, remove buttons (ghost, `XIcon`, tooltip "Remove link") remove at once and show `toastWithUndo("Link removed", re-add)`.
    - "Add link" (`Popover`): a kind `Select` ("Relates to" / "Duplicate of") and the task search (same results as the dependency picker) calling `addTaskLinkAction`.
    - "Add URL" (`Popover`): `Input` URL, optional `Input` title, a kind `Select` defaulting to "Detect", and for Pull request a state `Select`, calling `addExternalLinkAction`.
    - Errors toast `res.error`. `hiddenCount > 0` shows the muted "+N in projects you can't open". With nothing to show and no Edit, the whole section is hidden. With Edit and nothing yet: "No links yet." plus the two buttons.
  - `TaskLinkIndicators({ summary })` for List rows and Board cards, after `TaskDependencyBadge`:
    - PR icon + count, colored by `prState` (open `text-success`, draft `text-base-content/60`, merged `text-primary`, closed `text-error`).
    - `LinkSimpleIcon` + `linkedTasks`.
    - A muted "Duplicate" `Badge` with tooltip "Duplicate of #N".
    - A `Tooltip` summarizes each. Renders nothing for an empty summary.
  - The List page passes `linkSummary` per task. `FilterableTask` gains `linkSummary?: LinkSummary`. `TaskFilterState` gains `linkFilter?: ("has_pr" | "has_links" | "duplicate")[]`, matching when the task meets any picked option.
  - A "Links" `FacetFilter` with "Has pull request", "Has linked tasks", "Duplicate" in List and Board, with chips, persisted.
- [ ] **Step 1: Write the failing tests.** `task-filter.test.ts`:
  - `"linkFilter has_pr, has_links and duplicate match the summary"`.
  - `"a task without a summary never matches a linkFilter"`.
- [ ] **Step 2: Run to see them fail.** Run in Docker: `pnpm vitest run lib/filters/task-filter.test.ts`. Expected: FAIL.
- [ ] **Step 3: Build** the indicators and the loader, then `TaskLinks` in panel and page, then the filter.
- [ ] **Step 4: Static checks.** Run in Docker: `pnpm typecheck && pnpm lint:tokens && pnpm exec biome check <touched files> && pnpm test`. Expected: PASS.
- [ ] **Step 5: Manual check** (BrowserOS neo, local instance):
  - Add "Relates to" and "Duplicate of" from the panel; both tasks show the link. Undo a removal.
  - Add a GitHub PR URL: detected as Pull request with label `o/r#n`. Set it Merged; the card's PR icon turns `text-primary`.
  - Links filter: Has pull request / Duplicate.
  - Link to a task in a private project as an admin, then view as a member without access: "+1 in projects you can't open".
  - View-only member: no add or remove controls.
  - Dark mode, narrow width.
- [ ] **Step 6: Commit** `feat(tasks): links and pull requests on task views`.

**Acceptance:** feature 3 is visible and editable on the web, on cards and in detail, within each viewer's access.

---

