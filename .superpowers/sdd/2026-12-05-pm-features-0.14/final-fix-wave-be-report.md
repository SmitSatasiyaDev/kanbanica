# 0.14.0 final fix wave, backend part: report

Branch `wt-14fw-be`, from `feat/pm-integrations` (0524516). Work commit: e615c43. Test-first: for each behavior change the test was written or updated first, and after the work commit the implementation files were reverted to 0524516 and the new tests were run again to confirm they fail (28 failures across 9 test files), then restored.

## Per item

1. **Required DATE custom field blocks web create.**
   - Change: `prepareCustomFieldValues` (`lib/services/custom-field-service.ts`) coerces with `coerceMcpValue` only when `actor.source === "mcp"`. Other actors pass the raw value to `validateCustomFieldValue`.
   - Tests: new `lib/services/task-service-web-date.test.ts` runs the real hook through `createTask` and `createSubtask` with a web actor and an ISO instant on a required DATE field (value stored), and with an MCP actor and the same ISO instant (still refused, nothing written). Two cases in `custom-field-service.test.ts` (web actor passes an ISO instant and option ids as they are; web actor labels are not coerced).
2. **card-template pg gate.** `lib/services/card-template-service.pg.test.ts` gate adds `&& Boolean(process.env.DATABASE_URL)` with the same comment as the git pg tests. Verified by running it with the database set.
3. **`backdate()`.** `lib/services/git-binding-service.pg.test.ts` matches `deliveryId` and `repoLinkId = bindingId`.
4. **Hidden epic ids in `epic_changed` meta.**
   - Change: `redactEpicActivity` (`lib/services/epic-service.ts`) replaces a hidden side's `from`/`to` string id with `"hidden"` (const `HIDDEN_EPIC_ID`). Titles and numbers are stripped as before, a null side stays null, and the description text is unchanged because it only tests truthiness.
   - Tests: `epic-service.test.ts` (three cases) and `app/actions/epic-activity-redaction.test.ts` (three readers) now expect `"hidden"`.
5. **Archived list or project in the webhook.**
   - Change: `findCards` (`lib/services/git-effects-service.ts`) joins `space` on `effectiveTaskSpaceId` and selects `list.isArchived` and `space.isArchived`. `moveCard` returns false for either. Links are still recorded. No move means no notification.
   - Tests: `git-effects-service.test.ts` (archived list, archived project, merge in an archived project); `git-effects-service.pg.test.ts` runs the real join (archived project, archived list, then live again moves).
   - Docs: `docs/git-integration.md` (section 3.2 and the "card does not change" list).
6. **Merge target.**
   - Change: `doneStatus` (`lib/status-landing.ts`) takes `{ excludeCancelled }`. The webhook asks for it, so with no `done` role it picks the first CLOSED status whose role is not `cancelled` (a role-less CLOSED status counts). None means no move. The default for other callers (web complete) is unchanged.
   - Tests: `status-landing.test.ts` renders the where clause; `git-effects-service.test.ts` asserts the call and the null case; the pg test files a merge into a role-less "Shipped" when `done` is relabeled `cancelled`.
   - Docs: `docs/git-integration.md` table and rules.
7. **Card template input guards.** `saveCardTemplate`, `listCardTemplates` and `deleteCardTemplate` (`lib/services/card-template-service.ts`) return "Workspace not found", "Project not found" or "Template not found" before any lookup unless the input is a plain object and the ids are strings (`projectId` may be null in save). Tests in `card-template-service.test.ts` (null, undefined, string, number, array, wrong id types for each; no access or database call happens).
8. **`applySystemStatusChange`.** `lib/services/task-service.ts`: separate try blocks for the activity row and the watcher/notify block, both through `logFollowUpFailure` with prefix `[task-status] system status change follow-up failed:` and the error name only. `upsertExternalLinkRow` JSDoc (`lib/services/task-link-service.ts`) now has the `stateKept` note and the null-title/null-state note as separate paragraphs. Tests in `task-service-system.test.ts`: a failing activity row no longer skips the notification; a throwing notification still leaves the activity row; both log the new prefix and the name only.
9. **Biome import order** in `card-template-service.ts`. See concern 1: Biome 2.6 puts `CUSTOM_FIELD_KEY_PREFIX` before `cleanTemplateBody`, not after, so I followed the tool. `biome check` reports no organizeImports error for the file.
10. **Epic search cap.** `app/actions/epic.ts` cuts the query to 200 characters, counted by code point so a surrogate pair is never split. Test in `epic-scope.test.ts` (5000 letters, 250 emoji, a short query unchanged).
11. **Comments.** `lib/git/github-events.ts` and `lib/worker/handlers/git-delivery-prune.ts` now say "pull request event" and that a branch `create` has no event time (effect is idempotent). `lib/worker/job-descriptions.ts` says "older pull request events are ignored as stale"; `lib/worker/job-types.test.ts` pins the text.
12. **Session reads.** `requireWorkspaceAdminPage` returns `{ userId, role, session }` and `requireSpaceSettingsPage` returns `{ userId, session }`. The integrations page and both card-template pages use `const { session } = await guard(...)` and no longer import `auth`, `headers` or `redirect`. Tests: `lib/page-guards.test.ts` (return shape, one session read each) and a new source-order block in `app/page-auth-guards.test.ts` (the three pages take the session from the guard, never call `getSession`).

## Verification (remote build host, node:26 container)

- `pnpm typecheck`: clean.
- `pnpm lint:tokens`: clean.
- `pnpm test`: 255 files passed, 7 skipped (the opt-in pg files); 4826 tests passed, 17 skipped.
- Opt-in pg tests on a throwaway postgres:16 after `pnpm db:migrate` (card-template, git-binding, git-effects, epic, activity-redaction, custom-field): 6 files, 16 tests passed. The new pg cases (archived project/list, merge fallback) passed on first run; I did not run them against the old code.
- Biome: checked the touched files. The remaining diagnostics on them are in lines this change did not touch (older `useImportsFirst`, `noAwaitInLoops`, format of old hunks). The imports of every touched source file pass.

## Concerns

1. Item 9 and the UI part's item 8: Biome 2.6 orders `CUSTOM_FIELD_KEY_PREFIX` before `cleanTemplateBody` (uppercase wins a same-letter tie). The review text says `cleanTemplateBody` first; that would fail `biome check`. The UI agent should run `biome check` on `lib/card-template-ui.ts` and follow the tool.
2. `docs/epics.md` or other docs outside my list may describe the raw epic ids in activity meta; I did not touch docs outside `docs/git-integration.md`.
3. Map lines for the lead (the project map file was not readable in this worktree): `doneStatus(db, listId, { excludeCancelled })` in `lib/status-landing.ts` (the webhook's merge target); `requireWorkspaceAdminPage` and `requireSpaceSettingsPage` in `lib/page-guards.ts` return the session they read.
