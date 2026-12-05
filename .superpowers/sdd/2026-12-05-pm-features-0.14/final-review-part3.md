Final whole-branch review, part 3 of 3 (UI code and docs), `8b47350..0524516`. I read the diff and the merged files. I ran nothing on the host, and found no leaks or missing page guards. Verdict: **With fixes**.

## Strengths
- **No hidden ids or titles reach the client.**
  - The List loader runs `epicId` through `cardEpicFields` before the cards leave the server (`list/[listId]/page.tsx:372-377`).
  - `getTaskDetail` strips the raw `epicId` (`app/actions/task.ts:207`).
  - The epic search, facet options and chips only ever hold epics the viewer can open.
  - `RepoBindingView` carries no secret or ciphertext.
  - The two other full-row task selects (`list.ts:296`, `task.ts:503`) are used server-side only.
- **Every new settings page is guarded.**
  - Project card templates: `requireSpaceSettingsPage` plus `spaceSettingsTitle`.
  - Workspace card templates and Integrations: `requireWorkspaceAdminPage`, with static titles.
  - Orbit GitHub: `requireAdmin`.
  - The Integrations page 404s when the switch is off, and it checks the guard first.
  - The workspace settings layout already limits everything to Owner/Admin.
- **Docs match the code where I checked.**
  - The tool count is 49 (18 read, 5 comment, 20 tasks, 6 write). The user guide table has 49 rows with the same scopes as `TOOL_SCOPES`.
  - The webhook check order, the limits (1200, 600, 20), the fixed error strings, the job schedule (03:45, 5000 × 20), the 8-day and 7-day windows and the migration statement order all agree with the code.
  - Every test file and `*_PG_TEST` flag the docs name exists, and CI has seven pg steps.
  - There are no `CHECK AFTER` markers, and no user-facing "space" text.
- **UI integration is coherent.**
  - Epic chip, facet and filter chip behave the same on List and Board. Stale saved epic picks are dropped.
  - The create modal handles late template loads, type changes, network failure and a failure after the card exists.
  - All quick-add paths use `quickAddError`.
  - The Dialog `m-0`, Progress, FilterChip, FacetOptionList and Select `description` changes affect no unexpected caller. `Tooltip`, `Tabs` and `DropdownMenu` themselves were not changed.

## Critical
None.

