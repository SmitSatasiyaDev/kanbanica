# 0.12.0 final fix wave, round 2

Base: `feat/pm-card-model` at 39a26db. Sources: `final-rereview-1.md` (code check) and `ui-check-2.md` (render check), same folder. Three parts on disjoint files. Fix only your part; if you need another part's file, say so in the report.

## BE2 — anthology:implementer

Files: `lib/trash.ts`, `lib/activity-redaction.ts`, their tests.

1. `restoreOnce` (`lib/trash.ts`): the Drizzle updates after the raw clash statement use `inArray` (one bind parameter per task). Run them in batches of 5000 ids inside the same transaction, so a restore of any size stays under the 65,535-parameter limit. Test the batching.
2. `redactHiddenActivityTargets` (`lib/activity-redaction.ts`): `getAccessibleSpaceIds` leaves out archived projects, so a same-project target in an archived project loses its title. Add the reader's own project to the open set where the caller has one (task feed and project activity pass it), the way `loadTaskLinks` adds `ctx.spaceId`. Test.

## UI2 — anthology:ui-designer

Files: `components/**` (including `components/ui/` only where an item says), `lib/task-duplicate-cue.ts` and its test, `app/actions/task-dependency.ts` (`searchTasksForDependency` only).

1. **Typecheck break:** `lib/task-duplicate-cue.test.ts` `links()` lacks `hiddenDuplicateOf`. Remove the dead `TaskLinksWithHiddenOriginal` shim in `lib/task-duplicate-cue.ts`, use `TaskLinksView` directly, add `hiddenDuplicateOf: false` to the fixture, and drop the "payload without the flag" test.
2. **Ref editor focus:** after an inline error, focus returns to the input.
3. **Link picker:** `AddTaskLinkForm` passes the ids it already shows as linked to `searchTasksForDependency`, which excludes them in SQL before `limit 10`. Test the action.
4. **Status-row options menu** (`components/list/list-statuses-settings.tsx` ~838): keyboard users can't reach its items. Use the `DropdownMenu` primitive (keyboard navigation, focus moves in on open and back to the trigger on close) instead of changing the shared `Popover`. Escape from the inline status edit returns focus to the Options button.
5. **Unnamed comboboxes:** the status-type select in the add/edit status form gets `aria-label="Status type"`; the Statuses select in Create Project is associated with its visible label (`components/common/status-choice-field.tsx`).
6. **Tooltip Escape:** Escape on an indicator tooltip keeps focus on the indicator.
7. **Pre-existing contrast:** the gray Status chip (2.31:1 light) and the Board column count chips (1.76–2.77:1 light, 4.13:1 on one dark chip) reach 4.5:1 for text in both themes, as item 9 did (base-content text, color on a dot or the background).
8. **Sprint list scroller:** the Sprint list uses one shared horizontal scroller for all its groups, like the List (keep its floor). Type, ref and link indicators stay out of Sprint rows (plan scope).
9. **Number column:** a fixed `min-w` on the task number in `components/task/task-list-row.tsx` so two-digit numbers don't shift titles.
10. **Long ref in the properties card:** truncate with an ellipsis and show the full value in a `title` (Copy ref still copies all of it).

Render-check each item in BrowserOS Neo (dark and light; 1440, 1024 with sidebar, 390).

## DOCS2 — anthology:docs-writer

Files: `docs/**`.

1. Dependency activity rows carry `depends_on_task_title` (not `target_title`/`target_number`); link rows carry `target_title` and `target_number`. Fix `docs/task-model.md:235`, `docs/permission-model.md:101`, and both `docs/bugs/2026-12-05-*-activity-shows-hidden-task-titles.md` files. The search exclusion strips all three keys.
2. `docs/task-model.md:206`: the ref-taken text is "Another task in this list already uses this ref." The Ref row is in the properties card on the full task page only; in the task panel it stays under the title.
3. `docs/trash.md:75-76`: the conflict check binds the selected ids once and the updates run in batches of 5000, so a restore of any size stays under Postgres's parameter limit.
4. Pre-existing a11y and layout notes, only if the docs already describe these surfaces: the Sprint list scrolls as one block like the List.
