# Task 9 report: template and role controls (create project, create list, status settings)

Branch `wt-pm-task9`, from e8e3640 (0.11.0 final plus Tasks 1, 2, 3, 5).

Status: DONE_WITH_CONCERNS. Concern 1 (the "quick-created task lands in Todo" check) fails on this base and needs Task 7.

## What was built

- `components/common/status-choice-field.tsx` (new): the shared "Statuses" field. Options: "Default (...)", "Full workflow (...)" (labels from `STATUS_TEMPLATES`), a separator, then "Copy from <project>" per source. Under the select: a color-dot legend of the template's statuses, or the "Copies the statuses and roles of ..." hint for a copy source. Long project names truncate in the trigger and the options (full text in `title`). Exports `CopyStatusSource` (re-exported from `create-space-modal` as before).
- `lib/status-choice.ts` (new, pure): values `template:default`, `template:full_workflow` or a project id. `normalizeStatusChoice` (a vanished source falls back to default), `statusChoiceInput` (returns `{ statusTemplate }` or `{ copyStatusesFrom }`, never both).
- `components/workspace/create-space-modal.tsx`: the Statuses field is always shown; resets to `template:default` when the dialog closes; sends `statusChoiceInput(...)` to `createSpace`.
- `components/list/create-list-modal.tsx`: same field, new `copySources` prop, sent to `createList`. Fixes: the form gets `min-w-0` (a long source name blew the dialog wider than the viewport); the color dots get `aria-label`, `aria-pressed`, a `focus-visible` outline (they had `focus:outline-none` and no replacement) and `gap-1.5` so all ten fit one row at 390.
- Callers: `workspace-shell.tsx` builds `copySources` once (`useMemo`) for both modals. `empty-space.tsx` takes `copySources`; `[spaceId]/page.tsx` loads them with the new `lib/status-copy-sources.ts` (`loadStatusCopySources`: projects the user can open, first non-archived list in the order `statusSeedsFromProject` copies), only when the user can manage lists. `quick-actions.tsx` already passed `copySources` and needed no change.
- `components/list/list-statuses-settings.tsx`: `Status.role` (F8). Help text under the header (Global Constraints copy). A `RoleSelect` ("None", then only roles that fit the type, `STATUS_ROLE_LABELS`) in the add form and the edit form. Each row shows its role label. Edit form: changing the type shows "None" for a role that no longer fits and a line "The role is cleared on save: it doesn't fit this type."; the role is only sent when the user picked one, so the server's `roleCleared` drives the toast "Role cleared: it didn't fit the new type." (`toast.info`). Label column widened to `w-32` so "Dashboard category" no longer wraps; the selects are `w-40` and line up.
- `components/list/manage-statuses-dialog.tsx`: `Status.role` (F8). Its callers (`task-detail-page`, `task-detail-panel`, `create-task-modal`) compile unchanged: their `onSaved` handlers take a narrower type. They now receive `role` in the callback, for Task 7.
- `lib/status-role-options.ts` (new, pure): `roleOptionsForType`, `shownRole`, `roleToSend`, `roleValue`/`roleFromValue`, `NO_ROLE_VALUE`.
- The 0.10.0 drag reorder (`DndContext`, `persistOrder`) is untouched.

Drag reorder, "Move up/down" and delete were not edited. Reorder was exercised (see Verification).

## Tests

New: `lib/status-choice.test.ts` (7), `lib/status-role-options.test.ts` (10). I wrote the implementation files in the same step as the tests, so I confirmed RED afterwards by moving the two implementation files aside: both test files failed to load (import errors), then passed with the files back. No test exists for the components (no component test harness in this repo).

## Verification

Docker `node:26-bookworm-slim`, worktree mounted, own `node_modules` volume (removed afterwards):
- `pnpm typecheck`: no errors.
- `pnpm lint:tokens`: clean.
- `pnpm test`: `Tests 3206 passed (3206)`.
- Biome on touched files: no rule counts above the base, except `noJsxPropsBind` +1 in `list-statuses-settings.tsx` (inline `onValueChange`, the pattern already used 20 times in that file). New files: clean. Formatted with `biome format --write`.

