**Task 10 (epics and card key chip): no blockers; five should-fix items, five nice-to-haves.**

I rendered the change in BrowserOS Neo on a local test build at 1440, 1024, 768 and 390, in both themes, as owner and as a restricted member. No epic title or link leaked to a viewer who can't open its project.

## Should fix

1. **The epic chip collapses to a bare icon on long titles in List rows.**
   - Measured at 1440 with the sidebar on row #4 "Cart summary layout rework…": chip 12px wide, text width 0. A bare yellow lightning icon looks like the epic type icon, so the row shows no epic number.
   - The chip uses `shrink` with `shrink-[5]` on List rows (`components/task/epic-chip.tsx`, `components/task/task-list-row.tsx`).
   - Fix: give the chip a minimum width that keeps `#N` (about 3.5rem), or truncate the title text only.

2. **The List view shows no epic cue at 1024 with the sidebar.**
   - All 8 epic chips measure 0px wide and the name cell is 261px. The link indicator (🔗 1) still shows at that width, but the epic chip doesn't.
   - The Epic filter exists there (inside Filters), so filtered results are unreadable. Board cards at 1024 do show the chip.
   - This follows from the builder's `@md` rule, which mirrors the ref chip. Fix: show an epic indicator (number only) below `@md`, or move the chip into the meta row.

3. **Board cards with a ref plus a link plus an epic wrap with one item on the last line.**
   - Card #3 (`.flex.flex-wrap.gap-1.5`, row width 206px): `#3`, 🔗1 and the epic chip (130px) sit on line 1, and `PAY-123` sits alone on line 2. The same happens at 1024 and in light theme.
   - The epic chip is what pushes the ref over. Fix: put the epic chip on its own row, or let it shrink to a minimum before the ref wraps.

4. **The epic icon is below 3:1 in light theme on the chip.**
   - Amber `rgb(217,119,6)` on the chip background `rgb(244,245,247)` measures 2.92:1. The code comment claims 3:1 on both themes.
   - It reaches 3.19:1 on white, in the picker trigger. In dark theme it is about 10:1.
   - Fix: use a darker amber for the icon inside the chip (for example `text-warning` at 700), or drop the chip fill in light theme.

5. **The key chip is 28px high on mobile.**
   - The chip is `min-h-7` in `components/task/card-key-chip.tsx`: 64×28 at 390. The status, priority and type chips next to it are 36px, and the Epic picker is 44px.
   - Fix: use `min-h-9` below `sm`.

## Nice to have

- **Mismatched accessible name on the empty picker.** With no epic, the trigger shows "No epic" but its `aria-label` is "Epic". Voice control saying "click No epic" fails (label in name). Set the label to "Epic: No epic" (`components/task/epic-picker.tsx`).
- **Epic tasks rows have no project name.**
  - The 0.12 Links rows show the project ("Alpha"). Epic tasks rows show only the status pill, so cross-project members can't be told apart (owner sees #10 from project Secret with no marker).
  - Row links are also 20px high at 390, the same as the Links rows, so this is consistent with 0.12 but under 36px.
- **The viewer's progress text omits hidden members.** A viewer sees "1 of 2 closed" together with "+1 in projects you can't open", while the owner sees "1 of 3 closed". Deliberate, but it reads as a mismatch.
- **Progress fill is 2.79:1 against the page in dark theme** (2.07:1 against the track). The "N of M closed" text carries the same information, so this is minor. It is the shared Progress primitive.
- **Targets under the threshold, shared with existing controls.**
  - The epic chip is 17px high, like the 0.12 type and link indicators.
  - The active filter chip's remove button is 12×12 at 390 (shared `FilterChip`).
  - Epic facet rows in the 390 sheet are 28px high.
  - On the mobile List, the Create Task floating button overlaps the right end of the Filters sheet's Apply button.

## What passed

**Leaks and permissions**
- **Hidden epics:** Viewer on a private-project epic: List and Board payload `epicId` values were `t1`, `t1`, `t2` only (the hidden epic's id is absent from the HTML). No "SECRET" string anywhere in the DOM or fetched HTML on any route tested.
- **Hidden-epic cards:** The card whose epic is hidden shows no chip and no Epic row on its detail page. Epic detail for the hidden epic returns "Page not found". The facet lists only #1 and #2.
- **Picker search:** Searching "SECRET" or "Zzz" returns "No epics match…".
- **Epic with hidden members:** The epic page shows the "+1 in projects you can't open" line without the hidden member's title.
- **View-only:** The picker is absent and the epic shows as a link chip, with Type read-only too. After I raised the member to Edit, the picker appeared.

**Other views and layout**
- **Calendar, Sprint, My Tasks:** None render epic data. There was nothing to leak and no errors. Calendar ignores a saved epic filter, so no hidden filter is active there.
- **Layout:** No horizontal overflow, clipped text, broken images or heading wraps on the task page, epic page, Sprint, My Tasks or Board at 1440, 1024, 768 and 390.
- **Board at 390:** Columns scroll sideways inside their container, as designed, with the chip inside the card (130–177px in 232px cards).
- **Epic facet at 390:** It works in the filter sheet.
- **Panel:** The Inbox side panel shows the key chip in its header and the picker row.
- **Large epic:** An epic with 207 members shows 200 rows plus "Showing 200 of 207".

**Keyboard and screen readers**
- **Picker:** The picker opens with Enter, focus goes to the search field, arrows move through options, Enter selects, Escape closes, and focus returns to the trigger. Selecting writes "Viewer added this to epic #2 …" to the activity feed.
- **Chips:** Epic chips take a focus ring (2px) and open their tooltip from the keyboard.
- **Key chip:** Enter copies and the polite live region announces "Copied". There is no ring on a mouse click.
- **Names:** Accessible names are `Epic #1 Checkout redesign`, `Copy key KAN-3`, and a progressbar with `aria-valuetext` "1 of 3 closed".
- **Chip text and icon contrast:** Chip text is 11.5:1 in dark and 17:1 in light.

**Consistency and rubric**
- **Visual consistency:** Chip style, 10px text and mono key text match the 0.12 ref, link and type indicators.
- **Banned strings:** A search for `.example`, vendor names and dummy phone numbers across text, href, alt, title, placeholder and aria-label on the Board, task page and epic page found no hits.
- **avoid-ai-design:** No P0 or P1 tells in the change. There are no waivers or `slop-ignore` regions in the change.

## Could not render

- Archived epics, an epic that is hidden by a viewer-side restriction other than a private project, and a failed search or save error.
- A screen reader run (VoiceOver). Names were read from the DOM.
- Trash and restore of an epic, which the builder had already rendered.

The stack, Docker network, volume and my tab group are removed and nothing is left running. I updated my memory note (not committed; the folder is git-ignored, so committing it needs `git add -f`). The repo is untouched.

Skills used: none matched.

Files are in `~/Desktop/Projects/kanbanica/.claude/worktrees/agent-a7de15c58c74386ee`:
- `components/task/epic-chip.tsx`
- `components/task/epic-picker.tsx`
- `components/task/card-key-chip.tsx`
- `components/task/epic-tasks.tsx`
- `components/task/task-list-row.tsx`
- The list and board views under `app/(app)/[workspaceId]/[spaceId]/list/[listId]/_components/`