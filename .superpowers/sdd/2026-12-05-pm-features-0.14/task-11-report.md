# Task 11 report: card templates, create modal, settings nav (UI)

Branch `wt-14-task11`, based on `feat/pm-integrations` (83ce75c). No push.

## Result

- Project Settings -> Card templates (`/[workspaceId]/[spaceId]/settings/card-templates`) and Workspace Settings -> Card templates (`/[workspaceId]/settings/card-templates`): one tab per card type, each with the template editor. Both pages call their guard first and are listed in `app/page-auth-guards.test.ts`.
- On a project page a type with only a workspace template shows it read-only with the "Workspace template" badge, its required items, and a "Create project template" button that opens the editor filled from it.
- Create modal: loads the project's effective templates when it opens, prefills the description when the Type changes (only while the text is empty or still the previous template's text), shows a muted "Required: ..." line for an enforced template, renders `CustomFieldEditor` for each required custom field, and has an Epic row with `EpicPicker`. Server refusals show as a toast and as a line under the text.
- Nav: "Card templates" in both settings navs. The workspace layout already had `showIntegrations` from Task 12; nothing replaced.

## Files

- Created: `components/task/card-template-editor.tsx`, `components/task/card-templates-manager.tsx` (the tab strip, shared by both pages; not in the brief), `components/space/card-templates-settings.tsx`, `components/workspace/card-templates-settings.tsx`, the two `card-templates/page.tsx`, `lib/card-template-ui.ts` and `lib/card-template-ui.test.ts`.
- Modified: `components/task/create-task-modal.tsx`, `components/space/space-settings-nav.tsx`, `components/workspace/settings-nav.tsx`, `app/page-auth-guards.test.ts` (biome also re-wrapped two unrelated lines there).

## Interfaces

```ts
// components/task/card-template-editor.tsx
type TemplateScope = { workspaceId: string; projectId: string | null };
type TemplateField = { id: string; name: string };
CardTemplateEditor({ scope, template: CardTemplateView | null, seed?: TemplateSeed | null, type, customFields: TemplateField[], onSaved(template | null) })
// components/task/card-templates-manager.tsx
CardTemplatesManager({ scope, initialTemplates, customFields })
// lib/card-template-ui.ts (pure)
templateForType, templateBodyJson, descriptionForType, usableSections, splitRequiredFields,
requiredSummary, editorSnapshot, cleanTemplateBody, withoutUploads, REQUIRED_FIELD_LABELS
```

## Decisions and deviations

- **`cleanTemplateBody` is required, not cosmetic.** The editor's JSON carries `textAlign` on every paragraph and heading and `class`, `target`, `rel` on links. `saveCardTemplate` validates with `lib/mcp/tiptap-validate.ts`, which refuses any attribute outside its list, so every save of an editor body failed with "The template body is not valid." (seen on the first save). The client now drops those attributes before saving (alignment on a template is therefore lost). A fix on the service side (clean before validating) would be sturdier; I left Task 6's service alone.
- **Pending images with an enforced template.** The modal sends no description while images are pending (so the row never holds placeholder nodes). An enforced template reads the text at create, so a bug report with a pasted screenshot would have been refused for sections it had. In that case only, the modal sends the text without the image and file nodes (`withoutUploads`), and the images follow as before.
- Delete dialog copy is "Delete this template?" / "New cards of this type will start empty." as ruled; on the project page it adds ", or from the workspace template if there is one", which is what happens there. The Delete button is the filled `bg-error text-error-content` (measured 4.83:1 light, high in dark).
- A required custom field that no longer applies (archived, deleted) shows struck out with "Cards ignore it. It is removed when you save." and is left out of the next save (rendered, then saved: the stored `required_fields` lost it).
- Tabs: the primitive's mouse click leaves `:focus-visible` true (the tab control focuses the tab itself). The tab strip records pointer versus keyboard input and shows the ring for the keyboard only. daisyUI `.tabs` wraps, so the strip is `flex-nowrap` and scrolls at 390 (it wrapped, orphaning Spike and Epic, before).
- A dot on a tab marks a type that has a template (filled: own, ring: inherited), with screen reader text.
- "Required sections" are offered live from the headings in the body (`headingTexts`); a pick whose heading is renamed or removed drops out of the save.
- The inline error in the modal clears when the card changes; the toast and the line show together on a refusal.
- Save is disabled until something changed and the template has text or a required field.

## Verification

