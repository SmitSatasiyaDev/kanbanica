Task 11 review (a5a103c over 83ce75c): Needs fixes, but the findings are small and nothing is Critical. Permissions are enforced in the service, and every create call site shows enforcement refusals as text. I read files only and ran nothing on the host. Skills used: none matched.

## Spec compliance: ✅ with two small gaps
- **Files and interfaces:** all required files exist and match the brief. `CardTemplateManager` and the `seed` prop are additions, and the report discloses them.
- **Editor:** it has Name, the body editor, a Required sections checkbox per heading, Required fields (Priority, Due date, Assignee, Tags plus applicable custom fields), the Enforce switch, Save, and a Delete `Dialog`.
- **Pages:** both pages call their guard first and appear in `CASES`, in the "guard before any data read" list, and in the metadata list.
- **Create modal:**
  - It loads the effective templates on open and prefills only while the text is empty or still the previous prefill.
  - It shows the muted "Required: …" line.
  - It renders `CustomFieldEditor` for each required custom field and sends `customFields`.
  - It has an Epic row with `EpicPicker` that sends `epicId`.
  - Refusals show as a toast plus an inline line.
- **Nav:** both settings navs have "Card templates".
- **Task 12 items kept:** `settings/layout.tsx` is untouched and still has `showIntegrations`. The workspace nav keeps Integrations, gated by `showIntegrations`.
- **Strings:** the help text, labels, field options, badge, nav labels and the name error match the plan verbatim.
- **Gap 1:** the project-scope delete description is not the ruled copy (see Minor 1).
- **Gap 2:** "Type" is only an `aria-label` on the tab strip, not a visible label. This is acceptable because the tabs are the type control.

## Strengths
- **Permissions are in the service.**
  - Writes refuse non-web actors.
  - A project write needs `full_access` through `actorCheckSpaceAccess`, and the project's own row decides its workspace, so a mismatched `workspaceId` gives "Project not found".
  - A workspace write needs OWNER or ADMIN.
  - Delete reads the row first and uses the row's scope. A caller who can't see the scope gets "Template not found".
  - The page guard (`getSpacePermission`, full access) and the service check agree.
- **Refusals reach the user as text.** `webCreateResult` turns the template refusal into "This card type's template needs: …", the modal toasts `res.error`, and the same line stays under the text. I checked every `createTask` and `createSubtask` call site: sprint-panel, sprint-list-view, quick-create-task, list-view, board-view and task-detail-page all toast `res.error`.
- **No hidden ids reach the client.**
  - `CardTemplateView` carries no `createdBy` or workspace internals.
  - A project template can only require workspace-wide or its own project's fields. A workspace template can only require workspace-wide fields.
  - The pages pass only `{id, name}` of fields from `queryFieldDefinitions`, which excludes list-scoped fields.
  - The modal only requests field definitions when an enforced template needs one.
- **Pending-images path is correct for its purpose.**
  - `withoutUploads` strips `noteImage` and `noteFile` at any depth without mutating its input.
  - The row never gets placeholders, and the existing `updateTask(finalDoc)` still overwrites afterward.
  - It applies only when a template is enforced.
- **Smaller points:**
  - The modal's refusal error clears when the card changes.
  - Editors stay mounted across tab switches.
  - The editor drops required custom fields that no longer apply before saving, and the server refuses stale ones.
  - Delete uses the standard confirmation `Dialog`.
  - `rounded-xl` surfaces, the focus ring outside `components/ui/`, and "project" copy all follow CLAUDE.md.

## Critical
None.

## Important

**1. Body cleanup belongs in the service. Plan the move so it doesn't break the dirty check or open a crash path.**
- **What the validator rejects.** `lib/mcp/tiptap-validate.ts` accepts only listed attrs (line 135 on for marks, `buildNodeRules` for nodes). It rejects `textAlign` on paragraph and heading, `class`, `target` and `rel` on link, and `orderedList.type`. These are the attrs the Tiptap editor adds (`TextAlign`, `LINK_OPTIONS`).
- **Who calls the validator today.** The validator is a defense-in-depth check on markdown converter output (`convertText`, `server.ts:921`, and the comment tools at 2216, 2310 and 3241). MCP clients can't submit raw JSON. `saveCardTemplate` is the only path that takes a client-built doc.
- **Recommendation: strip in the service, don't widen the validator.**
  - Accepting `class` would be unsafe. An agent could attach arbitrary Tailwind classes, such as `fixed inset-0`, to a link and make a full-screen invisible clickable overlay.
  - Accepting `target` and `rel` as free strings would let an agent drop `noopener` and `nofollow`.
  - Stripping keeps the node, nesting, href and `SAFE_LINK` checks intact and leaves the MCP surface unchanged.
  - If alignment should survive, allow `textAlign` as an enum (left, center, right, justify, or null) in description mode only. Never allow `class`.