## Important
1. **An enforced template blocks adding subtasks on the web.**
   - Where: `task-service.ts:2502` runs the template check in `createSubtask`. Callers are `board-view.tsx:796` and `task-detail-page.tsx:2798, 2842`.
   - Scenario: an admin turns Enforce on for type `task` and requires Priority. The only subtask inputs are title-only, and priority stays `NONE`. Every web "Add subtask" now fails with "template needs: set Priority."
   - Why this matters: `quickAddError` is not applied here, and the full create form can't make subtasks.
   - Docs: `docs/task-model.md:286` and `:290` don't mention it.
   - Fix (keeps the plan's rule that templates apply to subtasks, line 258 of the plan):
     - Add a sentence to `TEMPLATE_HELP` (`card-template-editor.tsx:53`): "Enforce also applies to subtasks, and the quick subtask field only sets a title."
     - Wrap the three subtask toasts in a hint.
     - Add a line to `task-model.md:286`.
   - Product call: to let quick subtasks bypass required fields, the service rule changes, and that needs your ruling.
2. **The GitHub "Remove" confirm is an outline button, not the filled destructive one.**
   - Where: `github-integration-settings.tsx:765-777`, using `REMOVE_BUTTON` (line 51).
   - Rule: CLAUDE.md "Confirmation Dialogs", and the ledger ruling at line 70.
   - Docs: `docs/git-integration.md` says "Cancel and a filled red button", which is false today.
   - Fix: use `className="flex-1 bg-error text-error-content hover:bg-error/90"` with the default variant, as at `card-template-editor.tsx:2183`.
3. **The ruled fix for form-control borders was not applied.** Ledger line 83 ruled it into this wave.
   - Where: `input.tsx:11`, `textarea.tsx:10`, `checkbox.tsx:46`, `select.tsx:172`, `radio-group.tsx:84`, and the new trigger at `epic-picker.tsx:104`. All use `border-base-300`, measured at 1.17:1 in light.
   - Fix at primitive level, not at token level: use `border-base-content/50`. I estimate about 3.5:1 on white and 4.6:1 on dark, not measured.
   - Switch track: `switch.tsx:38` unchecked is `bg-base-300`. Give it the same treatment.
4. **Most UI Final-wave items are not in the merged code.** See the triage table. Your rule: nothing deferred, and each has a fix below.

## Minor
- `components/ui/dialog.tsx:221`: the X button is `size-7` (28px). Use `size-9 top-3 right-3`.
- `components/ui/alert-dialog.tsx:40` and `components/ui/sheet.tsx:55`: the overlays lack `m-0`. Same bottom-strip risk the Dialog fix addressed. Add `m-0` after `fixed inset-0`.
- `components/admin/orbit-page-header.tsx:13`: the eyebrow is `text-success` (3.0:1 in light). Use `text-success-strong`, which already exists.
- `components/orbit/integrations/integration-status-badge.tsx:26`: "restart-required" is warning text on a pale warning tint. Use `text-base-content` with the dot, as `OnOffBadge` does.
- `mcp-settings-form.tsx:67`, `password-signup-settings-form.tsx:72`, `notification-email-settings-form.tsx:71`: still `disabled={saving}`, so keyboard focus drops mid-save.
  - Fix: remove it. Add `if (saving) return;` at the top of `handleChange` and `aria-busy={saving}`, as in `github-webhooks-settings-form.tsx:1292-1295`.
- `github-integration-settings.tsx:236-237`: Remove can open mid-regenerate or mid-revoke. Guard with `onClick={() => !busy && onRemove(binding)}`.
- `lib/epics-ui.ts:21`: `epicChipLabel` is unused apart from `lib/epics-ui.test.ts:5,16-37`. Delete both.
- `epic-chip.tsx:30`: add the `[color:...]` hint, as `text-[color:color-mix(...)]`. I believe Tailwind v4 already infers a color for `color-mix()`, so this is defensive.
- `card-template-ui.ts:5-11` and `card-template-service.ts:5-18`: import specifiers are out of Biome's order. Put `cleanTemplateBody` before `CUSTOM_FIELD_KEY_PREFIX`. Found by reading, not by running Biome.
- `custom-field-editors.tsx` (~222, 324, 467): empty controls are named "X: not set" while the visible text is "Set value" or "Pick a date". That fails label-in-name. Use `${label}: ${placeholder}` when empty.
- `create-task-modal.tsx:408` and `epic-picker.tsx:104`:
  - The refusal toast covers Create at 390px. The inline `role="alert"` line already carries the text. Pass `{ position: "top-center" }` or drop the toast.
  - The Epic row is `h-11` below `sm` while the chips are about 26px. Pass `className="h-7"` from the modal.
- `create-task-modal.tsx`: required fields are not marked on the controls. As a start, suffix ", required" on the aria-label of required built-in chips and set `aria-required` on the custom-field groups. "After a refusal" needs the web `createTask` result to carry `missing`.
- `settings/integrations/page.tsx:32`, `settings/card-templates/page.tsx:23`, `[spaceId]/settings/card-templates/page.tsx:28`: three session reads per request (layout, guard, page). Return the session from `requireWorkspaceAdminPage` and `requireSpaceSettingsPage`, and update `lib/page-guards.test.ts`.
- `.claude/agent-memory`: 13 files, +74/−13, in `8b47350..HEAD`. Per ledger line 86, restore them with `git checkout 8b47350 -- .claude/agent-memory` in the release commit, or move them to one `chore(memory)` commit. I can't say which you want.
- CLAUDE.md block (task-13-report):
  - The block is accurate against the code but not yet applied.
  - It misses one stale line. CLAUDE.md:219 says `queryFieldDefinitions()` lives in `app/actions/custom-field.ts`, but it moved to `lib/services/custom-field-service.ts`. Add that edit.
- CHANGELOG draft:
  - Fill `<release date>`, and insert the section under `## [Unreleased]`.
  - Add `GITHUB_WEBHOOKS_ENABLED` to the upgrade notes.
  - Reword the second "Fixed" line: progress-bar contrast is not specific to small screens. Say "the progress bar fill, and the filter chips' remove buttons on small screens".
- Release steps still open: bump `package.json` (still 0.13.0), run `pnpm docs:sync`, add the DEPLOYMENT section after "Upgrading to 0.13.0" (line ~641). Its text is accurate.

## Final-wave triage (ledger lines in my part)

| Ledger | Item | Status |
|---|---|---|
| L35 (T2) | User guide: default scope `tasks`; comment token can name a session but not `start_work` | Done: `mcp-user-guide.md:31, 51, 324` |
| L42 (T9) | Docs for 49 tools, extra keys (notices, `note`) | Done: `mcp.md` §17.3, 17.5, 17.6; user guide table |
| L42 (T9) | CLAUDE.md "only `delete_status`" line | Needed: apply task-13-report edit 2 to CLAUDE.md:274 |
| L54 | `marked_duplicate` in the JSDoc; solution-doc "per family" wording | Done: `activity-redaction.ts:11, 47`; solution doc |
| L56 (T12) | Troubleshooting line about turning the switch back on | Done: `git-integration.md:43` and the 404 row |
| L69 | Eyebrow 3.0:1 | Needed: `orbit-page-header.tsx:13` |
| L69 | Dialog X 28px | Needed: `dialog.tsx:221` |
| L70 | Block Remove while busy | Needed: `github-integration-settings.tsx:236` |
| L70 | `m-0` on alert-dialog and sheet | Needed: `alert-dialog.tsx:40`, `sheet.tsx:55` |
| L70 | Drop `disabled={saving}` on 3 switches | Needed: the three form files above |
| L70 | Restart-required badge contrast | Needed: `integration-status-badge.tsx:26` |
| L70 | Extra session read on the integrations page | Needed: see Minor |
| L70 | Filled destructive remove confirm | Needed: Important 2 |
| L70 | "No reload loop on a clean build" | Not checkable here. By reading, nothing loops: `router.refresh()` runs only after actions, and `now` is a prop |
| L72 (T10) | Remove unused `epicChipLabel` | Needed: `epics-ui.ts:21` |
| L72 (T10) | `[color:...]` hint | Needed: `epic-chip.tsx:30` |
| L72 (T10) | Map lines | Lead: see Worth remembering |
| L83 | Form-control borders to 3:1 at primitive level | Needed: Important 3 |
| L86 (T11) | Biome import order | Needed: the two files above |
| L86 (T11) | Drop `.claude/agent-memory` from feature commits | Needed: Minor |
| L86 (T11) | Label-in-name on empty custom-field controls | Needed: `custom-field-editors.tsx` |
| L86 (T11) | Required fields marked after a refusal | Needed: Minor, partly a backend change |
| L86 (T11) | Consistent modal control sizes below `sm` | Needed: `className="h-7"` on the Epic picker |
| L86 (T11) | Toast over Create at 390 | Needed: `create-task-modal.tsx:408` |
| L25, L54 (CI steps) | pg-test steps in CI | Done: `ci.yml:114-201`, all seven. Outside my part |
| L37, L39, L40, L48, L18 | Backend items | Parts 1 and 2 |

## Declined to judge
- Render and contrast numbers: the ui-reviewers measured them, and I read code only.
- Service, SQL and webhook security correctness (parts 1 and 2). I checked only that docs strings and limits match the code.
- Whether Biome flags the import order, and whether `text-[color-mix()]` is inferred as a color. Both are by reading. No build, test, Biome or Docker was run.
- The reload loop and the real-stack runs, which need a clean build.
- Whether the migration's lock hold time is acceptable at scale.

## Worth remembering (map lines for the lead)
- PM 0.14 UI helpers:
  - `lib/epics-ui.ts`: `cardEpicFields` turns raw `epic_id` into `{ epic, epicId }`, so the raw id never leaves the server. Also `distinctEpicIds`, `epicFacetOptions`.
  - `lib/card-template-ui.ts`: the pure template editor rules.
  - `components/task/card-templates-manager.tsx`: shared by the workspace and project settings pages.
  - `loadCardKeyPrefix` (`task-service.ts:1017`) feeds the key chip.
  - `EpicMember.projectName` is shown only for projects the viewer can open.
  - `components/orbit/settings/on-off-badge.tsx` is the shared On/Off badge.
- Cleanup duties to add:
  - Any new page or action that returns a whole task row to the browser strips `epic_id`.
  - Any new web path that creates a task or subtask handles a template refusal (`quickAddError` for quick adds).
  - A new MCP tool declares `minScope`, goes into `TOOL_SCOPES` in `lib/mcp/server.test.ts`, and updates `docs/mcp.md` §17.2, the user guide table and the 49 count.
  - A new system writer id goes into `SYSTEM_ACTORS` in `lib/author.ts`.

Key files:
- `~/Desktop/Projects/kanbanica/.claude/worktrees/agent-aace53dd4df6c53ff/components/workspace/github-integration-settings.tsx`
- `~/Desktop/Projects/kanbanica/.claude/worktrees/agent-aace53dd4df6c53ff/components/task/create-task-modal.tsx`
- `~/Desktop/Projects/kanbanica/.claude/worktrees/agent-aace53dd4df6c53ff/docs/task-model.md`
- `~/Desktop/Projects/kanbanica/.superpowers/sdd/2026-12-05-pm-features-0.14/task-13-report.md`

**Verdict: With fixes.** Fix Important 1 to 3 and the unapplied ledger items above. Apply the CLAUDE.md, CHANGELOG and DEPLOYMENT text with the corrections noted.