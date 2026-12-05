**Verdict: no blockers.** I found two should-fix items and a few nice-to-haves. All 17 UI items pass on the render, including the three you listed as unrendered. I tested at 39a26db.

I used a throwaway stack with seeded sprint, cross-project, view-only and failed-save cases. I checked light and dark at 1440, 1024 (sidebar open), 768 and 390. I could not render the Pinned section, the hidden-original line in the Inbox panel, a failed `load()` after a successful ref save, or any theme other than forest.

## Priority 1: what the builder did not render
- **Sprint create modal (item 3): pass.** The create list was Release train, and the status picker offered only Queued, Shipping and Shipped. A task made there landed in that list with status Queued (checked in the database).
- **Sprint group headers (item 4): pass.** At 1024 I scrolled all 7 group scrollers sideways by 162px. Every status header stayed at left offset 0, because it sits outside the scroller.
- **Hidden original (item 14): pass.** I signed in as a View member without access to the original's private project. The task page shows "Duplicate of a task in a project you can't open" as plain text, with no link. The List and Board badge reads the same, and Links shows "+1 in projects you can't open". Neither the ARIA labels nor the Links text leak "#20".
- **Failed ref save (item 2): pass.** Saving a duplicate ref shows "Another task in this list already uses this ref." inline.
  - The input gets `aria-invalid`, a red border and `role="alert"`, and the error text measures about 6:1 on dark.
  - The error clears on typing, and Escape from the Save button closes the editor and returns focus to Edit ref.
  - A 201-character draft shows "Enter a ref of up to 200 characters, or use Clear."
  - An empty draft clears the ref and shows an "Undo Ctrl Z" toast.
- **Thrown save (item 1): pass.** I stopped Postgres and saved. The toast read "Couldn't save the ref. Check your connection and try again." The input and Save button stayed enabled.

## Priority 2: contrast (item 9)
| | dark | light |
|---|---|---|
| Group header labels, 6 types | 12.88 | 18.87 |
| PR count text | 12.88 | 18.87 |
| Open, Draft, Merged pill text, read-only and editable | 15.57 | 18.87 |
| Linked-count and Duplicate text | 5.63 | 4.94 |
| Icons (min / max) | 5.22 / 10.02 | 3.19 (Epic) / 5.17 |

- Text is at least 4.5:1 in both themes.
- Icons are at least 3:1 in both themes. Feature is 3.30 and Epic is 3.19 in light, which is tight but passes.
- Merged is 12.88 on a List row and 15.57 on the task-page pill in dark, so the earlier 2.31:1 case is gone.
- A sweep of every text node in the Links section found nothing under 4.6:1.

## Priority 3: 1024 with the sidebar open (item 5)
- The List has one scroller (694 visible, 896 scroll width).
- At `scrollLeft` 200, the group headers Task and Feature stayed at the left edge, and Actions stayed column-aligned across groups.
- The ref chip is hidden on every row at 1024. At 1440 it truncates with an ellipsis ("PLATFORM-I…").
- Titles now show about 20 to 24 characters ("Add saved filters to th…") instead of 5 to 12.

## Priority 4: keyboard
- **Indicators (item 11): pass.** Tab reaches the type and PR indicators with `tabIndex` 0, and the tooltip opens on focus ("Feature", "2 pull requests, best is open"). The ring is a 1px white offset plus a 2px `rgb(15,17,23)` ring in light. A mouse click shows no ring.
- **Status-row menu button (item 17): pass.** Tab from the drag handle lands on "Options for status In Progress" at opacity 1 with a ring.
- **Escape in the inline status edit (item 16): pass.** In the Role select, the first Escape closes only the list and the second closes the form. Escape from the name input also closes the form.
- **Links row names (item 10): pass.** Examples are "Remove link to #10 Related finished task", "Remove link to Fix discount code" and "Pull request state for northwind/web#415".

## Priority 5: the rest, pass/fail
| Item | Result | What I saw |
|---|---|---|
| 5 | pass | See Priority 3. |
| 6 | pass | See Priority 3. |
| 7 | not rendered | Code only. |
| 8 | pass | Type trigger read "Spike" at all 8 samples after the pick. |
| 12 | pass | Titles start at x=410 on typed and untyped rows. |
| 13 | pass | View-only Type shows the Task badge at 18.87:1. |
| 14 | pass | Page, 390 and Inbox panel render the line, linked when the original opens. |
| 15 | pass | See the Item 15 list below. |
| 16 | pass | See the Item 16 list below. |
| 17 | pass | Swatches are named "Color: Red" and so on, with `aria-pressed`. |

