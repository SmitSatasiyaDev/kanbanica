## Summary

Card templates (Task 11) works end to end on the rendered build, with no blockers. I found two should-fix issues in the create modal, two in the editor and tab strip, and a handful of nice-to-haves.

I rendered everything on a throwaway postgres:16 + `next dev` stack from `a5a103c`, in dark and light (emulated `prefers-color-scheme`) at 1440, 1024 with sidebar, 768 and 390. Roles covered: Owner, Edit, View, and a space Full-access member.

## Findings

### Blocker
None.

### Should fix

1. **The create modal hides the "Required: …" line below the fold.**
   - Where: `components/task/create-task-modal.tsx` ~L902-908 (Required line), L944-954 (Epic row).
   - What I measured: with the three-section Bug template, the dialog body is 661px visible against 753px of content at 1440x900. The Required line sits at y=795, below the body bottom at 775, and the Priority chip is half clipped.
   - At 390 the body is 613px visible against 917px of content. The template fills the whole screen, and the quick-field chips, Required line, custom-field row and Epic row are all off-screen.
   - Fix: put the Required line and the required custom-field rows above the description (under the title), or in a sticky strip. They are what the person has to satisfy, and they scroll away after a prefill.

2. **A network failure on Create leaves the modal stuck on "Creating…".**
   - Where: `handleSubmit` in `create-task-modal.tsx` ~L351-434.
   - I made `window.fetch` reject, then clicked Create. The button stayed disabled on "Creating…" forever, and Esc, outside click and the X are all blocked while `loading` is true.
   - Cause: `await createTask(...)` has no try/catch, so `setLoading(false)` never runs.
   - This is pre-existing code, but this change touched `handleSubmit`. The editor's own failed save is fine: it shows "Couldn't reach the server. Check your connection and try again.", re-enables Save and keeps your edits.
   - Fix: try/catch/finally around the create, with a toast on failure.

3. **Focus is lost after "Create project template".**
   - Where: `components/task/card-templates-manager.tsx` ~L156-165 (`InheritedTemplate` is replaced by the editor).
   - The pressed button is unmounted and `document.activeElement` becomes `BODY`.
   - Fix: after `bump(type)`, focus the editor's Name input (the delete path already refocuses the tab).

4. **Required custom-field rows in the modal have no accessible name.**
   - Where: `create-task-modal.tsx` ~L909-941.
   - The label is a bare `<span>`. The control is an unnamed textbox, or a button named "Set value" (and "2.4.1" once filled). The "Epic" label is likewise a bare span, though its button is named "Epic: No epic".
   - Fix: wrap the row in `role="group"` with `aria-labelledby` pointing at the label span, or pass the field name down as the control's name. `CustomFieldEditor` has no `aria-label` anywhere, so the task page has the same gap.

### Nice to have

- **Wording of the template refusal.** "template needs: Steps to reproduce, Priority." is shown while the prefilled text under "Steps to reproduce" is plainly on screen. The rule is that the section needs your own text, not the template's. Something like "add your own text under Steps to reproduce" would match what happens. The message comes from `lib/card-templates.ts` L212-219.
- **The refusal toast covers Create at 390.** It sits at y=755 over the footer for a few seconds, and the same text already shows inline. The inline line has no `role="alert"`, and the "Required:" line is not in a live region.
- **Required fields are not marked on the controls.** Priority and Due date look identical whether or not they are required. A small marker or a ring on missing ones after a refusal would help.
- **No limit hint at 20 sections.** I ticked 22 sections and Save returned the toast "Required sections are 1 to 200 characters each, at most 20." It is readable, but it only appears after the save. Disable the 21st checkbox or show a counter.
- **The tab-strip dot has no visible legend.** A filled dot means own template, a ring means inherited, and only screen-reader text explains it. At 390 Spike and Epic sit off-screen in the scroll strip with no fade or arrow cue.
- **Inherited view shows only the required names, not the template text.** On a project page the workspace template's body isn't previewed.
- **Tab order is reversed from the visual order below `sm`.** `flex-col-reverse` puts Save above Delete visually, but Delete comes first in the DOM.
- **The tab panel is a focus stop with `outline-none`.** The Headless UI panel takes Tab and shows nothing.
- **Modal controls are inconsistent below `sm`.** The Epic picker is 44px tall at 390 but 28px at 1440, while the chips are 26px and Create is 32px.
- **Focus drops to `BODY` after Enter** on a required custom-field text value (the editor unmounts).