Rendered in BrowserOS Neo on a throwaway stack (compose project `kanbanica-pm9`, port 3962, postgres 16 plus `next dev`, seeded by SQL; torn down with `down -v`, the node_modules volume removed):
- Create project, Full workflow, 1440 dark: nine columns in the template colors (Plans purple, Todo slate, On Hold orange, In Progress blue, In Review yellow, Waiting on You pink, Blocked red, ...). Same dialog at 390 dark and light: no overflow (390/390), legend wraps 3+3+3.
- Create list, copy from a project (statuses and null roles copied, verified by SQL): 1440 dark; first render showed the overflow bug, fixed with `min-w-0`, re-rendered. 390 dark and light from the empty-project page (the `EmptySpace` caller with loaded sources: five options listed).
- Status settings: help text, role labels on rows (1440 dark and light, 390 dark and light). Role options per type verified for Closed (None, Done, Cancelled) and Active (None, In progress, In review, Waiting on owner, Blocked). Role set to Cancelled and saved. New status "Stuck" added with role Blocked.
- Type change that clears a role: In Progress (Active, role In progress) changed to Closed. The select showed None and the hint, Save showed the toast "Role cleared: it didn't fit the new type.", the row came back without a role. Same flow at 390 dark and light (hint, no overflow).
- Drag reorder in the Closed group: moved a row, reloaded, the order persisted.
- Keyboard focus: Tab onto the Statuses trigger and the Role trigger gives a border change plus a 2px ring (`:focus-visible` true); clicking with the mouse shows no ring. The list color dots show a 2px solid `base-content` outline on Tab.
- An inline error state (the status edit form) rendered once when the session was lost mid-check ("Unauthorized" in red, form kept).

Not rendered: 1024 and 768 widths; Create project and Create list at 1440 light; the Manage Statuses dialog (task detail and create-task modal callers); the Create project dialog from Quick Actions; a closed or disabled server state (none applies to these screens).

## Concerns

