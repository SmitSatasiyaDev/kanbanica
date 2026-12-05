# Pre-flight scan: Kanbanica 0.14.0 plan (Tasks 1 to 14)

Plan: `.superpowers/plans/2026-12-05-pm-features-0.14.md`. Method: `subagent-driven-development/references/preflight.md`. Read-only scan.

Grounding: `git show` / `git grep` on `feat/pm-agent-workflow` at `ef94d4d` (the branch moved while the scan ran: 0.13 Tasks 2 and 3 and `feat/pm-card-model` merged in; the base now has 40 MCP tools, migration 0046 is the newest, and 0.13 Tasks 4 and 6 are not merged yet). The final 0.13.0 plan (`.superpowers/plans/2026-12-05-pm-features-0.13.md`) was read for every 0.13 detail. The 0.14.0 architect saw only the 0.13.0 outline.

Counts: 3 High, 17 Medium, 22 Low. 42 findings. Every finding carries a recommended ruling and the cost if the ruling is wrong, as the owner rule for no-deferral requires.

---

## 1. Facts checked against the code

| Question | Result |
|---|---|
| `clientIpHeaderName()` | Exists, `lib/client-ip/header.ts`. Takes no argument and returns the header NAME (random per process, published by `server.mjs`). The handler must read `request.headers.get(clientIpHeaderName())`. Absent under `next dev`, tests, the worker, or `next start` without `server.mjs`; the plan's "skipped when absent" is right. |
| `consumeRateLimits` | Exists, `lib/rate-limit-db.ts`: `(checks: {key, limit, windowMs, cost?}[], now?) => Promise<{key, ok, retryAfter}[]>`. Throws on DB failure (caller picks open or closed). Rejected calls still count. Two checks with one key in one call throw, so the plan's separate IP and binding calls are right. |
| `encryptSecret` / `decryptSecret` | Exist, `lib/crypto.ts`, AES-256-GCM, key = SHA-256(`APP_SECRET`). `decryptSecret` throws on a wrong key or malformed text. |
| `requireWorkspaceAdminPage(workspaceId)` | Exists, `lib/page-guards.ts`, returns `{ userId, role }`. |
| `requireSpaceSettingsPage(workspaceId, spaceId)` | Exists, same file. `requireAdmin()` exists in `lib/authz.ts`. |
| `app/page-auth-guards.test.ts` | Exists. It has three lists: `CASES` (guard string per page), `METADATA_CASES`, and a "guards before any data read" list for space settings pages (`general`, `sprints`, `custom-fields`). The plan's "2 lines" per UI task covers only `CASES`. |
| `actorWorkspaceRole` | New. Closest existing: `actorCanUseWorkspace` in `lib/services/workspace-gate.ts` (boolean) and `getWorkspaceMembership` in `lib/permissions.ts` (ACTIVE rows only, returns role). |
| `CustomFieldConfig` | `{ options?: {id, label, color?}[]; min?: number; max?: number }`. No multi-person option. The plan's PERSON ruling is right. |
| `validateCustomFieldValue` | `(field: {type, config}, workspaceId, value) => Promise<{value} \| {error}>`. Messages: "Value must be text / a number / true or false / a single option id / a list of option ids / a valid date / a user id", "Value must be at least N / at most N", "Not a valid option for this field", "User is not an active workspace member", "Unsupported field type". `FIELD_VALUE_MESSAGE_PATTERN` matches all but "Unsupported field type" (generic, fine). DATE stores `new Date(v).toISOString()`, so `${day}T00:00:00.000Z` is stable. |
| Token scope column | `api_token.scope` text NOT NULL, no CHECK. `agent.scope` text NOT NULL default `'write'`, no CHECK. Stored values today: `read`, `write` only (action zod enum). `resolveApiToken` already maps anything not `write` to `read`. No migration needed. Sessions copy `actor.scope` into their `agent` row. |
| `setTaskStatus` order on the base (0.13 merged) | resolveTaskContext, `actorRequireEditAccess`, newStatus select (now reads `role`), unconditional `UPDATE task SET status_id` (`.returning`), then if changed: fromStatus select, `writeActivityLog`, watchers select, [waiting role: assignees select, `createNotifications(waiting_on_you, includeActorUser)`], watcher fan-out minus waiting ids, [CLOSED: `endWorkOnClose(actor)`], `revalidateTask`. The tail is actor-dependent (`actor.source`, `waitingActorName`, `actorDisplayName`, `actorAgentId`). |
| `createTask` / `createSubtask` | Ref lookup (outer) comes before assignee and tag checks in `createTask`, after them in `createSubtask`. Both land before the transaction. The plan's hook position ("after the tag check and the ref lookup") is valid for both. Tail uses `data.description` for mention notices, so the hook must replace the variable the tail reads. |
| Web `createTask` action | Spreads the raw client `data` into the service (`{...data, workspaceId, spaceId, listId}`); `createSubtask` action names fields one by one. |
| Existing tools | 40 on the base (33 + `list_tasks`, `list_tags`, `set_task_tags`, `link_tasks`, `unlink_tasks`, `add_external_link`, `remove_external_link`). After 0.13: 43. After 0.14: 49. |
| Migration | Newest is `0046_pm_card_model`. Runner `scripts/migrate.ts` applies all pending files in one transaction under one advisory lock; no `lock_timeout` unless a file sets it (0045 and 0046 do, 5s). |
| `docs/task-model.md` | Does not exist on any branch yet (0.12 Task 10 docs are pending). 0.12 UI components (`TaskTypeBadge`, Links rows) are also not on the base. |

---

## 2. Pair table (tasks that share a file or an interface)

