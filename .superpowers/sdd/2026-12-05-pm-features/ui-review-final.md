**Verdict: no blockers. Three should-fix items: a light-theme contrast fail, the 1024 List truncation, and a developer-voice ref error.** I rendered everything at a6b7328 on a throwaway stack. I covered dark and light at 1440 and 390, plus 1024 (sidebar open) in dark only. I also did keyboard, focus-ring and target-size checks and a View-only pass. The stack is torn down and my tab group is closed. No containers remain, and no background commands are running.

## Findings, by severity

**Should fix**

1. **Open-PR and Feature/Epic text fails contrast in light theme.** List and Board, 1440 light, group-by Type.
   - Seen: `text-success` and `text-warning` give 3.3:1 and 3.19:1 on white. That is below AA for the 10px PR counts and the Open pill (3.3), and for the 14px "Feature" and "Epic" group-header labels.
   - Icons pass at 3:1. Dark theme is fine apart from Merged.
   - Fix: use a darker light-mode variant for text uses. For example `text-success`/`text-warning` darkened in light, or keep the color on the icon only and render labels and counts in base-content.
   - Files: `components/task/task-type-badge.tsx` (`TASK_TYPE_COLOR`), `components/task/task-link-indicators.tsx` (`PR_STATE_TEXT`), `components/task/task-links.tsx` (`PR_STATE_PILL`).

2. **List at 1024 with the sidebar open: titles shrink to 5–12 characters.** The 896px floor holds, but the Name cell is about 200px.
   - Seen: "Set up the CI pi…", "Checkout fail…", "Update the do…".
   - The ref chip stays on rows without link indicators and takes about 70px. "PLATFORM-INFRA…" is hard-clipped to "PLATFORM" with no ellipsis.
   - Each group is its own sideways scroller, so the ACTIONS column is off-screen and scroll positions don't stay in sync.
   - Fix: hide the ref chip below 28rem for every row, not only rows with indicators, since the detail view shows it. Give the clipped chip a `truncate`/`min-w-0`.
   - Files: `components/task/task-list-row.tsx`, `app/(app)/[workspaceId]/[spaceId]/list/[listId]/_components/list-view.tsx`.

3. **Ref editor shows API wording.** Task page and panel, 1440 dark.
   - Saving an empty ref shows "externalRef must be 1 to 200 characters, with no line breaks or control characters." Developer voice, and a camelCase key.
   - A duplicate ref gives a toast far from the field, saying "external ref" while the label says "Ref". The field stays red-less.
   - Fix: "Enter a ref of up to 200 characters, or use Clear." Show the duplicate error inline and say "ref".
   - Files: `lib/external-ref.ts` (`EXTERNAL_REF_INVALID_ERROR`, `EXTERNAL_REF_TAKEN_ERROR`), `components/task/task-external-ref.tsx`.

4. **Links row controls have ambiguous names and small mobile targets.** Task page, 390 and 1440.
   - Nine "Remove link" buttons share one name, and two "Pull request state" comboboxes do too. A screen-reader user can't tell which row each acts on.
   - At 390, Remove is 36px, the PR-state select is 64×24, and Add link/Add URL are 78×28. Every sibling control on the page is 36px or more.
   - Fix: `aria-label="Remove link to #4 Bulk edit…"` and "Pull request state for northwind/web#415". Use `size-9` and `min-h-9` on mobile.
   - File: `components/task/task-links.tsx`.

5. **PR Merged is dim in dark.** Measured 2.31:1 on a List row and 2.79:1 on the task-page pill, at 10px. It reads as disabled next to the bright Open. This is the known decision; Open and Merged are visibly different in practice. Moving to `text-info` fixes it: Spike's info blue measured 5.68 dark and 5.17 light.

**Nice to have**

6. **Type, PR and link indicators are mouse-only.** The `role="img"` spans have no tabindex (0 of 22 focusable), so keyboard and touch users never see the tooltip. At 390 the type is an icon with no label. The card's accessible name does carry it. Consider showing the type label at wide row widths or putting `title` on the icon.
   - Files: `components/task/task-type-badge.tsx` (`TaskTypeBadge`), `components/task/task-link-indicators.tsx`.

