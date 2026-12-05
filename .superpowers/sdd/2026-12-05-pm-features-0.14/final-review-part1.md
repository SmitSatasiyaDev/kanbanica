The 0.14.0 backend (services and MCP server) has one real bug. A required DATE custom field in an enforced card template can't be created from the web create modal. Nothing is Critical. I read the diff and the worktree files. I ran no tests, typecheck or pg suites, so none of the "pass" claims here are verified by me.

## Strengths
- **Scope ladder.** `define` derives `readOnly` from `minScope` alone and checks scope before the agent refusal, the session check and the rate limits (`lib/mcp/server.ts:1062-1095`). I counted 49 `define(` calls and 49 `minScope:` entries, and the tiers match Ruling 17. A read token still gets `READ_ONLY_ERROR`. Unknown stored scopes parse to `read` (`lib/token-scopes.ts`).
- **Epic visibility.** Every reader goes through `loadTaskEpic`, `loadEpicSummaries`, `epicIsVisibleSql` or `redactEpicActivity`. That covers the `get_task` epic and progress, `list_tasks` `epicId` and its "none" filter, and activity titles and search. An unreadable epic and a missing one answer alike, so there is no existence oracle.
- **Create order.** The `externalRef` replay (`task-service.ts:2100`, `:2484`) runs before the epic, custom-field and template checks. A retry therefore never hits a template refusal. `requireTaskCapacity` is still the first statement of the inserting transaction.
- **Idempotent MCP writes.**
  - `set_custom_field` and `update_task epicId` write only when the value changes, via `RETURNING` or `IS DISTINCT FROM`.
  - `archive_task` and `unarchive_task` match the 0.13 web action: Edit access, pin reset, and an activity row only on a change.
  - `mark_duplicate` posts its comment only on a call that changed something, and records the original's title only for a same-project target.
- **System writer.** `applySystemStatusChange` locks the task row, re-checks the allowed-from rule under the lock, and scopes every query by `workspaceId`. `upsertExternalLinkTx` takes `lockTasks`. Lease takeover and release are guarded by `claimedAt`.
- **Error strings.** Every new service error is in `SAFE_ERRORS`. Validator messages go through `FIELD_VALUE_MESSAGE_PATTERN`, and I checked it against all 12 messages in `validation.ts`. Template refusals return capped names with a data notice. Names, descriptions and option labels are capped in `list_custom_fields` and `list_card_templates`.

## Critical
None.

## Important
1. **A required DATE custom field in an enforced template makes the card impossible to create from the web.**
   - **Where:** `lib/services/custom-field-service.ts:603` (`prepareCustomFieldValues`), reached from `task-service.ts:2139` and `:2494`. The sender is `components/task/custom-field-editors.tsx:487`, which emits `d.toISOString()`, and `components/task/create-task-modal.tsx:384-388`, which forwards it.
   - **Failure:** `prepareCustomFieldValues` runs the MCP-only `coerceMcpValue` for every actor. `coerceDay` accepts only `YYYY-MM-DD`. A web user picks a date, the modal sends an ISO instant, and the create fails with "DATE values are written as YYYY-MM-DD." The user cannot fix it. The detail page works because `setCustomFieldValue` defaults `coerce` to `actor.source === "mcp"` (`:~335`).
   - **Fix:** coerce in `prepareCustomFieldValues` only when `actor.source === "mcp"`. For other actors pass the raw value to `validateCustomFieldValue`, which accepts ISO. Add a test with a web actor and an ISO DATE, in both `createTask` and `createSubtask`.
2. **The card-template pg test can write to a developer's dev database.**
   - **Where:** `lib/services/card-template-service.pg.test.ts:25`, `const enabled = process.env.CARD_TEMPLATE_PG_TEST === "1";`.
   - **Failure:** `lib/env.ts` falls back to the dev database when `DATABASE_URL` is unset. The other six pg tests include `&& Boolean(process.env.DATABASE_URL)`. This is the T6 ledger Final-wave line, and it was never applied.
   - **Fix:** add `&& Boolean(process.env.DATABASE_URL)`. CI step `ci.yml:145` sets the database, so it is unaffected.

## Minor
1. **Hidden epic ids stay in `epic_changed` meta.**
   - **Where:** `lib/services/epic-service.ts:2936-2941` (`redactEpicActivity`) strips `from_title`, `from_number`, `to_title` and `to_number`, but not `from` and `to`.
   - **Failure:** a viewer of the activity feed gets the raw id of an epic they cannot open. It is unguessable and opens nothing, and it matches the 0.12 `targetTaskId` pattern. `lib/activity-descriptions.ts:202-207` only tests whether `meta.from` or `meta.to` is truthy.
   - **Fix:** replace a hidden side's id with a fixed placeholder such as `"hidden"`. The description text stays the same.
2. **The webhook moves and notifies cards in archived projects or lists.**
   - **Where:** `lib/services/git-effects-service.ts:194-217` (`findCards`) and `task-service.ts:1396` (`applySystemStatusChange`).
   - **Failure:** web writes into archived projects are refused, but a merged PR moves the card and sends watchers a `task_completed` notification.
   - **Fix:** select `list.isArchived` and `space.isArchived` in `findCards`, and skip `moveCard` for them. Links stay, as ruled.