- Tests (all written first, seen failing): `lib/card-template-ui.test.ts` 26, `app/page-auth-guards.test.ts` 37.
- Remote Docker: `pnpm typecheck` clean, `pnpm lint:tokens` clean, `pnpm test` 4775 passed, 15 skipped. Biome on touched files: only the repo baseline (`noJsxPropsBind`, `noLeakedRender`, pre-existing `useImportType`, `useExhaustiveDependencies`, `useArraySome` in the modal, `useUnicodeRegex` in the guards test).
- Rendered in BrowserOS Neo on a throwaway stack (postgres 16 plus `next dev`, on the remote host), as Owner, as a Member with Edit and as a Member with View:
  - Bug template at workspace level (Steps to reproduce and Priority required, Enforce on) saved; the modal prefills it when the Type is set to Bug; Create untouched shows the toast "This card type's template needs: Steps to reproduce, Priority."; filling both created the card (type bug, priority HIGH).
  - List quick add under the Bug group (Group by Type) shows the same toast. Board quick add sends no type (existing behavior).
  - A project template (Web app) won over the workspace one (modal says "Required: Expected result, Due date" in Web app and the workspace requirements in Mobile app); deleting it fell back to the workspace template and returned focus to the tab.
  - Required custom field "Affected version": editor in the modal, value stored (`"2.4.1"`). Epic picker sends `epicId` (stored).
  - Edit member: modal shows the project template's requirement and the refusal toast. Edit and View members are redirected from both settings pages to the project list.
  - Dark and light (emulated `prefers-color-scheme`) at 1440, 1024 (sidebar), 768 and 390: no horizontal overflow on either page (scrollWidth equals clientWidth), headings one line, tabs 36px tall. Create modal at 390 dark and light: no overflow, custom field row 36px. Text contrast on both settings pages and the modal: nothing under 4.5:1 except two pre-existing ones (the editor toolbar's active H2 button, 2.15:1 dark; the status chip "Todo" 2.99:1 dark).
  - Keyboard: ring on a tab only after a keypress (2px), none after a mouse click.
- Not rendered: Board at 390, Calendar and Sprint create paths, the 20-section limit, the stale field row in light, a failed save from a network error.

## Concerns

- The service refuses what the editor produces unless the client strips attributes (see Decisions). Any future writer of template bodies needs the same cleaning or a server-side clean.
- The modal's existing quick-field chips are 26px tall (pre-existing); only the rows I added meet 36px below sm.
- The editor toolbar's active-state colors (shared `TaskDescriptionEditor`) measure 2.15:1 in dark; not touched.
- The create modal's effect resets the form whenever its dependency list changes while open (existing behavior); templates reload and prefill again in that case.

## Worth remembering (project map lines for the lead)

- `components/task/card-template-editor.tsx` and `card-templates-manager.tsx`: template editing UI shared by the project and workspace "Card templates" pages (`app/(app)/[workspaceId]/[spaceId]/settings/card-templates`, `app/(app)/[workspaceId]/settings/card-templates`).
- `lib/card-template-ui.ts`: pure rules for the editor and the create modal (prefill, snapshot, `cleanTemplateBody`).
- Cleanup duty: a template body from the editor must go through `cleanTemplateBody` before `saveCardTemplate`; the create modal sends `epicId` and `customFields` from the enforced template's required fields.
  (Superseded by Fix round 1: `saveCardTemplate` now cleans the body itself, and `cleanTemplateBody` lives in `lib/card-templates.ts`.)

## Fix round 1

Base: merged `feat/pm-integrations` (f4b9aac, includes 0.13.0) first, then fixed the code review and UI review findings with the lead's rulings.

### Body cleanup now lives in the service

- `lib/card-templates.ts` (pure, client-safe) holds `cleanTemplateBody(node, depth)`: it strips `class`, `target` and `rel` from link marks and `type` from `orderedList` attrs, and drops the children of nodes deeper than `MAX_DOC_DEPTH`, so a crafted document cannot recurse far and the validator then refuses it.
- `saveCardTemplate` checks the JSON length first (inside a try/catch, so a cyclic body is refused too), cleans, validates, and never throws. A bad body returns "The template body is not valid." The cleaned body is what is stored.
- `lib/mcp/tiptap-validate.ts` accepts `textAlign` on paragraph and heading in description mode only, as the enum left, center, right, justify or null. Alignment now survives a save. `class` is never accepted anywhere; comment mode is unchanged.
- The editor snapshot uses the same cleaner, so an edit that is undone, or a body read back from the database, does not leave "Unsaved changes" on. The copied attribute tables are gone from `lib/card-template-ui.ts`.
- Tests: an editor-shaped document (textAlign, link with target, rel and class, orderedList type null) saves ok and is stored cleaned; a 1500-deep document and a cyclic one are refused with the sentence and no throw; the validator accepts each textAlign value and refuses others and `class`.

### Refusal message (Task 13 docs: the wording changed)

`templateRequirementsMessage` now says what the person has to do: "This card type's template needs: add your own text under A, B; set Priority, Due date." A section needs the person's own text (the template's text does not count); a field needs a value. Fields only: "needs: set Tags." The two task-service wrapper tests that pinned the old wording were updated. `quickAddError()` (same file) appends "Use the full create form to fill the required sections." when a refusal names sections; the list quick add, the list view's inline add, the sprint list view and the sprint panel use it.