1. **Acceptance check "a quick-created task lands in Todo on a Full-workflow list" fails on this base.** The toolbar Create Task dialog defaults to Plans (the first OPEN status); creating a task there stored it in Plans (role `backlog`, checked by SQL). Per-group "Add Task" lands in that group's status by design. The default comes from `components/task/create-task-modal.tsx` and the list/board views, which Task 7 owns (F2, `pickLandingStatus`). I did not touch them. Re-run this one check after Task 7 merges.
2. `AddRow` in the status settings starts with Dashboard category "Todo" (OPEN) whatever the group's type (existing behavior; an Active status added there is created as an OPEN category unless changed). Not changed here.
3. The shared `Select` primitive opens the listbox but did not move keyboard focus into the options in this session (focus stayed on the trigger, so ArrowDown and Enter did nothing). Existing primitive behavior, not touched; mouse selection works.
4. The "Copy from" list includes the project the new list is created in when it already has a list (copies its first list's statuses). I kept it: it is a legitimate source and `statusSeedsFromProject` allows it.

## Exact interfaces for later tasks

```ts
// @/components/common/status-choice-field
export interface CopyStatusSource { id: string; name: string; logoEmoji: string | null; firstListName: string }
export function StatusChoiceField(props: { copySources: CopyStatusSource[]; id: string; value: string; onValueChange: (v: string) => void }): JSX.Element

// @/lib/status-choice
export const STATUS_CHOICE_DEFAULT = "template:default";
export type StatusChoiceInput = { statusTemplate: StatusTemplateId } | { copyStatusesFrom: string };
export function templateChoiceValue(id: StatusTemplateId): string;
export function normalizeStatusChoice(value: string, sourceIds: readonly string[]): string;
export function statusChoiceInput(value: string, sourceIds: readonly string[]): StatusChoiceInput;

// @/lib/status-role-options
export const NO_ROLE_VALUE = "none";
export function roleOptionsForType(type: StatusType): StatusRole[];
export function shownRole(picked: StatusRole | null | undefined, saved: StatusRole | null, type: StatusType): StatusRole | null;
export function roleToSend(picked: StatusRole | null | undefined, type: StatusType): { role?: StatusRole | null };

// @/lib/status-copy-sources (server)
export function loadStatusCopySources(userId: string, workspaceId: string): Promise<{ id; name; logoEmoji; firstListName }[]>;

// CreateListModal gains: copySources?: CopyStatusSource[]
// EmptySpace gains: copySources: CopyStatusSource[]
// ManageStatusesDialog / ListStatusesSettings: Status gains role: StatusRole | null
```

## Fix round 1

Review minors, all fixed on top of e09df7b.

1. **Stale role pick after a type round trip.** `shownRole` now keeps an explicit None, shows a pick that fits the type, and otherwise falls back to the saved role when it fits (None only when nothing fits). New pure helper `roleClearsOnSave(picked, saved, type)` (true only when the save leaves the role out and the saved role does not fit); `EditRow` uses it for the hint instead of its own expression. Tests added, including the exact sequence (saved `done` on CLOSED, type to OPEN, pick Backlog, type back to CLOSED: shows Done, no hint, the save carries no role, so the server keeps `done`). RED first: the fallback test and four `roleClearsOnSave` tests failed against the old file.
2. **List dialog color dots.** The palette is now `{ hex, name }` (Gray, Red, Orange, Yellow, Green, Teal, Blue, Violet, Pink, Rose); `aria-label` reads "Color: Blue". The selected state is classes (`scale-110 border-base-content`, as in the project dialog) instead of inline `boxShadow`; the focus style is `focus-visible:ring-2 focus-visible:ring-base-content focus-visible:ring-offset-1 focus-visible:ring-offset-base-100`. Rendered at 1440 dark: Tab onto a dot gives a 1px offset plus a 2px `base-content` ring (`:focus-visible` true), the selected dot shows the border and `aria-pressed` true on exactly one dot, a mouse click shows no ring.
3. **First list per project.** New `lib/list-order.ts` (`firstListOrder()`: order index, creation time, id) used by `statusSeedsFromProject`, `loadStatusCopySources` and `app/actions/workspace-overview.ts`, so the three readers cannot drift. `lib/list-order.test.ts` renders the order with the Postgres dialect; `lib/status-copy-sources.test.ts` pins that the loader passes exactly that order to its list query, takes the first list per project, keeps project order, drops projects with no list, and runs no query when the user can open no project. The sidebar `spaceListMap` in the layout orders by order index and creation time only (no id tie-break) and is left alone. RED first: both new files failed to load without the helper.
4. **`create-space-modal.tsx`:** removed the unused `export type { CopyStatusSource }` (nothing imports it from the modal).

Verification (Docker `node:26-bookworm-slim`, own `node_modules` volume, removed afterwards; the remote host was not used): `pnpm typecheck` no errors; `pnpm lint:tokens` clean; `pnpm test` `Test Files 193 passed (193)`, `Tests 3217 passed (3217)`. Biome on the new files shows only `useImportsFirst` in the two tests that put `vi.mock` before imports (the repo's pattern). The throwaway stack (`kanbanica-pm9`, port 3962) was rebuilt for the dot check and torn down with `down -v`.

Not re-rendered: the Edit-row round-trip sequence in the browser (covered by the unit test of the three helpers the row calls).

## Worth remembering (project map)

Suggested line: "The Statuses field of the create project and create list dialogs is `components/common/status-choice-field.tsx` (values and the action input in `lib/status-choice.ts`); copy sources come from the sidebar's `spaces` (`workspace-shell.tsx`) or, on the empty-project page, from `lib/status-copy-sources.ts`. Role rules for the status settings form are in `lib/status-role-options.ts`."