3. **A merge may refuse to move a card to a valid closed status.**
   - **Where:** `git-effects-service.ts:169-171`.
   - **Failure:** with no `done` role, `doneStatus` returns the first CLOSED status by order. If that one is `cancelled`, the move is dropped, even when a later plain CLOSED status exists.
   - **Fix:** choose the first CLOSED status whose role is not `cancelled`.
4. **`saveCardTemplate` and its siblings throw on malformed input.** This is the second half of the T6 ledger line, also unapplied.
   - **Where:** `card-template-service.ts:512` (`const { workspaceId, projectId } = input`) and the `"projectId" in where` test in `listCardTemplates`.
   - **Failure:** `null` input or a non-string id gives a TypeError or a database error, so the server action returns a 500.
   - **Fix:** return a clean error at the top of `saveCardTemplate`, `listCardTemplates` and `deleteCardTemplate` unless the input is an object and the ids are strings.

The remaining ledger leftovers in my part (the activity/notification `try` split, the `[github]` log prefix, the `backdate()` scope, the import order, the agent-memory files and the map lines) are in the triage table.

## Final-wave triage
| Ledger line | Status | Fix or evidence |
|---|---|---|
| T3: none | n/a | |
| T4: wire `CUSTOM_FIELD_PG_TEST` into CI | already done | `ci.yml:159`, plus `:131`, `:145`, `:173`, `:187`, `:201` |
| T5: space-activity search oracle for hidden epics | already done | `lib/activity-redaction.ts:62-67` (`epicSide`) |
| T5: stale epic pointer race | accepted | rare, retryable; reads treat a stale pointer as no epic |
| T5: T9 sets `minScope` on epic tools | already done | `epicId` is on `create_task`, `update_task` and `list_tasks`, all tiered |
| T6: pg gate adds `DATABASE_URL` | still needed | Important 2 |
| T6: `saveCardTemplate` input guards | still needed | Minor 4 |
| T7: `backdate()` scoped by binding | still needed | `git-binding-service.pg.test.ts:57-63` ignores `bindingId`; add `eq(gitWebhookDelivery.repoLinkId, bindingId)` |
| T7: re-run the git-binding pg test on the final tip | cannot judge | host commands barred; the ledger shows 7 pg files passing at f4b9aac |
| T7/T8: `touchBindingDelivery` idempotent | no change needed | a late success only marks completed an apply that already happened; `releaseDelivery` guards on `completedAt` and `receivedAt` |
| T8: split activity and notification `try` | still needed | `task-service.ts:1474-1508`: wrap `writeActivityLog` and the watcher/notify block in separate `try`s |
| T8: neutral log prefix | still needed | `task-service.ts:1505`: change `[github] status change follow-up failed:` to something like `[task-status] system status change follow-up failed:` |
| T8: "split upsert notes" | inferred, not in the review | split the doc comment of `upsertExternalLinkRow` so the `stateKept` note and the null-title/null-state note are separate |
| T8: merge move must not cancel | already done | `git-effects-service.ts:170` refuses a `cancelled` target, with the edge case in Minor 3 |
| Merge: one `doneStatus` helper | already done | `lib/status-landing.ts:65-80` |
| Dup-leak: `redactHiddenActivityTargets` JSDoc names `marked_duplicate` | already done | `lib/activity-redaction.ts` header and function JSDoc |
| Dup-leak: solution doc "title and number" per family | not mine (docs, part 3) | |
| T10: `loadCardKeyPrefix` map line | still needed (lead applies) | `loadCardKeyPrefix(workspaceId)` in `lib/services/task-service.ts` reads the workspace card key prefix; callers: `getTask` and `getTaskDetail` |
| Map: epic-service, custom-field-service, card-template-service, git-binding-service, git-effects-service, system-writer, duplicate-service | still needed (lead applies) | `reference-project-map.md` has none of the 0.14 pieces |
| T11: Biome import order in `card-template-service.ts` | still needed | `card-template-service.ts:12`: move `cleanTemplateBody` before `CUSTOM_FIELD_KEY_PREFIX` |
| Drop `.claude/agent-memory` changes from feature commits | still needed | 13 files differ from v0.13.0, and `git diff --stat 8b47350 HEAD -- .claude` lists them |
| UI items (T10, T11, T12), docs items (T9, T13) | not in my part | |

## Declined to judge
- Whether tests, typecheck or any pg suite pass at 0524516. I ran none of them.
- The webhook route, rate-limit ordering and the `touchBindingDelivery` call site (part 2).
- Migration 0047, the CI run, and all UI and docs.
- Live SSE refresh from the webhook route. The T8 report says it was not observed in a browser.

**Verdict: With fixes.** Important 1 should be fixed before release. Important 2 and the open ledger items are small.

Files reviewed (all under `~/Desktop/Projects/kanbanica/.claude/worktrees/agent-aace53dd4df6c53ff/`):
- `lib/mcp/server.ts`
- `lib/services/custom-field-service.ts`
- `lib/services/card-template-service.ts`
- `lib/services/card-template-service.pg.test.ts`
- `lib/services/epic-service.ts`
- `lib/services/task-service.ts`
- `lib/services/git-effects-service.ts`
- `lib/services/git-binding-service.ts`
- `lib/services/git-binding-service.pg.test.ts`
- `components/task/custom-field-editors.tsx`
- `components/task/create-task-modal.tsx`

Memory: saved `~/Desktop/Projects/kanbanica/.claude/agent-memory/anthology-reviewer/project-pg-test-gates-need-database-url.md`. It is git-ignored here, so the lead needs `git add -f` to commit it. No background commands are running.