### Pre-existing, not from this change
- The editor toolbar's active H2 button is 2.15:1 in dark.
- The status chip "Todo" is 2.99:1 in dark (seed color #6b7280).
- Checkbox, input and group borders (`border-base-300`) measure 1.17:1 in light. That is the primitive's token and used app-wide.
- The editor textbox has no accessible name. The `<fieldset>` legend "Template" names the group only.
- Template headings are real `h2`s in the page outline.

## What passed

**Creating from a template.**
- Creating a Bug from the modal on the Mobile app (workspace template) prefills the body and shows the Required line.
- Untouched Create is refused with a toast and an inline line. Filling the body text and setting Priority created the card (type `bug`, priority HIGH).
- A project template with a required custom field showed "Affected version", stored `"2.4.1"` and set a due date.
- The Calendar path presets the due date, so the refusal listed only the unmet items.
- The Sprint page's Create Task path refuses with the same readable text.
- Board at 390 works (dark, no horizontal overflow).
- Switching Bug to Task clears an untouched prefill and the refusal line.

**Roles.**
- Owner has both pages.
- Edit and View members are redirected from both settings pages and from project General. View sees no create or settings controls.
- Edit still sees the enforced template's requirements, custom field included, in the create modal.
- A Full-access space member sees the project Card templates page and is redirected from the workspace one.

**Editor behavior.**
- Delete confirmation: Cancel is focused first, Tab stays inside the dialog, Esc returns focus to "Delete template". Confirming removed the template, toasted "Template deleted." and put focus on the tab.
- An archived custom field showed the stale-field row (warning icon 3.02:1 in light) and the "Unsaved changes" cue.
- A blank name shows the alert, focuses Name and sets `aria-invalid`.
- The tablist is named "Type" and arrow keys move between tabs.
- Keyboard focus rings on the tabs are 2px `base-content` with a 1px offset, matching CLAUDE.md. No ring after a mouse click on tabs, checkbox or switch.

**Layout.**
- No horizontal overflow, headings on one line and no clipped text on either settings page at all four widths in both themes.
- Text contrast was at least 4.5:1 on both pages and in the modal (light and dark), apart from the pre-existing items above.
- Targets in the new rows are at least 36px. The checkbox and switch visuals are 18px but sit inside 36px label rows.

**Conventions.**
- The `h2` is `font-semibold text-lg` with a 14px muted description, the same as Limits and Agents.
- Primitive rings stay `ring-ring/20` per CLAUDE.md. Custom tab rings use `base-content`.
- The Dialog overlay measured the full 900px, with no 24px strip.

**Rubric.** No new P0/P1 tells. The uppercase tracked labels and buttons come from the existing Label/Button primitives, and the red-circle trash dialog is the CLAUDE.md standard. Inter is app-wide. There are no `slop-ok` or `slop-ignore` regions in the change, and no banned names or old-brand strings in the new files.

## Could not render or confirm
- **Tab ring after a mouse click:** one early probe showed `:focus-visible` with a ring right after clicking tabs. I could not reproduce it in two later passes (the `data-input="pointer"` guard worked each time), so I treat it as a probe artifact and have no repro to report.
- **Create-modal state reset:** the effect that resets the form when `defaultDueDate` or `defaultStatusId` change while open (the builder's own concern). I could not trigger a realtime refresh to confirm it.
- **Not run:** Sprint quick-add and Board quick-add with a type (they send no type), and Orbit or other roles such as workspace Admin (same guard as Owner by code only).
- **Offline test:** the browser's network emulation was unsupported, so I rejected `window.fetch` in the page instead.

## Teardown
- The containers, network and volume `kanbanica-14t11ui-node-modules` are removed.
- My tab group is closed.
- The worktree is clean.
- One side effect remains: a saved BrowserOS run helper `measure` is stored for the host k14t11.localhost, and I can't delete it from a run.

## Worth remembering
I updated `~/Desktop/Projects/kanbanica/.claude/agent-memory/anthology-ui-reviewer/reference-kanbanica-ui-review-quirks.md` with the card template routes, the 3-user seeding path, the offline-test trick and the accessible-name gotcha. The notes folder is git-ignored here, so commit it with `git add -f` if you want it kept.