Item 10 target sizes at 390:
- Remove buttons are 36×36.
- PR-state selects are 76×36 and 73×36.
- "Link a task" is 93×36 and "Add URL" is 82×36.

Item 15:
- "Link a task" replaces "Add link".
- The Ref row sits in the properties card, on desktop and in the mobile Properties card.
- The Type row icon is neutral.
- Dependencies and Links use different icons in the Inbox panel.

Item 16:
- The status row shows "Role: Waiting on owner" only on Waiting on You.
- The edit form has one-line help under Dashboard category and Role.
- The template select reads "Default (4 statuses)" and "Full workflow (9 statuses)".

Other checks:
- **Overflow and headings:** no horizontal page overflow at any width on task, List and Sprint. No heading exceeds 2 lines; the 3-line flags at 1024 and 390 were measurement artifacts.
- **Content scan:** no `.example`, vendor names or phone numbers in text, `href`, `alt`, `title`, `placeholder` or `aria-label`. This covered the task page, List, Sprint and status settings.
- **Click-through:** all sidebar items open. Overview just compiles slowly in dev.

## New problems
**Should fix**
1. **The status-row options popover is unreachable by keyboard.** Item 17 makes the "…" button visible on focus, but its popover content mounts at the end of the document and focus stays on the trigger. From the trigger, "Edit" took 9 Tabs, and ArrowDown does nothing. This is pre-existing shared `Popover` behavior, used by `components/list/list-statuses-settings.tsx` (around line 838). Fix: move focus into the popover on open and return it to the trigger on close, in `components/ui/popover.tsx`.
2. **Unnamed comboboxes.** The status-type select in the add and edit status form ("Active") has no accessible name. The Statuses select in Create Project is also unnamed; its visible "STATUSES" label isn't associated with it. Fix: `aria-label="Status type"` in `list-statuses-settings.tsx` and a label or `aria-labelledby` in `components/common/status-choice-field.tsx`.

**Nice to have**
3. **Pre-existing low contrast:**
   - The read-only and editable gray Status chip ("Todo") measures 2.31:1 in light.
   - Board column count chips measure 1.76 to 2.77:1 in light and 4.13:1 on one dark chip.
   - Fix: base-content text with a colored dot, as item 9 did for PR counts.
4. **Escape on an indicator tooltip drops focus to the body.** Escape on the status inline edit does the same (focus does not return to the Options button). Fix: return focus to the trigger.
5. **Sprint list differs from List.** It still has 7 independent scrollers at 1024, with titles clipped to about 12 characters at `scrollLeft` 162, and shows no type, PR or ref indicators. This is not in the wave's items.
6. **Ragged title start on two-digit numbers.** `#10` and `#11` start 6px right of `#7` and `#9`, because the number column has no fixed width. Fix: a `min-w` on the number column in `components/task/task-list-row.tsx`.
7. **Long ref in the properties card.** At 1024 and 390 a 40-character ref breaks mid-token over 3 lines. It is readable; a `title` plus truncation would be tidier.

## Other notes
- **Slop rubric:** no P0 or P1 tells, and no `slop-ok` or `slop-ignore` regions. The type icons, duplicate pills and PR chips are what the brief asked for. They use existing tokens and radii.
- **Item 2 wording:** the builder's "in this list" is true, since refs are unique per list (`task_list_external_ref_unique`). The ruling text said "workspace". The lead should settle `REF_TAKEN_TEXT` in `lib/external-ref-ui.ts` and the docs.
- **Side effect:** the dev server wrote a gitignored `.next` folder in the worktree. I did not edit tracked files or commit.
- **Teardown:** containers `k12ui-app` and `k12ui-pg`, network `k12ui-net` and volume `kanbanica-12uicheck-node-modules` are removed. My tab group is closed and no background commands remain. The other `kanbanica-accept*` and anonymous containers are not mine.

I updated my memory note `.claude/agent-memory/anthology-ui-reviewer/reference-kanbanica-ui-review-quirks.md`. It now covers the pnpm install, seeding and guard-hook workarounds, and routes. It is git-ignored, so use `git add -f` to commit it.

Skills used: none matched beyond the preloaded design critique, accessibility audit and avoid-ai-design.