| Pair | Produces / consumes | Finding |
|---|---|---|
| 1 and 2 | No shared file. Task 2 widens `Actor.scope`; Task 1 fixtures typed `"read" \| "write"` still compile. | Clean. |
| 1 and 3 | Task 1 produces `statusIdByRole`, event types `marked_duplicate` / `epic_changed`, and their `describeEvent` text. Task 3 consumes. Meta keys `target_title`, `target_number` agree between the text and Ruling 2. | Clean. |
| 1 and 4 | Task 1 ships `CustomFieldInput`, `ValidatedFieldValue`, `prepareCustomFieldValues` stub, `insertCustomFieldValues` final. Task 4 replaces the stub body only. `task-service-hooks.test.ts` mocks all three modules, so replacing stubs does not break it. | Clean. See PF-40 for the null-value gap. |
| 1 and 5 | `checkEpicForCreate` stub and error constants. Task 5 keeps signatures. `createTask` insert already carries `epicId`. | Clean. See PF-10 and PF-16. |
| 1 and 6 | `applyCardTemplate` stub, `TemplateCheckInput`, `TemplateMissing`, `CreateResult.missing`. Task 6 adds one select (Ruling 19a) and edits fixtures (including 0.13's `notify` tests, which the grep in Task 6 finds). | Clean for hooks; PF-17, PF-27, PF-35. |
| 1 and 7 | Task 1 adds `workspace.card_key_prefix`, `git_repository_link`, `github_webhooks_enabled`, `actorWorkspaceRole`. Task 7 consumes. | Clean. |
| 1 and 8 | Tables, `statusIdByRole`, `actor-access`. | Clean. |
| 2 and 9 | Both own `lib/mcp/server.ts` and `server.test.ts` (Task 2 first). Task 2's literal scope map and Task 9's new tools overlap. | PF-02, PF-19. |
| 2 and 8 | No shared file. | Clean. |
| 3 and 5 | `app/actions/task.ts` and `task-service.ts` in disjoint hunks. Task 5 refuses an archived epic using `task.isArchived`; Task 3 writes that flag. | Clean; PF-41 (import-block conflicts). |
| 3 and 8 | Both append to `task-service.ts` and `task-link-service.ts`. Plan serializes them (8 waits for 3). | Clean (ordering stated). PF-18 for the cycle in Task 3. |
| 3 and 9 | `markDuplicate`, `archiveTask`, `unarchiveTask`, `CANCELLED_STATUS_MISSING_ERROR` into SAFE_ERRORS. | Clean. |
| 4 and 6 | Task 6 needs custom field names and `defaultValue` and validates field scope. It does its own selects, so no hard dependency on Task 4. `ValidatedFieldValue` is from Task 1. | PF-17. |
| 4 and 9 | `coerce`, `FIELD_REQUIRED_CODE`, `INVALID_FIELD_VALUE_CODE`, `loadTaskCustomFields`, pattern. | Clean. |
| 5 and 6 | An epic-type card can have a template; `checkEpicForCreate` runs first. | Clean. |
| 5 and 9, 5 and 10 | `EpicRef`, `loadEpicProgress`, `searchEpicsAction`, `epicId` on `list_tasks` items. | PF-15, PF-10. |
| 6 and 9, 6 and 11 | `TemplateMissing`, `missing` JSON, `listCardTemplates`, `REQUIRED_FIELD_KEYS`, `headingTexts`. | PF-28. |
| 7 and 8 | `loadBindingForWebhook`, `claimDelivery`, `releaseDelivery`, `touchBindingDelivery`, `WebhookBinding`, `card-keys`. Names and shapes agree. | PF-05, PF-09. |
| 7 and 9 | Task 9 `get_task.key` needs `formatCardKey` (Task 7) and `workspace.card_key_prefix`. Order table lists only 2 to 6. | PF-13. |
| 7 and 10 | Task 10 `CardKeyChip` and the loader need the prefix and `formatCardKey`. Order table lists only 5. | PF-13. |
| 7 and 11, 7 and 12 | Server actions and `RepoBindingView`. 11 lists 7; 12 lists 7. | Clean. |
| 8 and 10 | Both touch task detail data? No: 8 touches `getTaskActivity`, 10 the detail panel. | Clean. |
| 8 and 13 | Docs consume the Ruling 9 table. | Clean. |
| 10 and 11 | `EpicPicker` produced by 10, consumed by 11 (11 lists 10). | Clean. |
| 11 and 12 | Both edit `app/page-auth-guards.test.ts` (`CASES`), and 11 owns the settings nav that links 12's page. | PF-41 (adjacent-line conflict). |
| 12 and 7 | `saveIntegrationSettingsAction({ github })`, `isGithubWebhooksEnabled`. | Clean. |
| 13 and 8, 9, 11, 12 | Docs read merged names. | PF-33, PF-34. |
| 14 and all | Release. | PF-20. |

---

## 3. Per-task self-consistency

| Task | Own text agrees with itself? | Notes |
|---|---|---|
| 1 | Yes, with two nits. | `git_webhook_delivery` has no `created_at`/`updated_at`, against the Global Constraint line "New tables have created_at/updated_at" (PF-30). The "is additive: no DROP, UPDATE or DELETE" test cannot be a substring scan, because generated FK clauses contain `ON DELETE` (PF-31). Hook order in the text matches the real code. |
| 2 | Mostly. | The literal "scope map matches Ruling 17" test and the six tools Task 9 adds (PF-19). `whoami` text says scope is read or write (PF-11). Ruling 17's map has 48 tools, 49 with `edit_task_description` (PF-02). |
| 3 | Mostly. | `markDuplicate` lives in `task-link-service.ts` but needs `setTaskStatus` from `task-service.ts`, which already imports `task-link-service` (PF-18). Retry claim "finishes a half-done call" is false for the comment step (PF-37). |
| 4 | Mostly. | Field lookup "id exact match first, else slug" implies a second select on the web "not found" path; the web action passes ids only, so `coerce: false` should be id-only to keep select order (PF-40). Web `set` with `null` on a required field says "X is required"; Ruling 4 routes null to the delete path ("X is required and cannot be cleared"); "web text unchanged" needs one line saying which path the web takes. |
| 5 | Mostly. | `applyEpicChange` after other writes gives partial updates (PF-16). Epic visibility filter does not say `effectiveTaskSpaceId` (PF-10). `epicMembers` unbounded (PF-15). `none` filter (PF-39). |
| 6 | Mostly. | Section rule restated instead of reusing 0.13's pure module (PF-12). Archived or deleted required custom field (PF-17). Template body node types (PF-27). Web wrapper type widening unowned (PF-35). |
| 7 | Mostly. | Rotation with an unreadable current secret (PF-09). Non-web actors (PF-25). No audit (PF-24). 20-binding cap race, see PF-36. |
| 8 | Several gaps. | PF-03, PF-04, PF-05, PF-06, PF-07, PF-08, PF-14, PF-21 to PF-26. Ruling 12 says MCP `list_notifications` uses the system author; that tool returns no actor fields, so nothing changes there. `notification-service.ts` needs no edit for this. |
| 9 | Mostly. | `update_task` row (PF-01), missing dependency (PF-13), `missing` JSON against the fixed-text rule (PF-28), `create_task.customFields` null values (PF-40). |
| 10 | Yes. | Missing dependency on 7 (PF-13); `EpicRef` imported from a db-importing service file (PF-41). |
| 11 | Yes. | Create modal needs web action types that nobody owns (PF-35). Third list in `page-auth-guards.test.ts` (PF-41). |
| 12 | Yes. | Same test-file collision with 11 (PF-41). |
| 13 | Several omissions. | PF-33, PF-34. `docs/task-model.md` may not exist at build time (PF-20). |
| 14 | Contradicts the stated build base. | PF-20, PF-22. |

---

## 4. Findings

Format: severity, tasks, failure, recommended ruling, cost if the ruling is wrong.

### High

**PF-01. `update_task` signature carries `descriptionAppend` and `descriptionSection` (known issue).** Tasks 9, 13. Plan lines 28, 1434 and 1439 take the 0.13.0 outline's D4. Final 0.13.0 (Ruling 9) puts partial edits in a separate non-idempotent tool `edit_task_description`, and leaves `update_task` unchanged except one appended sentence. As written, Task 9 would add two parameters 0.13 deliberately kept off `update_task`, and its `idempotentHint: true` would become false for every call.
Ruling: the 0.14 `update_task` row is the 0.13 shape plus only `epicId`. Delete `descriptionAppend` and `descriptionSection` from line 1434 and rewrite line 1439 to "`notify` is the 0.13.0 shape (with its `.describe` text); `edit_task_description` is 0.13.0's description tool". Task 9 Step 3 "Nothing to update" check covers `epicId` and not the dropped fields. Task 9 appends the epic sentence after 0.13's `update_task` description (which already ends with the pointer to `edit_task_description`).
Cost if wrong: a duplicate partial-edit surface that bypasses the row lock; a failing 0.13 test (`edit_task_description is not marked idempotent` is unaffected, but `update_task` shape tests break).

**PF-02. Tool count and scope map (known issue).** Tasks 2, 9, 13, 14. 0.13.0 ends at 43 tools (adds `whoami`, `update_comment`, `edit_task_description`), so 0.14.0 is 49. The plan says "expected 42 → 48" (line 45), "40 MCP tools" and "expected 42 tools" (lines 27 and 28), and "Mapping (48 tools)" (line 297). The map already has `whoami` (read) and `update_comment` (comment) but lacks `edit_task_description`. `ToolDef.minScope` is required, so Task 2 fails typecheck on the base until it is mapped.
Ruling: `edit_task_description` = `tasks` (it edits a task; not idempotent, so not read). Count: base N = 43, 0.14 = N + 6 = 49. Replace the literal counts with "read from the base's `tool count is N` test", as Ruling 1 already says for the base. Update the Ruling 17 heading to 49 tools, the `tasks` list to 20 entries, and docs text "N + 6".
Cost if wrong: Task 2 red on the first test run; a tool with no tier.

**PF-03. Task 8's `commitStatusChange` extraction is underspecified against the real 0.13 `setTaskStatus`.** Task 8. Ruling 12 says the tail (write status, log, notify watchers, refresh) moves to `commitStatusChange(ctx, newStatus, writer)`, "shared by `setTaskStatus` (web and agent writer) and `applySystemStatusChange`". On the base the tail also holds the 0.13 `waiting_on_you` block (assignee select, `includeActorUser`, `waitingActorName`), a watcher fan-out that excludes `waitingIds`, and `endWorkOnClose(actor)`. All of them read the `Actor`. The type of `writer` for web and agent callers is never defined (`SystemWriter` is system only). A careless extraction either changes web select order (the plan asserts it is unchanged) or drops the waiting exclusion, so a watcher who is also an assignee gets two notices.
Ruling: keep `setTaskStatus` as is, with the waiting block and `endWorkOnClose` in place. Extract only a small helper with an explicit parameter object: `{ taskId, workspaceId, title, fromStatusId, newStatus, actorId, actorAgentId?, actorName, meta, excludeRecipients }` that does fromStatus select, `writeActivityLog`, watchers select, fan-out. `setTaskStatus` calls it after its own waiting block; `applySystemStatusChange` calls it with the system writer. The select order test is written against the 0.13 order (note the extra assignee select when the role is `waiting_on_owner`). If the extraction proves invasive, duplicate the 25 lines in `applySystemStatusChange`: the system path has no waiting block and no claim hook, so a fork is acceptable.
Cost if wrong: web status moves, the hottest write path, change behavior; or a double notification regression of 0.13 Review Focus 5.

### Medium

**PF-04. Replay protection keys on an unauthenticated header, and nothing orders events.** Task 8, Rulings 9 and 10, Review Focus 1. The HMAC covers only the body. `X-GitHub-Delivery` is not signed, so anyone holding one captured signed body can replay it with a fresh delivery id and pass the claim. Separately, GitHub delivers concurrently and retries, so `opened` can be applied after `closed` and `merged`. Ruling 11 updates a link row "when the title or state differs", with no check that the incoming state is newer, so a late `opened` regresses a merged PR to open. No later event follows a merge, so the wrong state stays.
Ruling: (1) make the idempotency key `sha256(rawBody)` hex in addition to the delivery id: the claim row stores `body_sha256` and a repeat of the same body under any delivery id answers `duplicate`. GitHub redeliveries carry the same body, so this keeps their no-op behavior. Add the column in 0047 (not yet generated). (2) For PR events compare payload `pull_request.updated_at` with the stored link's provider timestamp: add `provider_updated_at timestamptz` to `task_external_link` in 0047, or never move a link from `merged`/`closed` to `open`/`draft` unless the action is `reopened`. The second option needs no column and is enough.
Cost if wrong: permanently wrong PR state on cards after a retry race; replay of an old body inside the 7-day window.

**PF-05. Claim-before-apply is not crash-safe.** Tasks 7, 8, 1 (schema). Ruling 5 claims the delivery, applies, and deletes the claim on a thrown error. A process crash, a deploy restart, or a failing `releaseDelivery` (database down) leaves the claim in place. A GitHub redelivery then answers `duplicate`, so the event is lost for good.
Ruling: add `completed_at timestamptz` (null until applied) to `git_webhook_delivery`. `claimDelivery` returns true when the row is new, or when the row exists with `completed_at is null` and `received_at` older than 2 minutes (a stale lease); it then updates `received_at`. `touchBindingDelivery` after apply also sets `completed_at`. The prune job deletes by `received_at` as planned.
Cost if wrong: one lost webhook per crash; no alarm.

**PF-06. `create` events use `repository.pushed_at` as the event time.** Task 8, Ruling 10. A `create` payload has no event timestamp. `pushed_at` is the last push to any branch. A branch made in the GitHub UI or API in a quiet repository (nothing pushed for 7 days) reads as `stale` and is silently ignored, so the first-git-signal auto-status and the branch link never fire. Missing `pushed_at` also counts as stale.
Ruling: no stale rule for `create`; rely on the delivery claim plus body hash (PF-04), which holds for 8 days, and make the branch effect idempotent as planned. If a bound is wanted, use 30 days for the claim retention of `create` rows only. Keep the 7-day rule for `pull_request`, where `updated_at` is the event time. Update the Ruling 10 text, the `github-events.test.ts` cases ("create with pushed_at as epoch seconds" becomes "create is never stale") and the prune window note.
Cost if wrong: the branch feature fails on quiet repositories with no error.

**PF-07. The per-IP limiter counts all traffic, including legitimate GitHub deliveries.** Task 8, Rulings 9 and 13. The bucket `github-webhook:ip:<ip>` (1200/min) is consumed before verification by every request, and rejected calls count. GitHub delivers from a small set of addresses shared by every workspace on the instance. If the proxy chain is not resolved to a client IP, every client shares the proxy's address and any unauthenticated flood of 1200 requests a minute makes all GitHub deliveries return 429, which GitHub does not retry.
Ruling: count the per-IP bucket only for requests that fail before or at verification (unknown binding, bad signature, bad content type, malformed header), i.e. consume it in the failure branches, and check `ok` at the top by a read, not a write. Keep 1200 for failures per minute. Keep fail-open. Keep the per-binding bucket as planned.
Cost if wrong: the receiver can be silenced by anyone who can reach it.

**PF-08. Auto-status moves read the state, decide, then write unconditionally.** Task 8, Rulings 11 and 12. `setTaskStatus` runs `UPDATE task SET status_id = ?` with no condition on the current status, and `applySystemStatusChange` shares that tail. Between the "only from" check in `git-effects-service` and the write, a person can move the card to Done or Cancelled, and the webhook then moves it back to In Review. Two webhook events for one card (branch `create` and PR `opened` arrive within a second) race the same way: last write wins whatever the rule.
Ruling: `applySystemStatusChange` runs in one transaction: `SELECT status_id, is_archived FROM task WHERE id = ? AND workspace_id = ? AND deleted_at IS NULL FOR UPDATE`, re-evaluates the allowed-from set (passed in as a list of status ids or roles), and updates only if it still holds. Return `{ changed: false }` otherwise. Log and notify after commit.
Cost if wrong: a webhook reopens a card a person just closed.

**PF-09. Secret rotation when the current ciphertext is unreadable.** Task 7, Ruling 6. After an `APP_SECRET` change the documented fix is "Regenerate secret". Regenerate moves the current (unreadable) ciphertext into `previous_secret_encrypted` for 24 hours. The test "an undecryptable secret reads unreadable" does not say whether an unreadable previous secret makes the whole binding unreadable. If it does, the route stays 503 for 24 hours after the fix, or until "Stop accepting the old secret".
Ruling: `loadBindingForWebhook` is "unreadable" only when the current secret fails. A failing previous secret is dropped silently. `regenerateWebhookSecret` does not store a current secret that fails to decrypt as previous: it clears previous instead. `listRepoBindings.secretReadable` reflects the current secret only. Add a test for each.
Cost if wrong: the one documented recovery path does not recover for a day.

**PF-10. Epic visibility must use the effective project, not `task.spaceId`.** Task 5. `lib/services/task-context.ts` says comparing `task.spaceId` alone "trusts a stale value on tasks moved to a list in another project". Plan Ruling 18 says readers apply "the accessible-space filter" for `loadEpicSummaries`, `loadEpicProgress`, `searchEpics` and member listing, without naming the column. A filter on `task.spaceId` shows an epic's number and title to someone who can open only the old project, and hides it from someone who can open the new one. Subtasks and old rows can have a null `task.spaceId`.
Ruling: every Task 5 reader joins `list` (left) and filters on `effectiveTaskSpaceId` (exported from `task-context.ts`). Permission for member and epic checks goes through `resolveTaskContext(id, actor)`. Add the test "an epic moved to a private project is hidden from a viewer of the old project".
Cost if wrong: a title leak across projects.

**PF-11. `whoami` still says scope is `read` or `write`.** Tasks 2, 9. 0.13 Task 6 defines `whoami` with `scope: "read" | "write"` and a description "scope is read or write". With the ladder, `actor.scope` can be `comment` or `tasks`. Task 2 widens `Actor.scope` but does not list `whoami`, its description, its test, or `docs/mcp.md` §16.
Ruling: Task 2 owns the `whoami` change (it is a `server.ts` edit already in Task 2): the output type is `TokenScope`, the description says "scope is read, comment, tasks or write", the test covers a `tasks` token. Task 13 updates the docs text.
Cost if wrong: a model sees a scope string its own description does not explain.

**PF-12. Template section rule duplicates 0.13's, and the plan misquotes it.** Task 6. Ruling 16 defines a section as "blocks after the first heading whose text equals the name (trimmed, case-insensitive)... This is the 0.13.0 D4 rule", and `lib/card-templates.ts` adds `sectionText`/`headingTexts`. Final 0.13.0 (Ruling 9) has a pure module `lib/description-sections.ts` with a stricter rule: key strips leading `#` and spaces, collapses whitespace, lowercases; only top-level blocks count; headings inside lists or quotes never start a section; heading text joins text nodes and mention labels. Two implementations will disagree on edge cases (a quoted "Steps" heading), so a template can be satisfied by an agent in one place and refused in another.
Ruling: `lib/card-templates.ts` imports `headingKey`, `headingText` and the section finder from `lib/description-sections.ts` (pure, already client-safe) and adds only the "whitespace-collapsed text of a section" and the "equals the template's own text" comparison. Task 6 lists `lib/description-sections.ts` as a consumed interface. Heading texts offered by the template editor come from the same function.
Cost if wrong: two section parsers; a required section satisfied by text that `edit_task_description` would not recognize.

**PF-13. Missing dependencies: Task 9 and Task 10 need Task 7.** Order table lines 496 and 497. Task 9 `get_task.key` uses `formatCardKey` and `workspace.card_key_prefix` (Task 7's `lib/git/card-keys.ts`). Task 10's `CardKeyChip` and List loader need the same. The table says Task 9 depends on 2 to 6 and Task 10 on 5.
Ruling: Task 9 depends on 2 to 7; Task 10 on 5 and 7. Task 7 moves earlier in the dispatch order, before 9 and 10.
Cost if wrong: Task 9 or 10 is dispatched against an absent module and blocks.

**PF-14. System author display: callers outside Task 8's file list.** Task 8. Ruling 12 changes `authorDisplay` to take a user id. Callers on the base: `app/actions/space-activity.ts:239`, `app/actions/workspace-overview.ts:789`, `app/actions/task.ts:1036` (listed), `app/api/me/notifications/route.ts:198` (listed), `components/common/author-name.tsx`, `components/notifications/notification-author.tsx`, `components/task/task-activity-feed.tsx` (two renders and the filter), `lib/services/agents-overview.ts:175`, `lib/mcp/server.ts:382`. Also `app/api/me/notification-actors/route.ts` inner-joins `user` on `notification.actor_id`, so GitHub never appears in the Inbox actor filter. Left joins to `user` return null for `system:github`, so unlisted callers render "Deleted User" for GitHub rows (Project activity, Workspace Overview, notifications).
Ruling: Task 8 owns all of those files; the row-mapping layer (`activity` rows in `space-activity.ts`, `workspace-overview.ts`, `task.ts`) passes `userId` into `authorDisplay`; the notification-actors route left-joins and shows GitHub as a fixed entry or leaves it out on purpose (state which). Add one test per reader file listed, or one shared test for `authorDisplay`, plus a source-level test that no reader calls `authorDisplay` without `userId`.
Cost if wrong: "Deleted User" shown for GitHub moves in three feeds.

**PF-15. Epic member list is unbounded.** Task 5, Ruling 18, Ruling 19b. `loadTaskDetail` returns `epicMembers: EpicMember[]` for every live member in visible projects. An epic with thousands of cards makes the detail request and payload unbounded. `epicProgress` counts are fine.
Ruling: members are capped at 200 in the detail payload, ordered by status type then `seq_number`, with `totalMembers` from the count query and a "Showing 200 of N" line in `EpicTasks`. Full paging is `list_tasks({ epicId })` for MCP; for the web add nothing now. Test the cap.
Cost if wrong: slow epic pages for big epics.

**PF-16. `updateTask` applies the epic change after its other writes.** Task 5. Plan: "handled after the existing writes by `applyEpicChange`". An MCP `update_task({ title, epicId: "missing" })` saves the title, then returns "Epic not found". The caller sees an error for a call that partly succeeded; the web quick edit shows the same.
Ruling: resolve and validate the epic (`applyEpicChange` split into `checkEpicChange` and `writeEpicChange`) before the first write; write the membership last. The type-change guard already runs before any write; keep that.
Cost if wrong: confusing partial updates, mostly for agents.

**PF-17. A required custom field that is archived or deleted blocks creation forever.** Task 6. A template's `customField:<id>` requirement is checked at create as "no non-null value given and no non-null `defaultValue`". If the field is later archived, setting it fails ("This field is archived"); if deleted, the id points at nothing and the missing entry has no name. With `enforce` on, every create of that type is refused.
Ruling: `applyCardTemplate` ignores a requirement whose field is missing, archived, or no longer applicable (list-scoped or another project). `listCardTemplates` marks such entries `stale: true` so the editor shows them struck out. Test both.
Cost if wrong: one archived field halts all card creation of a type.

**PF-18. `markDuplicate` in `task-link-service.ts` creates an import cycle.** Task 3. `task-service.ts` imports `loadTaskLinks` from `task-link-service.ts` (value import). `task-link-service.ts` imports only a type from `task-service.ts`. `markDuplicate` needs `setTaskStatus` (value) and `createComment`, so the two files import each other at runtime. ESM tolerates it for function declarations, but vitest module mocks in the existing `task-service-write.test.ts` and `task-link-service.test.ts` suites behave differently depending on load order.
Ruling: put `markDuplicate` and `CANCELLED_STATUS_MISSING_ERROR` in a new `lib/services/duplicate-service.ts` that imports from both; Task 3's Files list changes; the interface name stays. The outline put it in `task-link-service.ts` but the plan owns the choice.
Cost if wrong: load-order failures in tests, hard to diagnose.

**PF-19. Task 2's literal scope map and Task 9's tools.** Tasks 2, 9. Task 2 Step 1 has "the scope map matches Ruling 17 (a literal map of name → scope)". Ruling 17 lists 48 tools. Six of them do not exist until Task 9. A strict equality test fails on Task 2's branch; a subset test hides drift.
Ruling: Task 2's literal map covers the 43 tools on the base (including `edit_task_description`). Task 9 extends the same map with the six new tools and its test asserts the full 49. The invariant `readOnly ⇔ minScope === "read"` runs on whatever is registered.
Cost if wrong: Task 2 red or vacuous.

**PF-20. Build base, Ruling 1 and Task 14 Step 1 (known issue), plus base readiness.** Tasks 1, 13, 14. Ruling 1 says "Branch `feat/pm-integrations` from `main` after `v0.13.0` is tagged". The stated base is `feat/pm-agent-workflow` (0.13.0, not tagged). Migration 0047 stays next since 0.13 adds none (verified: `db/migrations` on the base ends at 0046; 0.13 plan Task 9 Step 1 asserts no new file). The base also lacks `docs/task-model.md` and the 0.12 UI components until 0.12 Tasks 7 to 10 merge, which Tasks 10, 11 and 13 assume ("rows like the 0.12.0 Links rows", `TaskTypeBadge`).
Ruling: branch `feat/pm-integrations` from `feat/pm-agent-workflow`. Task 14 Step 1 becomes: "when `v0.13.0` is tagged, rebase onto `main`; confirm `package.json` reads 0.13.0 and the newest migration is 0046". Tasks 10, 11 and 13 start only after 0.12 Tasks 7 to 10 are merged into the base; record that as a precondition in the order table. Task 13 creates `docs/task-model.md` if 0.12 has not (state which).
Cost if wrong: Task 14 blocks on a tag that does not exist; UI tasks import components that are absent.

### Low

**PF-21. `notify` shape (known issue).** Task 9. 0.13's `notify: false` silences every create notification (`task_created`, `task_assigned`, `mention_description`), and its `.describe` text and the `create_task` sentence were fixed by 0.13 Task 6. 0.14 lists `notify: z.boolean().optional()` bare. Ruling: Task 9 appends its sentences to 0.13's descriptions and keeps 0.13's `notify` field verbatim; it replaces nothing. Cost: a lost description or a second `notify` definition.

**PF-22. Attribution line (known issue).** Global Constraints line 447 and every task's commit step. Ruling: commits carry only the git author, no attribution line, for this build. Replace "Commits end with the session's attribution line" with "Commits carry the git author only". Cost: none beyond a rewrite of one commit message.

**PF-23. Body is read before the binding is looked up.** Task 8, Ruling 9 order (step 4 before step 6). An unauthenticated request with any UUID makes the server buffer up to 2 MiB before it learns the binding does not exist. Ruling: keep the `content-length` check at 4, but load the binding (step 6) before reading the body stream; the body read and its count follow. Cost: avoidable memory use under flood.

**PF-24. No audit trail for secret changes.** Task 7. Token and agent actions call `audit()` for create, rotate and revoke (`app/actions/agent.ts`, `api-token.ts`). Connect, regenerate, revoke-previous and remove of a webhook secret write nothing. Ruling: `audit({ action: "github.binding.*", actorId, entityId: bindingId, metadata: { repo } })` in the action layer for the four writes; never the secret. Cost: no record of who connected or rotated.

**PF-25. Binding writes accept non-web actors.** Task 7. `actorWorkspaceRole` returns the role for a personal MCP token of an admin. No MCP tool calls these functions today, so it is unreachable, but the functions return a plaintext secret. Ruling: every write in `git-binding-service.ts` refuses `actor.source !== "web"` with `"Forbidden"`, as card template writes do. Cost: a future tool leaks a secret.

**PF-26. System-writer functions take `workspaceId` from the caller.** Task 8. `applySystemStatusChange` and `upsertExternalLinkRow` receive `workspaceId` as an argument and live outside `git-effects-service.ts`, whose queries the plan says all filter on `binding.workspaceId`. Ruling: both functions add `workspace_id = ?` to their task selects and updates, so a wrong id affects nothing. Test it. Cost: a future caller crosses a workspace.

**PF-27. Template bodies may hold mention and file nodes.** Task 6. `validateTiptapDoc(body, { mode: "description" })` allows `mention`, `noteImage` and `noteFile` with arbitrary ids and file keys. Every create copies the body; the post-create tail then sends `mention_description` to any user id (`createNotifications` does not check workspace membership), and `noteImage` points at attachments of other tasks. The editor UI cannot make these nodes (no `taskId`, `workspaceId`, `imageUpload`), but a crafted action call can. Ruling: `saveCardTemplate` rejects `mention`, `noteImage` and `noteFile` nodes with `"The template body is not valid."`. The `createTask` hook replaces `data.description` (the variable the mention tail reads), not a local copy. Cost: notice spam and cross-task file references from a project admin.

**PF-28. `missing` JSON against the fixed-text rule; content notice gaps.** Task 9. Global Constraints: MCP error text comes only from fixed strings. The `TEMPLATE_REQUIREMENTS` result is JSON holding admin-written section names and custom field names. It is data, as the outline said, but the rule should say so. `CONTENT_NOTICE` adds `customFields[].value` and `epic.title` only; `list_card_templates` (name, body, sections) and `list_custom_fields` (names, descriptions, option labels) return admin-written text with no notice. Ruling: add one line to Global Constraints ("the `missing` list is data"); add a `notice` field to both list tools; cap section and field names at 200 characters (already true for sections). Cost: injection surface in two read tools.

**PF-29. `add_comment` images versus `upload_attachment` tier.** Task 2. `add_comment` accepts up to five images (stored attachments) and sits in `comment`; `upload_attachment` sits in `tasks`, and the `comment` help text does not mention files. Ruling: accept: comment images are part of commenting; say so in the `comment` help ("including screenshots on its comments") and in `docs/permission-model.md`. Cost: a `comment` token can store files, up to the existing upload limit.

**PF-30. `git_webhook_delivery` has no `created_at`/`updated_at`.** Task 1. CLAUDE.md says all tables have both; the plan's Global Constraints repeat it, then Task 1 gives this table only `received_at`. Ruling: exempt it in the CLAUDE.md block ("a delivery log keyed by received_at"), or add `created_at` equal to `received_at`. Exempt is cheaper. Cost: none beyond the written exception.

**PF-31. Migration test and lock order.** Task 1. (a) "`is additive`: no DROP, UPDATE or DELETE" cannot be a substring check: `ON DELETE cascade` and `ON DELETE set null` are in the generated SQL. Write it as "no statement begins with DROP, UPDATE, DELETE, TRUNCATE". (b) Ruling 21 keeps `task` first, so `ACCESS EXCLUSIVE` on `task` lasts the whole file, as 0045/0046 (preflight F9) accepted. The app takes the `workspace` row lock before touching `task` rows (`requireTaskCapacity`), the migration the reverse; a concurrent create can deadlock with it (lock_timeout 5s, deadlock timeout 1s resolves it). Ruling: keep the order for the precedent; the upgrade note says "run with the app stopped". Cost: a failed migration on a busy instance, retried.

**PF-32. Refresh and session-first rules.** Tasks 7, 8, 13. `touchBindingDelivery` writes `last_delivery_at` on every verified delivery with no `refreshWorkspace`, against CLAUDE.md's rule for every mutation; calling it per delivery would broadcast to the workspace on every ignored event. CLAUDE.md "All API routes check session first" has an exception the plan never states: this route authenticates by HMAC. Ruling: state `last_delivery_at` as telemetry exempt from refresh (like `api_token.last_used_at`), and add the HMAC route as a named exception in the CLAUDE.md block. Cost: a reviewer flags either as a rule break.

**PF-33. Docs and config omissions.** Tasks 7, 13. Not listed: `.env.example`, the `DEPLOYMENT.md` env table (it lists `ALLOW_PASSWORD_SIGNUP`), `SETUP.md`, and the CLAUDE.md "MCP Server & API Tokens" bullets ("read-scope tokens are refused", token scopes), which the ladder makes stale; also `docs/trash.md` (a trashed epic reads as no epic) and the CLAUDE.md "Account Deletion" note that `git_repository_link.created_by` and `task_template.created_by` are plain text, safe when orphaned. `DEPLOYMENT.md` should also say webhooks need a public `APP_URL` and a proxy that passes POST bodies up to 2 MiB. Ruling: Task 7 adds `GITHUB_WEBHOOKS_ENABLED` to `.env.example` and the `DEPLOYMENT.md` table; Task 13 edits the rest. Cost: stale docs.

**PF-34. Who applies the CLAUDE.md block, and the project map.** Task 13. The 0.14 plan says the docs-writer applies the block ("0.11.0 ruling"); 0.13 Task 8 says the lead applies it; the reviewer rule says the writer does not edit the map. Ruling: follow 0.13: the docs-writer puts the block in its report, the lead applies it after merge. The report also carries map lines for `reference-project-map.md`: `lib/services/epic-service.ts`, `card-template-service.ts`, `custom-field-service.ts`, `git-binding-service.ts`, `git-effects-service.ts`, `lib/git/*`, `lib/token-scopes.ts`, the webhook route, and the cleanup duty "new MCP tool declares `minScope`". Cost: merge friction on CLAUDE.md.

**PF-35. Web action types for `epicId` and `customFields` have no owner.** Tasks 6, 11. The web `createTask` action's `data` type has no `epicId` or `customFields`. At runtime the spread passes them to the service, but the create modal (Task 11) will not typecheck without the type. The `createSubtask` action names fields one by one and would drop `customFields`. Task 6 owns the wrapper for "message mapping only". Ruling: Task 6 owns widening both wrapper types (`epicId`, `customFields`; `createSubtask` also names `customFields`). Cost: Task 11 blocked on a typecheck error.

**PF-36. Repository rename and the 20-binding race.** Tasks 7, 8. A GitHub repository rename keeps its webhooks, but payload `repository.full_name` changes, so step 12 returns 422 until the admin reconnects, and the failure shows only in GitHub's delivery log. Separately, the 20-binding cap is a count-then-insert, so two parallel connects can make 21. Ruling: keep 422 and add the rename case to Troubleshooting, plus a line in the Integrations UI "Repository renamed? Remove and connect it again". Take the workspace row lock (`FOR UPDATE`) in `connectRepository` before the count. Cost: confusion on rename; 21 repositories in a rare race.

**PF-37. `mark_duplicate` edges.** Task 3. (a) Default four-status lists have no `cancelled` role, so the tool always answers the "no Cancelled status" error until an admin adds one; say so in the tool description's failure note and the user guide. (b) If the comment step fails after the status change, a retry changes nothing and never posts it; say so in Ruling 2 ("the comment is best effort"). (c) Moving to a CLOSED status sends `task_completed` "X completed ..." to watchers for a cancelled duplicate; accept and note. Cost: user confusion.

**PF-38. GitHub payload edge cases.** Task 8. (a) Closing keywords apply to any merge; GitHub itself closes issues only on merges into the default branch. Merge into `staging` with "Fixes KAN-3" moves the card to Done. Ruling: require `base.ref` equals `repository.default_branch` for the Done move. (b) Branch link URL is built as `tree/${branch}`: a branch with `#`, `?` or `%` yields a truncated or wrong URL, and the fallback match "by `task_id` + `url`" then misses; encode each path segment with `encodeURIComponent` and keep `external_id` raw. (c) Fork PRs: `head.ref` lives in the fork, so the branch link points at a branch that does not exist in the base repository; skip the branch link when `head.repo.full_name` differs from the base repository. Cost: early Done moves; dead links.

**PF-39. Epic details.** Task 5. (a) The `none` filter on `list_tasks` and the web facet matches `epic_id IS NULL`, but readers show "no epic" for an epic that is trashed, not an epic, or hidden; a card pointing at a trashed epic is in neither "none" nor any epic. Ruling: `none` = null OR the epic row is not live-and-visible (a NOT EXISTS subquery). (b) `duplicateTask` keeps `epic_id` without the View check Ruling 18 requires; copy only when the actor can view the epic's project, else null. (c) `searchEpics` should reuse `matchesTaskTextSearch` (`task-service.ts`) for LIKE escaping. Cost: odd filters; a copy joined to an epic the copier cannot see.

**PF-40. Custom field details.** Tasks 4, 9. (a) `customFieldValueField` allows `null` inside `create_task.customFields`; null has no meaning at create and `prepareCustomFieldValues` is not told. Ruling: null at create is skipped. (b) Enforcement can be dodged by creating a plain card and then `update_task { type: "bug" }`; enforcement is create-time only. Ruling: say so in Ruling 16 and the docs. (c) `coerce: false` (web) resolves by id only with the same single select as today, so `custom-field-scope.test.ts` stays unchanged; the slug path (one more select) runs only for `coerce: true`. (d) Write `changed` with `INSERT ... ON CONFLICT DO UPDATE ... WHERE value IS DISTINCT FROM excluded.value RETURNING` instead of select-then-upsert, to avoid a race on the activity row. Cost: surprise semantics.

**PF-41. Hot files and import placement.** All. Five tasks edit `app/actions/task.ts` (3, 5, 6, 8, and 1 for none) and import blocks will collide though hunks are disjoint; Tasks 11 and 12 both append to `CASES` in `app/page-auth-guards.test.ts`; the "guard before any data read" list needs the card-templates page (it reads data right after the guard). Client components import types from db-importing service files (`EpicRef`, `RepoBindingView`, `CardTemplateView`, `TemplateMissing`). Ruling: merge in task order as the plan says; each rebases and re-runs typecheck. Put the shared client-facing types in pure files (`lib/epics.ts`, `lib/card-templates.ts`, `lib/git/binding-types.ts`) and import them with `import type`. Add the card-templates page to the third list. Cost: churn at merge.

**PF-42. Log content.** Task 8, Ruling 14. The line `binding=<id> delivery=<id> event=<name>` must not print header values that failed the step-10 regex (a client can send any printable text). Also never log a caught error object from the apply path (Drizzle errors can echo parameters); log `error.name` only, as `lib/mcp/server.ts` does. Ruling: log `-` for unvalidated values and `error.name` for failures; the existing spy test also asserts that. Cost: log injection and parameter leaks.

---

## 5. What is fine (checked, no finding)

- HMAC over raw bytes, fixed 32-byte `timingSafeEqual` after a length and hex check, current then previous secret. Parse after verify. Header regex `sha256=` + 64 hex.
- Stale window 7 days against purge 8 days holds for `pull_request` events when event time is not after receipt time.
- Per-binding limiter counts only verified requests, fails closed with 503; per-IP skipped when no IP header, fails open on limiter error; both use separate `consumeRateLimits` calls (one key per call).
- Per-workspace isolation: claim keyed `(repo_link_id, delivery_id)`, matching by `binding.workspaceId`, `notDeleted()`, repository equality check.
- Secrets: `encryptSecret`, shown once, summaries are booleans, never logged (test planned).
- Switch resolution DB → `.env` → off matches the `password_signup_enabled` pattern; `getRow` is request-scoped `cache()` and a route handler reads it fresh.
- `requireTaskCapacity` stays first in the create transactions; the new hooks run before the transaction and value inserts after the gate.
- Select-order exceptions in Ruling 19 match the real code (one template select before the transaction; epic and custom field selects only when their input is present).
- `0047` is next; `SET LOCAL lock_timeout` as the first statement matches 0045 and 0046; the file only adds.
- Existing `read` and `write` token rows keep meaning; unknown values fall to `read`; rollback to 0.13 reads `comment`/`tasks` rows as `read` (fail closed).
- UI primitives named in the plan all exist (`switch`, `checkbox`, `progress`, `popover`, `dialog`, `badge`, `tooltip`, `input`); `CustomFieldEditor` and `TaskDescriptionEditor` exist (inline images and mentions are off without `taskId`/`workspaceId`).
- No `proxy.ts` or `middleware.ts` on the base that could intercept the webhook route.