- **Don't recurse before the depth check.** `cleanTemplateBody` at `lib/card-template-ui.ts:2137` is unbounded recursion. A crafted server-action call with a very deep doc would hit a `RangeError` before `validateTiptapDoc`'s `MAX_DOC_DEPTH` check, and Task 6's fix round says no exception reaches the caller. In the service, check the JSON length first, bound the clean at `MAX_DOC_DEPTH + 1`, then validate.
- **Keep the cleaner shared and pure.** Move it to `lib/card-templates.ts` (client-safe). The editor must still run it, at least in `editorSnapshot`. If it is removed client-side, an edit-then-revert leaves `current` (with `textAlign: null`) different from `baseline` (the stored clean body), so "Unsaved changes" sticks.
- **Also fixes drift.** The `NODE_ATTRS` and `MARK_ATTRS` tables at `lib/card-template-ui.ts:2114-2120` copy the validator's rules and would go stale.

**2. No test ties the editor's real output to the validator.** `lib/card-template-ui.test.ts:1880-1956` asserts only the cleaned shape, not that `validateTiptapDoc(..., { mode: "description" }).ok` holds. That gap is what made the first real save fail. After the move, add a service test that saves an editor-shaped doc (`textAlign: null`, link with `target`, `rel` and `class`, `orderedList` with `type: null`) and gets `ok`. Add one for a doc nested past 20 levels that gets "The template body is not valid." with no throw.

## Minor

1. **Delete copy deviates from the ruling.** `components/task/card-template-editor.tsx:873-875`: the project scope reads "New cards of this type will start empty, or from the workspace template if there is one." The Global Constraints exact copy is "New cards of this type will start empty." The longer text is true, and the report discloses it. Either use the exact copy or get a lead ruling.
2. **Alignment is lost silently.** The toolbar offers align buttons in the template editor, but the saved template drops them, and the editor still shows the centered text until reload. Hide the align buttons for this editor, or keep `textAlign` per Important 1.
3. **A required section holding only a screenshot counts as empty** (Task 6 note). In the modal's enforced-template path, the toast says "needs: Steps to reproduce" while a screenshot is visibly there. Make sure Task 13 documents this. Optionally, the modal's "Required:" line could say "text under each section".
4. **Unrelated edits and another agent's notes in the feature commit.**
   - `app/page-auth-guards.test.ts` has re-wrapped lines at the top (`LIST_SETTINGS`) and in `METADATA_CASES`.
   - The commit also carries `.claude/agent-memory/anthology-ui-designer/*` changes. Memory notes should stay uncommitted for the lead.
5. **Focus timer with no cleanup.** `card-templates-manager.tsx:995`: `window.setTimeout(..., 250)` has no cleanup. It is null-safe through `listRef`, so this is a nit.
6. **Quick-add dead end for enforced types.** A List quick-add of an enforced type with a required section can never pass, and the toast doesn't say to use the full form. The plan only asks for the toast, so this is a future-UX note.

## ⚠️ Cannot verify from diff
- Rendered layout, dark mode and contrast (the ui-reviewer's job). The report's 4775 passing tests and the Docker typecheck and lint runs were not re-run.
- `getSpacePermission` and `checkSpaceAccess` give workspace OWNER/ADMIN `full_access` on every project. The service and the page guard share them, so they agree either way.
- `EpicPicker` listing only epics the viewer can open (Task 10 behavior, not changed here).
- Parity between the client `tiptapHasContent` and the server `isEmptyDoc` for edge docs, such as a doc with only a horizontal rule or empty list. The modal then treats it as untouched and prefills over it, which is harmless.
- `flushPending` behavior if image uploads throw. In that case the card keeps the template body or text-only description (pre-existing class of risk).

## Verdict: Needs fixes
Fix Important 1 and 2. The Minor items are the lead's call; Minor 1 needs a ruling.

Files reviewed (absolute paths):
- ~/Desktop/Projects/kanbanica/.claude/worktrees/agent-a8d5f492aa1abd4e2/lib/services/card-template-service.ts
- ~/Desktop/Projects/kanbanica/.claude/worktrees/agent-a8d5f492aa1abd4e2/lib/mcp/tiptap-validate.ts
- ~/Desktop/Projects/kanbanica/.claude/worktrees/agent-a8d5f492aa1abd4e2/lib/card-template-ui.ts
- ~/Desktop/Projects/kanbanica/.claude/worktrees/agent-a8d5f492aa1abd4e2/components/task/create-task-modal.tsx
- ~/Desktop/Projects/kanbanica/.claude/worktrees/agent-a8d5f492aa1abd4e2/components/task/card-template-editor.tsx

I changed no files and saved no memory notes. No background commands are running.