7. **Ragged title start in List.** Typed rows put the title at about x=410–416, and untyped Task rows at 386–392. The icon column isn't reserved, so mixed lists wobble. This is worst inside a group that is all Task, directly above one with icons. Reserve a 14px slot or accept it.

8. **View-only Type select is dimmed to opacity 0.5.** Status is disabled at full opacity beside it. A read-only fact now sits at roughly half contrast. Render `TaskTypeBadge withLabel` for viewers. File: `components/task/task-type-select.tsx`.

9. **A duplicate task isn't flagged near its title or status on the task page.** The only cue is the "Duplicate of #3" group inside Links. List and Board have the badge. Consider a small "Duplicate of #N" line under the title.

10. **Naming and layout nits.**
    - The "Add link" / "Add URL" pair is ambiguous. "Link a task" / "Add URL" is clearer.
    - The Ref row floats above the properties card with its icons about 600px from the value.
    - The Type row label icon is colored while the others are neutral.
    - In the Inbox panel, Dependencies and Links use the same chain icon. On the task page they differ.

11. **Status settings and status picker.**
    - Role is shown as bare muted text with no column label, so it duplicates the name ("Todo / Todo", "Done / Done"). The template status "Waiting on You" has role label "Waiting on owner".
    - The edit form shows "Dashboard category: Todo" and "Role: Todo" together, which is a confusing overlap.
    - The Statuses select labels truncate mid-list ("Full workflow (Plans, Todo, On Hold, In Progress, I…"). The preview chips below already show the list, so a short label would do.
    - Escape doesn't close the inline status edit, and doesn't cancel the ref edit when focus is on Save.
    - Code: `components/list/list-statuses-settings.tsx`, `components/common/status-choice-field.tsx`.

12. **Pre-existing, not in this diff.** The status-row "…" menu button has no label and sits at opacity 0 until hover, but it takes keyboard focus. The Starter and Create-project color swatches are unnamed buttons.

## What passed
- **Focus rings:** the new controls use `ring-base-content` with the offset. I read the computed box-shadow on Copy/Edit/Clear ref, Remove link, Add link and Add URL. A mouse click on Copy ref shows no ring; Escape-after-open shows one, as expected.
- **Contrast:** the ref chip measures 5.23 dark and 4.8 light; muted labels are 4.94 or better.
- **Headings:** no heading goes over 2 lines at any width. The 390 task title is 3 lines, which is allowed.
- **Overflow:** no horizontal page overflow at 1440 or 390.
- **Content checks:** the rendered-text and attribute scan found no `.example`, vendor names or old brand.
- **Shared system:** components, tokens and radii fit the existing system.
- **Merged placement:** Merged is dim in dark and fine in light (9.65).
- **Behaviors:** Type, Links and Group by Type all filter and group correctly. The Role options are limited to those that fit the status type. The mobile List shows per-type accent bars, which the brief asked for. The View-only user gets read-only Links with no Add or Remove.

## Avoid-AI-design rubric
No P0 or P1 tells. The type accent bar on mobile rows (K4-adjacent) was requested by the brief and the rows aren't rounded cards, so it passes. There are no `slop-ok` or `slop-ignore` regions in the diff.

## Could not render
- Sprint list (no sprint seeded; I left it to the known 896px decision).
- "Hidden link count" and "Duplicate of a task in a project you can't open" (needs a cross-project link).
- Tooltip hover content.
- Light-mode Board cards and the light-mode Create dialogs, 1024 Board and task page, and 768. At 768 I only measured overflow: the List scrolls sideways inside its container, the same 896px floor as at 1024.
- Drag-and-drop with the new fields.

## Side effect
A coordinate click on a Board card hit the hover Complete button and moved #3 to Done. I restored it in the throwaway DB, which is now deleted. Nothing in the repo changed.

## Skills used
None matched beyond the preloaded design critique, accessibility audit and avoid-ai-design.

I updated the existing note `.claude/agent-memory/anthology-ui-reviewer/reference-kanbanica-ui-review-quirks.md`. It now covers the theme flip, the `pmreview.localhost` cookie isolation, the 127.0.0.1 dev-origin block, and the board-card click trap. It's git-ignored, so use `git add -f` if you want to commit it. No project files were edited, and there are no commits.