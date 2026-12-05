# 0.14.0 final fix wave

Base: `feat/pm-integrations` at 0524516. Sources (same folder): `final-review-part1.md` (services, MCP), `final-review-part2.md` (actions, API, db, worker, CI), `final-review-part3.md` (UI, docs), and the ledger `progress.md`. Nothing is deferred. Two parts on disjoint files; if you need the other part's file, say so in the report.

## BE — anthology:implementer

Files: `lib/**` (except `lib/*-ui.ts`, `lib/epics-ui*`, `lib/card-template-ui*`), `app/actions/**`, `app/api/**`, `lib/page-guards.ts` and its test, `docs/git-integration.md`, tests.

1. **Required DATE custom field blocks web create** (part 1 Important 1): `prepareCustomFieldValues` coerces with the MCP rules only when `actor.source === "mcp"`; other actors pass the raw value to `validateCustomFieldValue`. Tests: web actor + ISO date on `createTask` and `createSubtask`.
2. **card-template pg gate** adds `&& Boolean(process.env.DATABASE_URL)`.
3. **`backdate()`** in `git-binding-service.pg.test.ts` also matches `repoLinkId = bindingId`.
4. **Hidden epic ids in `epic_changed` meta**: `redactEpicActivity` replaces a hidden side's `from`/`to` id with the string `"hidden"` (titles and numbers stripped as now). The description text is unchanged. Test.
5. **Webhook and archived places**: `findCards` selects list and project archived flags; cards in an archived list or project get no status move and no notification (links are still recorded). Test. Update `docs/git-integration.md`.
6. **Merge target**: with no `done` role, use the first CLOSED status whose role is not `cancelled`; none → no move. Test. Update `docs/git-integration.md` if it states the rule.
7. **Card template input guards**: `saveCardTemplate`, `listCardTemplates` and `deleteCardTemplate` return a clean error (the existing not-found/invalid texts) unless the input is an object and the ids are strings. Tests.
8. **`applySystemStatusChange`**: separate try blocks for the activity row and the watcher/notify block; log prefix `[task-status] system status change follow-up failed:` (error name only). Split the doc comment of `upsertExternalLinkRow` (stateKept note vs null-title/null-state note).
9. **Biome import order** in `lib/services/card-template-service.ts` (`cleanTemplateBody` first).
10. **Epic search**: `app/actions/epic.ts` caps `query` at 200 characters.
11. **Comments**: `lib/git/github-events.ts`, `lib/worker/handlers/git-delivery-prune.ts` and `lib/worker/job-descriptions.ts` say "pull request events" are stale after the prune window (a branch `create` has no event time).
12. **Session reads**: `requireWorkspaceAdminPage` and `requireSpaceSettingsPage` return the session they read; the integrations and both card-template pages use it instead of reading again. Update `lib/page-guards.test.ts` and the source-order tests.

## UI — anthology:ui-designer

Files: `components/**` (including `components/ui/` where an item says), `app/(app)/**/*.tsx` and `app/(orbit)/**/*.tsx` (not the three pages in BE 12 — BE edits those), `lib/epics-ui.ts`, `lib/card-template-ui.ts` and their tests, `docs/**` except `docs/git-integration.md`.

1. **Subtasks under an enforced template** (part 3 Important 1). Ruling: templates still apply to subtasks (plan). The create modal gains a subtask mode (`parentTaskId`; fixed list; calls the subtask create action; shows the template's Required block like a top-level create). Every web "Add subtask" input (Board, task page, panel) shows a "More options" link that opens it, and a quick subtask refused by an enforced template opens it automatically with the typed title, after the toast. Add the help sentence to `TEMPLATE_HELP` ("Enforce also applies to subtasks.") and a line in `docs/task-model.md` (card templates). Tests for the pure parts.
2. **GitHub Remove confirm** uses the filled destructive button (`bg-error text-error-content hover:bg-error/90`, default variant), as in `card-template-editor.tsx`. Block opening Remove while a regenerate/revoke is busy.
3. **Form-control borders** reach 3:1 in both themes at primitive level (not a token change): `input.tsx`, `textarea.tsx`, `checkbox.tsx`, `select.tsx` trigger, `radio-group.tsx`, the unchecked `switch.tsx` track, and `epic-picker.tsx`'s trigger. Measure on the rendered page in both themes.
4. `components/ui/dialog.tsx` X button `size-9` (top/right adjusted). `alert-dialog.tsx` and `sheet.tsx` overlays get `m-0`.
5. `components/admin/orbit-page-header.tsx` eyebrow `text-success-strong`. `integration-status-badge.tsx` "restart-required": base-content text with a dot, like `OnOffBadge`.
6. `mcp-settings-form.tsx`, `password-signup-settings-form.tsx`, `notification-email-settings-form.tsx`: no `disabled={saving}`; ignore changes while saving with `aria-busy`, as the GitHub form does.
7. `lib/epics-ui.ts`: delete `epicChipLabel` and its test block. `epic-chip.tsx`: `text-[color:color-mix(...)]`.
8. `lib/card-template-ui.ts`: Biome import order (`cleanTemplateBody` first).
9. `custom-field-editors.tsx`: empty controls are named `${label}: ${placeholder}` (label in name).
10. Create modal: no toast for a template refusal (the inline `role="alert"` line carries it); the Epic row gets `className="h-7"` to match the chips; required built-in chips get ", required" in their accessible name and required custom-field groups `aria-required`.

Render-check every changed surface in BrowserOS Neo (emulated prefers-color-scheme light and dark; 1440 and 390; plus the subtask flow on Board, task page and panel).

## Accepted, no change
- `.claude/agent-memory` notes already in feature commits stay (no secrets, home paths or host names; checked at release). Future feature commits don't include them.
- PF-07 egress-IP exposure and PF-06 branch `create` replay stay as ruled.
- Stale epic pointer race stays (rare, retryable).