### Create modal

- The Required line and the required custom-field rows now sit under the title, above the description. The line also says: "Add your own text under each required section; a screenshot alone does not count." (only when sections are required).
- The inline refusal line is `role="alert"` and sits under the Required block.
- `handleSubmit` is try/catch/finally: a throw before the card exists toasts "Couldn't create the task. Try again."; a throw after it exists toasts that the task was created and closes the modal (a retry would duplicate it). Loading always resets.
- Required custom-field rows and the Epic row are `role="group"` named by their label; the task name input is named "Task name"; the description editor is named "Description".
- `CustomFieldEditor` controls are named from the field name everywhere (text and number input and button, checkbox, select, multi-select chips and add button, date, person clear and choose). After Enter or Escape in a text or number value, focus returns to the value button.
- The status chip uses base-content text (18.9:1 in light) with a status-colored dot and border.

### Settings

- Create project template moves focus to the editor's Name input (`autoFocusName`).
- A 21st required section cannot be checked: unchecked boxes disable at 20, with a visible "N of 20 selected." line (and a hint to clear one when full); disabled boxes point to that line with `aria-describedby`.
- A legend under the tab strip says what the dots mean (only the kinds present); the strip fades at the edge it scrolls toward (right edge at 390, left once scrolled).
- The project page previews the inherited workspace template's body, read-only (`components/task/template-body-preview.tsx`, same node set as the editor), under "Starting text".
- Save comes before Delete in the DOM (`sm:flex-row-reverse` puts Delete on the left from sm), so tab order matches the stacked order below sm.
- The tab panels have `tabIndex={-1}`: they are no longer empty focus stops (verified: all six panels report tabindex -1).
- The focus-after-delete `setTimeout` is held in a ref, cleared on unmount and before a new one (the delay is the confirmation dialog's exit animation); verified that focus lands on the open tab after a delete.

### Pre-existing items on touched surfaces

- Editor toolbar active button: `bg-base-300 text-base-content` instead of `bg-primary/10 text-primary`. Icon contrast on its fill measures 10.08:1 dark and 15.22:1 light (was 2.15:1 in dark); the inactive icon is 5.63:1, so the state still reads by color change as well as the fill.
- Editor textbox accessible name: new `ariaLabel` prop, default "Description"; the template editor passes "Template".
- Not touched, as ruled: the app-wide input and checkbox border token goes to the 0.14 final wave.

### Round 1 verification

- `pnpm typecheck`, `pnpm lint:tokens` clean; `pnpm test`: 254 files passed, 7 skipped; 4807 tests passed, 15 skipped (remote Docker, whole suite once at the end).
- Rendered in BrowserOS on a throwaway stack (owner and editor members), dark and light by emulated prefers-color-scheme:
  - 1440 dark: workspace page (create the Bug template with the editor, check sections, enforce, save: "Template saved.", no "Unsaved changes" afterward, "2 of 20 selected."), project page (inherited preview and legend, Create project template focuses Name), modal with an enforced template (Required line first, field row, group names, refusal in the alert and a toast, Enter in a field value returns focus to the value button, a create with own text under each section succeeds).
  - 1440 light: toolbar active contrast and the project page.
  - 390 light: project page (strip scrolls, right fade shown, tabs 36px, no horizontal overflow, legend visible), modal (no horizontal overflow, field buttons 36px, alert contrast 4.83:1, Required line wraps cleanly).
- Not rendered: Board at 390, Calendar and Sprint create paths with the quick-add hint (unit-tested only), a 21-heading template for the disabled 21st box (logic only), the View member in this round (rendered in round 0), the 390 dark theme.
- Cleanup: tunnel, stack, volumes and the remote copy removed (the root-owned `.next` through a container); BrowserOS tab closed.

### Round 1 concerns

- Task 13 docs should state the new refusal wording and that alignment now survives in template bodies.
- On a 390 screen the error toast sits over the modal's Create Task button for its few seconds (existing toast placement); the inline alert stays.
