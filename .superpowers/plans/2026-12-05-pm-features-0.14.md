# Kanbanica 0.14.0: PM Integrations (features 11 to 16) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use anthology-superpowers:subagent-driven-development (recommended) or anthology-superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship 0.14.0. It adds mark-as-duplicate and archive over MCP, custom field writes over MCP, GitHub auto-link and auto-status, per-type card templates with required fields, a four-level token scope ladder, and epics as parents.

**Architecture:**
- Every new rule lives in `lib/services/*` and takes an `Actor`. MCP tools and web actions are thin wrappers.
- Migration `0047_pm_integrations` adds:
  - `task.epic_id`
  - `workspace.card_key_prefix`
  - one nullable switch column
  - three tables: `git_repository_link`, `git_webhook_delivery` and `task_template`
- The GitHub webhook is verified, de-duplicated and applied inside its Node route handler, so `refreshWorkspace` runs in the app process. Webhook writes go through a narrow system writer that is scoped to the binding's workspace.
- Token scopes become a ladder (`read < comment < tasks < write`). `define` in `lib/mcp/server.ts` enforces it in one place, through a required `minScope` on every tool.

**Tech Stack:** Next.js 16 App Router (Node runtime routes), TypeScript, Drizzle ORM 0.45 + PostgreSQL, Vitest, `@modelcontextprotocol/sdk` 1.x, zod 4, pg-boss, `node:crypto` (`createHmac`, `timingSafeEqual`, `randomBytes`), daisyUI tokens + `components/ui/` primitives, `@phosphor-icons/react`.

**Spec:**
- `.superpowers/plans/2026-12-05-pm-features.md`: top section (features table and template), "Design decisions", "Global Constraints", "## Outline: 0.14.0" (E11 to E16) and "## Preflight rulings". This plan overrides E13 on processing (Ruling 5) and E13 on the switch column (Ruling 7).
- `.superpowers/sdd/2026-12-05-pm-features/preflight.md`: F12 (`external_id`, lowercased owner/repo and sha) and F25 (epic membership arrives here).
- `CLAUDE.md`, `docs/mcp.md`, `docs/agents.md`, `docs/integrations.md`, `docs/permission-model.md`, `docs/task-model.md` (from 0.12.0).

0.14.0 builds on:
- 0.10.0: named agents and `actor-access` wrappers.
- 0.11.0: sessions, `task_agent_assignee`, working-now.
- 0.12.0 (contract = that plan's text plus the T1 to T5 reports): `task.type`, `external_ref`, `task_link`, `task_external_link.external_id` (lowercased owner/repo and sha, branch keeps its case), status roles, `landingStatusId` / `doneStatusId`, `list_tasks`, `tag-service`, `task-link-service` (`linkTasks`, `addExternalLink`, ...), 40 MCP tools.
- 0.13.0 (contract = outline D1 to D6): `whoami`, `update_comment`, `notify`, `descriptionAppend` / `descriptionSection`, waiting queue, no migration, expected 42 tools.

---

## Design decisions (Rulings)

Each ruling gives the decision, why, and *the cost if wrong*.

1. **Base, branch and migration number.**
   - Branch `feat/pm-integrations` from `main` after `v0.13.0` is tagged.
   - The migration is generated as `0047_pm_integrations`. Every test and doc finds it by the `_pm_integrations` suffix, never by number.
   - If another migration lands first, rename mechanically:
     1. Delete the generated SQL, its snapshot and its journal entry.
     2. Rebase.
     3. Run `pnpm db:generate --name pm_integrations` again.
     4. Re-apply the two hand edits from Task 1 Step 3: the `SET LOCAL lock_timeout` first line and the statement order.
     5. Replace "0047" in `CHANGELOG.md` and the docs (Task 13 writes the number in exactly two places: the changelog upgrade note and `docs/task-model.md` § Migrations).
   - The MCP tool count is read from the base's `"tool count is N"` test. 0.14.0 adds 6 tools (expected 42 → 48).
   - *Cost:* none.

2. **Feature 11a: `mark_duplicate` is one service call that composes existing services. It is not atomic, and it is idempotent.**
   - `markDuplicate` in `task-link-service.ts` runs these steps in order:
     1. Refuse read-only actors (`READ_ONLY_ERROR`).
     2. `resolveTaskContext(taskId, actor)`, else `"Task not found"`.
     3. Edit access on the task.
     4. A task with no list gets `"This task is not in a list, so it has no statuses."`.
     5. `statusIdByRole(db, listId, "cancelled")` returns null → `CANCELLED_STATUS_MISSING_ERROR` (nothing changed yet).
     6. `linkTasks(actor, { taskId, targetTaskId: duplicateOfTaskId, type: "duplicate_of" })`, with every 0.12.0 rule and error passed through.
     7. `setTaskStatus(actor, taskId, cancelledId, { sameListOnly: true })`.
     8. When step 6 or step 7 changed something and a comment was given: `createComment(actor, taskId, { body })`.
     9. When anything changed: `marked_duplicate` `{ duplicateOfTaskId, target_title, target_number }` through `withActorSource`.
   - The comment is posted only on the call that changes something, so a retry never posts it twice.
   - Why cancelled: a duplicate is not finished work (E11).
   - Why not atomic: each step is already idempotent. A retry finishes a half-done call, so no new transaction plumbing crosses three services.
   - The web keeps the 0.12.0 "Duplicate of" link plus a manual status change. The request was MCP only.
   - *Cost if wrong:* a dead lock or crash between steps 6 and 7 leaves a linked task in its old status until the agent retries.

3. **Feature 11b: archive over MCP mirrors the web exactly.**
   - Logic moves from `app/actions/task.ts` into `task-service.ts` (`archiveTask` / `unarchiveTask`). Access is Edit through `actorRequireEditAccess`.
   - The update is the same as today's, plus `.returning({ id })` and a condition: archive adds `is_archived = false`, unarchive adds `is_archived = true`.
   - `task_archived` / `task_unarchived` are logged only when a row changed. This is a deliberate web fix: a double click no longer writes two rows.
   - No notifications, as today.
   - `refreshWorkspace` runs with the list path, or with `/${ws}/${space}` and `/${ws}` for a listless task, plus `{ taskId }`, only when the row changed.
   - `bulkArchiveTasks` is unchanged. There are still no delete or bulk MCP tools.
   - *Cost:* none.

4. **Feature 12: custom field values move into `lib/services/custom-field-service.ts`. MCP value coercion is a pure module.**
   - Access:
     - `setCustomFieldValue` / `deleteCustomFieldValue` use `authorizeWithGate(actor, await resolveTaskContext(taskId, actor), "edit")`.
     - For web actors that runs the same selects in the same order as today's `authorizeTask`, so `custom-field-scope.test.ts` passes unchanged.
   - Writes:
     - One new select for the stored value comes after every existing select. It only feeds `changed`.
     - The activity row (`custom_field_value_set` / `custom_field_value_cleared`) is written only when the value changed, with `withActorSource`.
   - Field reference: `field` is an id (exact match first) or a slug (lowercased).
     - Two applicable fields with one slug (workspace and project scope can share one) → `"Two fields here use that slug. Pass the field id from list_custom_fields."`.
     - No match → `"Field not found"`.
     - An archived field → `"This field is archived"`.
   - MCP values (`lib/custom-fields/mcp-values.ts`, pure):
     - TEXT: a string of at most 5000 characters.
     - NUMBER: a finite number.
     - CHECKBOX: a boolean.
     - SINGLE_SELECT: an option id, or a label (trimmed, case-insensitive).
     - MULTI_SELECT: an array of ids or labels, de-duplicated.
     - DATE: `YYYY-MM-DD`, stored as `${day}T00:00:00.000Z`, which is the same thing the validator stores today.
     - PERSON: one userId, or `"me"` (the actor's `userId`).
     - The outline's "PERSON array when config allows" is dropped: `CustomFieldConfig` has no multi-person option, and the validator takes one id.
   - The result then goes through the existing `validateCustomFieldValue`.
   - `null` clears through the delete path. A required field returns `` `${field.name} is required and cannot be cleared` `` with `code: "FIELD_REQUIRED"`. The web text is unchanged, and MCP maps the code to fixed text.
   - Validator messages reach MCP only when they match `FIELD_VALUE_MESSAGE_PATTERN` (Task 4). Anything else is the generic error.
   - Create-time values (`create_task` / `create_subtask` `customFields`):
     - They are validated before the transaction and inserted inside the create transaction (E12).
     - No per-field activity row is written. A create logs only `task_created`, as tags do today.
     - At most 50 keys.
     - Required custom fields are not enforced at create unless a card template says so (Ruling 16).
   - `get_task.customFields` comes from `loadTaskCustomFields` (Task 4), called by the MCP tool after `getTask`. The web detail data is unchanged.
   - *Cost:* none.

5. **Feature 13 processing: verify and apply inside the route handler, not in pg-boss.**

   | Option | For | Against |
   |---|---|---|
   | (a) pg-boss job `git.github-event` (outline) | Durable queue; fast 202 | The worker has no Next request store and no SSE registry, so `refreshWorkspace` (`revalidatePath` + `pushToUser`) can't run there. No worker job calls it today. A webhook change would never reach open boards. |
   | (b) Inline in the route (chosen) | `refreshWorkspace` works. One process, one log line. GitHub shows the real result. | Bounded work inside GitHub's 10 s window |

   - The work is bounded: at most 10 card keys per event, about 8 queries per key, typically under 200 ms.
   - On any failure after the delivery is claimed, the claim is deleted and the route answers 500. A GitHub "Redeliver" then retries, and every effect is idempotent.
   - pg-boss is used only for the daily delivery prune.
   - *Cost if wrong:* a future slow path moves into a job plus an app-side refresh bridge. The route and the effects module keep their signatures.

6. **Webhook secrets: per repository binding, generated by Kanbanica, encrypted, shown once, rotated with a 24-hour grace period.**
   - Generation: `randomBytes(32).toString("base64url")` (43 characters). Stored as `encryptSecret(secret)` in `git_repository_link.webhook_secret_encrypted`. Returned only in the result of the connect or regenerate action, shown once in a dialog, never logged and never sent again.
   - Rotation (`regenerateWebhookSecret`):
     - The current ciphertext moves to `previous_secret_encrypted` with `previous_secret_expires_at = now + 24 h`.
     - The new secret becomes current.
     - Regenerating again replaces the previous secret.
     - `revokePreviousSecret` ends the grace period at once.
   - Verification tries the current secret, then the previous one while it has not expired.
   - When decryption fails (`APP_SECRET` was rotated), the binding reads as `secretReadable: false` in the UI, and the route answers 503. The fix is "Regenerate secret".
   - Why per repository and not one instance secret: one shared secret would let every workspace admin forge events for other workspaces' repositories (E13).
   - *Cost:* none.

7. **Platform switch: `integration_settings.github_webhooks_enabled` is a NULLABLE boolean with no default** (the outline said `not null default false`).
   - `null` means "never set", so `.env` `GITHUB_WEBHOOKS_ENABLED` (`true`/`1`) decides, and then the switch is off. This follows the CLAUDE.md order: DB → `.env` → unconfigured. It is the `password_signup_enabled` pattern.
   - `isGithubWebhooksEnabled()` lives in `lib/integration-settings.ts`. `getIntegrationSettingsSummary().github = { enabled }` returns the effective value.
   - It is saved with `saveIntegrationSettingsAction({ github: { enabled } })` from Orbit → Settings → "GitHub webhooks" (`/orbit/settings/github`).
   - While it is off:
     - The route answers 404.
     - Workspace Settings → Integrations is hidden.
     - Bindings are kept.
     - Connect and regenerate are refused with `"GitHub webhooks are turned off for this instance."`. Remove still works.
   - *Cost:* none.

8. **Bindings and card keys.**
   - Bindings: one per (workspace, `github`, lowercased `owner/name`), at most 20 per workspace. Workspace Owner/Admin manage them, checked through the new `actorWorkspaceRole` wrapper.
   - Input `owner/name` or a `https://github.com/owner/name(.git)` URL. Each part matches `[A-Za-z0-9_.-]{1,100}`.
   - Webhook URL: `${APP_URL}/api/integrations/github/${bindingId}/webhook`.
   - `auto_status` defaults on.
   - Card key prefix:
     - `workspace.card_key_prefix` is 2 to 10 letters A to Z, stored uppercase. It is set from Workspace Settings → General ("Card key prefix"), so keys work without GitHub.
     - The key of a task is `${prefix}-${seqNumber}`, for example `KAN-123`. It is shown in the task detail header (copy button) and returned by MCP `get_task` as `key`.
     - Matching uses `\b${PREFIX}-(\d{1,9})\b`, case-insensitive, in the head branch name, the PR title and the PR body. Leading zeros parse away. At most 10 distinct keys per event; the rest are ignored.
     - Closing keywords (body only): `\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\b[\s:]*${PREFIX}-(\d{1,9})\b`.
     - Changing the prefix changes nothing stored. Old keys simply stop matching.
   - *Cost:* none.

9. **Webhook request handling, in this exact order** (`handleGithubWebhook` in `lib/git/webhook-handler.ts`):

   | # | Check | Failure |
   |---|---|---|
   | 1 | Switch on | 404 `{ "error": "Not found" }` |
   | 2 | `repoLinkId` matches `^[0-9a-f-]{36}$` | 404 |
   | 3 | Per-IP limit `github-webhook:ip:<ip>` (IP from `clientIpHeaderName()`; skipped when absent), 1200/min. Fails OPEN. | 429 `{ "error": "Too many requests" }` + `Retry-After` |
   | 4 | Declared `content-length` ≤ 2 MiB, then counted while read as raw bytes | 413 `{ "error": "Request too large" }` |
   | 5 | `content-type` starts with `application/json` | 415 `{ "error": "Use content type application/json" }` |
   | 6 | Binding exists and its workspace is `ACTIVE` | 404 |
   | 7 | Secrets decrypt | 503 `{ "error": "Service unavailable" }` |
   | 8 | `X-Hub-Signature-256` is `sha256=` + 64 hex, and `verifyGithubSignature` passes | 401 `{ "error": "Invalid signature" }` |
   | 9 | Per-binding limit `github-webhook:binding:<id>`, 600/min. Fails CLOSED. | 429 + `Retry-After`; limiter down → 503 |
   | 10 | `X-GitHub-Event` matches `^[a-z_]{1,50}$` and `X-GitHub-Delivery` matches `^[0-9A-Za-z-]{1,100}$` | 400 `{ "error": "Invalid delivery" }` |
   | 11 | Body parses as JSON | 400 `{ "error": "Invalid JSON" }` |
   | 12 | `repository.full_name` lowercased equals the binding's repo | 422 `{ "error": "Repository does not match this webhook" }` |
   | 13 | `parseGithubEvent`: `ping` → `touchBindingDelivery`; ignored event, action or stale | 200 `{ "ok": true }` for ping; 202 `{ "ok": true, "ignored": "event" \| "action" \| "stale" }` |
   | 14 | `claimDelivery(bindingId, deliveryId)` | Already claimed → 200 `{ "ok": true, "duplicate": true }` |
   | 15 | `applyGithubEvent`, then `touchBindingDelivery` | Throws → `releaseDelivery`, then 500 `{ "error": "Internal error" }` |
   | 16 | Done | 200 `{ "ok": true }` (never counts or task data: repository admins are not necessarily workspace members) |

   - Signature check: `createHmac("sha256", secret).update(rawBytes).digest()` (32 bytes) is compared with the header's 32 decoded bytes by `timingSafeEqual`, after a length check. The HMAC is over the raw bytes, never re-serialized JSON.
   - Only `GET` is otherwise exported, and it answers 405 `Allow: POST`.
   - *Cost:* none.

10. **Replay and idempotency.**
    - `git_webhook_delivery` has the primary key `(repo_link_id, delivery_id)`. That pair is the per-workspace idempotency key; a delivery id seen on another binding means nothing here.
    - Events whose own time is more than 7 days before receipt are ignored as `stale`:
      - `pull_request.updated_at` for PR events.
      - `repository.pushed_at` (ISO string or epoch seconds) for `create`; a missing value counts as stale.
    - Deliveries are purged after 8 days by the daily pg-boss job `git.delivery-prune`. 8 is more than 7, so a replay after the purge is always stale.
    - Every effect is an upsert or a guarded move, so even an accepted repeat changes nothing new.
    - *Cost:* a delivery GitHub sends more than 7 days late is dropped. GitHub redeliveries are manual and within days.

11. **Effects and auto-status by role** (`applyGithubEvent` in `lib/services/git-effects-service.ts`).
    - Events handled:
      - `pull_request` actions `opened`, `reopened`, `edited`, `ready_for_review`, `converted_to_draft`, `closed`.
      - `create` with `ref_type: "branch"`.
      - Everything else is ignored.
    - Matching: for each key, find the task where `workspace_id = binding.workspaceId`, `seq_number = n` and `notDeleted()`, first by `created_at`. Tasks in other workspaces are never read.
    - Links, always, even for archived tasks:
      - PR: `kind pull_request`, `provider github`, `external_id` = `${repoLower}#${n}`, url `https://github.com/${full_name}/pull/${n}`, title (first 200 characters), state.
      - State: `merged` when closed and merged; `closed` when closed and not merged; `draft` when `draft` is true; otherwise `open`.
      - Branch: `kind branch`, `external_id` = `${repoLower}:${branch}`, url `https://github.com/${full_name}/tree/${branch}`. Branch names with whitespace or control characters are skipped.
      - An existing row (found by `task_id` + `provider` + `external_id`, else by `task_id` + `url`) is updated when the title or state differs. A task already at 50 external links gets no new link (no error).
    - Status moves happen only when `binding.auto_status`, the task is not archived, the task has a list and a status, and the target status exists in its list:

      | Trigger | Target | Only from |
      |---|---|---|
      | PR `opened` / `reopened` / `ready_for_review`, not draft | first `in_review` role (`statusIdByRole`) | role `backlog`, `todo`, `on_hold`, `in_progress` or `blocked`, or no role on an OPEN status |
      | PR `closed` + merged, and this key follows a closing keyword | `doneStatusId` (done role, else first CLOSED) | any status whose type is not CLOSED and whose role is not `waiting_on_owner` |
      | Branch created (added to E13: "auto-status by role" for the first git signal) | first `in_progress` role | role `backlog`, `todo` or `on_hold`, or no role on an OPEN status |
      | `edited`, `converted_to_draft`, closed without merge | none | |

    - Never moves a task out of `done`, `cancelled` or `waiting_on_owner`, or out of any CLOSED status.
    - "No role on an OPEN status" counts as "not started". An unlabeled ACTIVE status (for example a custom "QA") is never touched.
    - *Cost if wrong:* one table row.

12. **System writes: a narrow system writer, not a system Actor.**

    | Option | For | Against |
    |---|---|---|
    | (a) `Actor` with `source: "system"` passed through `actor-access` | Reuses `setTaskStatus` / `addExternalLink` unchanged | Every permission wrapper, `actorCanUseWorkspace` and `resolveTaskContext` would learn a "superuser in workspace X" branch. That makes every service callable as system, and those are the security-critical files. |
    | (b) System writer (chosen) | Two extracted internals, one caller, isolation in one module | Two small extractions |

    - `SystemWriter = { userId: "system:github"; displayName: "GitHub"; meta: { source: "github"; delivery: string } }`.
    - `task-service.ts` extracts the post-validation tail of `setTaskStatus` into `commitStatusChange(ctx, newStatus, writer)`. It writes the status, logs `status_changed`, notifies watchers and refreshes. It is shared by `setTaskStatus` (web and agent writer) and `applySystemStatusChange`. Web selects and writes are unchanged.
    - `task-link-service.ts` extracts the row upsert of `addExternalLink` into `upsertExternalLinkRow(input, writer)`.
    - Authorization for system writes is the binding itself: an Owner/Admin connected the repository, and the secret proves the sender. Every query in `git-effects-service.ts` filters on `binding.workspaceId`.
    - Display:
      - `lib/author.ts` gains `SYSTEM_ACTORS = { "system:github": { name: "GitHub" } }`, `isSystemActorId()`, `AuthorType` `"system"`, and an optional `userId` on `authorDisplay`. A system id gives `{ type: "system", name: "GitHub", image: null, onBehalfOf: null, via: null }`.
      - The activity feed, the notifications route (`actorType: "system"`) and MCP `list_notifications` use it.
      - The People/Agents filter shows system rows only under "All".
    - Notification titles follow the existing pattern with the name "GitHub": `GitHub completed "<title>"` and `GitHub changed status of "<title>" to "<status>"`.
    - *Cost if wrong:* a third system source copies the writer. That is cheap.

13. **Rate limits** (all on `consumeRateLimits`, shared across processes):
    - Webhook per IP before verification: 1200/min, fails open.
    - Webhook per binding after verification: 600/min, fails closed. A forger can't spend a real binding's budget, because that limit counts only verified requests.
    - Secret changes: `github-secret:<userId>`, 20 per hour, fails closed: `"Too many secret changes. Try again later."`.
    - MCP tools keep the existing per-user write, create and upload limits.
    - *Cost:* none.

14. **Logging.**
    - One line per webhook: `[github] binding=<id> delivery=<id> event=<name> result=<status> ms=<n>`.
    - Never the body, the signature header, a secret or a ciphertext. Decrypt failures log `[github] secret unreadable binding=<id>`.
    - Binding actions never log the secret.
    - MCP logging is unchanged; it already logs no arguments or tokens.
    - A test spies on `console.*` and asserts the secret and the signature never appear.
    - *Cost:* none.

15. **Per-workspace isolation.**
    - A binding belongs to one workspace. Two workspaces may bind the same repository, each with its own secret and its own GitHub webhook.
    - The route loads the binding by id. Matching, links, status moves, activity, notifications and refreshes use only `binding.workspaceId`.
    - A delivery claim is per binding.
    - The repository in the payload must equal the binding's repository.
    - *Cost:* none.

16. **Feature 14: card templates.**
    - Storage: table `task_template`, one row per (workspace, project or workspace-wide, type), with two partial unique indexes. It holds:
      - `body`: Tiptap JSON, validated with `validateTiptapDoc(body, { mode: "description" })`, at most 100 000 characters of JSON.
      - `required_sections`: heading texts, at most 20, each 1 to 200 characters. Each must exist as a heading in the body, case-insensitive.
      - `required_fields`: a subset of `priority`, `dueDate`, `assignee`, `tags` and `customField:<id>`. The id must be a workspace field, or, for a project template, a workspace or project field. List-scoped fields are refused.
      - `enforce`: default false.
    - Resolution: the project template wins over the workspace one, in one select ordered by `space_id is null`.
    - Application (`applyCardTemplate`, called by `createTask` and `createSubtask` for every actor):
      - An empty description (absent, null, or a doc with no text and no non-paragraph node) becomes the template body.
      - With `enforce`, the create is refused when any of these holds:
        - A required section is missing.
        - A required section's text, whitespace-collapsed, is empty or equals the template's own text for that section. A prefilled skeleton therefore doesn't pass.
        - A required field is unset:
          - `priority` is `NONE`.
          - `dueDate` has no `dueDateEnd`.
          - `assignee` has no human assignee; agent self-assignment does not count.
          - `tags` has no tag.
          - `customField:<id>` has no non-null value given and no non-null `defaultValue`.
      - A section is the blocks after the first heading whose text equals the name (trimmed, case-insensitive), up to the next heading of the same or a higher level. This is the 0.13.0 D4 rule.
    - The refusal is `{ error: "This card type's template needs more: see missing.", code: "TEMPLATE_REQUIREMENTS", missing: TemplateMissing[] }`. `missing` is data:
      - MCP returns it as JSON text.
      - The web shows `templateRequirementsMessage(missing)`, for example `This card type's template needs: Acceptance criteria, Priority.`.
    - A repeat create that hits an existing `externalRef` returns that task before the template check, so a retry is never refused.
    - Exempt, because they copy existing data: `duplicateTask`, `duplicateList`, `bulkImportTasks`, the onboarding sample.
    - Permissions:
      - Reading is View on the project.
      - Project templates need Full Access.
      - Workspace templates need Owner/Admin.
      - Only web actors can write; there is no MCP write tool.
    - *Cost if wrong:* web quick-add of an enforced type is refused with the missing list. That is the intended admin choice.

17. **Feature 15: token scopes are a ladder, checked once in `define`.**

    | Option | For | Against |
    |---|---|---|
    | (a) Ladder `read < comment < tasks < write` (chosen) | Fits the existing text column with no migration; old values keep their meaning; four plain choices in the UI | Can't express "comment and structure but not tasks" |
    | (b) Capability set (`scopes text[]`) | Arbitrary mixes | Migration, a much larger UI, and every tool needs a capability name |

    - `lib/token-scopes.ts` (pure) holds `TOKEN_SCOPES`, `parseTokenScope` (unknown → `"read"`, fail closed) and `scopeAllows`.
    - `Actor.scope` becomes `TokenScope`. Web actors stay `"write"`.
    - `resolveApiToken` returns `parseTokenScope(agent ? agent.scope : token.scope)`. Existing `read` / `write` rows keep their meaning. Sessions store the actor's scope as before (display only).
    - `ToolDef.minScope` is required. `define` refuses before the agent refusal, the session-attach check and the rate limits:
      - `READ_ONLY_ERROR` for a `read` token, so existing text and tests keep working.
      - `SCOPE_ERROR` `"This token's scope doesn't allow this tool."` otherwise.
    - Invariant test: `readOnly ⇔ minScope === "read"`.
    - Services keep their existing `actor.scope === "read"` refusals as depth for the read tier.
    - Mapping (48 tools):
      - `read`: `list_workspaces`, `list_my_tasks`, `list_agent_tasks`, `search_tasks`, `get_task`, `get_attachment`, `list_task_statuses`, `list_statuses`, `list_projects`, `list_lists`, `list_members`, `list_notifications`, `get_current_sprint`, `list_tasks`, `list_tags`, `whoami`, `list_custom_fields`, `list_card_templates`.
      - `comment`: `add_comment`, `update_comment`, `start_session`, `end_session`, `mark_notifications_read`.
      - `tasks`: `set_task_status`, `complete_task`, `assign_task`, `assign_agent`, `start_work`, `stop_work`, `upload_attachment`, `create_task`, `create_subtask`, `update_task`, `set_task_tags`, `link_tasks`, `unlink_tasks`, `add_external_link`, `remove_external_link`, `mark_duplicate`, `archive_task`, `unarchive_task`, `set_custom_field`.
      - `write`: `create_project`, `create_list`, `create_status`, `update_status`, `reorder_statuses`, `delete_status`.
    - UI labels and help (token page and agent dialog):
      - `read`: "Read only" — "See workspaces, projects, tasks, comments and files. Changes nothing."
      - `comment`: "Read and comment" — "Also post comments, mark its own notifications read and name its agent session."
      - `tasks`: "Read and edit tasks" — "Also create and change tasks: status, assignees, tags, links, custom fields, files and archive."
      - `write`: "Full access" — "Also create projects and lists and manage statuses."
    - *Cost:* none.

18. **Feature 16: epic-as-parent, not deeper subtasks.**
    - Deeper subtasks are not cheap. One level is built into:
      - `createSubtask` (`"Cannot nest subtasks more than one level"`).
      - Trash (`deleted_with_parent_id` cascades one level in `lib/trash.ts`).
      - `duplicateTask`'s subtask copy.
      - The List page subtask counts and Board expansion.
      - The detail subtask list.
      - CSV parent resolution.
      - The Sprint views.
    - Epic-as-parent is one nullable column on top of the 0.12.0 `type = 'epic'`.
    - The model is `task.epic_id` (FK `task.id`, `ON DELETE SET NULL`, partial index, CHECK not self). The hierarchy is epic → card → subtask.
    - Rules:
      - A member is a top-level, non-epic task. Edit is needed on the member's project.
      - The epic is a live, top-level task with `type = 'epic'` in the same workspace. View is needed on the epic's project.
      - An archived epic is refused: `"That epic is archived. Unarchive it first."`.
      - Cross-project membership is allowed.
      - A subtask can't belong to an epic.
      - A task with an `epic_id` can't become an epic.
      - An epic with live members can't change type. When it changes with only trashed members, those members' `epic_id` is cleared in the same update.
    - Readers treat an `epic_id` that points at a trashed task, a non-epic or an invisible project as "no epic" (`notDeleted()`, `type = 'epic'`, accessible-space filter). That also covers the create-versus-type-change race without a lock.
    - Activity `epic_changed` `{ from, to, from_title, from_number, to_title, to_number }` on the member, with `withActorSource`. No notifications. Both tasks are refreshed (one `refreshWorkspace` each, F17).
    - Progress:
      - `epicProgress = { total, closed, hiddenCount }` counts live, non-archived members in projects the viewer can open. `closed` means status type CLOSED.
      - `hiddenCount` counts the others, like 0.12.0 `hiddenCount`.
    - Copies:
      - `duplicateTask` keeps `epic_id`.
      - `duplicateList` keeps it, remapped to the copied epic when the epic is in the copied set.
      - CSV import and export don't touch epics; CSV was not part of feature 16.
    - 0.12.0 subtasks under an epic are not converted (F25).
    - *Cost if wrong:* deeper nesting later is a separate rework of the one-level sites above. `epic_id` stays valid either way.

19. **Select-order exceptions** (Global Constraint "web actors run the same selects in the same order"):
    - (a) `createTask` / `createSubtask` gain exactly one select (the template lookup), right before `db.transaction`, for every actor. Task 6 inserts `[]` at that position in the affected queue fixtures.
    - (b) `loadTaskDetail` gains the epic select only when `task.epic_id` is set, and the progress select only when `type = 'epic'`.
    - (c) `setCustomFieldValue` gains the stored-value select after every existing select.
    - Every other new select runs only when its new input is present (`epicId`, `customFields`).
    - *Cost:* fixture edits in Task 6 only.

20. **Where things show (web).**
    - Task detail (panel and page):
      - An "Epic" picker row (members) or an "Epic tasks" section with a progress bar and "+N in projects you can't open" (epics).
      - The card key chip (`KAN-123`, tooltip "Copy key") when the workspace has a prefix.
    - List rows and Board cards: an epic chip (LightningIcon, `text-primary`, `#12` + title truncated to 24 characters, full title in a tooltip).
    - List and Board filters: an "Epic" facet (epics present plus "No epic").
    - Create-task modal:
      - Template prefill when the Type changes and the description is untouched.
      - The template's required custom fields as `CustomFieldEditor` inputs.
      - A muted "Required: …" line.
      - An Epic picker.
    - Project Settings → "Card templates". Workspace Settings → "Card templates", "Integrations" (only while the switch is on), and General → "Card key prefix".
    - Orbit → Settings → "GitHub webhooks".
    - *Cost:* none.

21. **Migration `0047_pm_integrations`: additive, no data changes.**
    - The first statement is `SET LOCAL lock_timeout = '5s'` (the 0045/0046 pattern).
    - `ALTER TABLE "task" ADD COLUMN "epic_id"` holds `ACCESS EXCLUSIVE` on `task` for the whole file. Then the epic index, then the FK and the CHECK. Then `workspace`, `integration_settings`, then the three new tables.
    - Upgrade note: run with the app stopped, or retry after a lock-timeout failure.
    - *Cost:* a short write stall on `task`.

## Global Constraints

- Follow `CLAUDE.md` on the base branch.
  - Logic lives in `lib/services/*` with an `Actor`. MCP tools and server actions only call services.
  - A location comes from the resource's own row (`resolveTaskContext`, `resolveListContext`, `resolveSpaceContext`), never from client ids.
  - The only exception is the system writer (Ruling 12), scoped by the binding row.
- Services check access only through `lib/services/actor-access.ts` (plus the new `actorWorkspaceRole`) and `authorizeWithGate`. Never pass `actor.userId` to a `lib/permissions` access function.
- Every `task` read ANDs `notDeleted()`. Readers of `epic_id` also require `type = 'epic'`.
- Every task-creating path keeps `requireTaskCapacity` as the first statement of its inserting transaction. Custom field values insert after it, in the same transaction.
- Every mutation calls `refreshWorkspace(workspaceId, paths, { taskId })` after it writes, including webhook effects (in the route process), archive, epic changes (once per task) and template, binding and prefix writes.
- Every non-web activity row uses `withActorSource`. System rows use `writer.meta` (`{ source: "github", delivery }`).
- Integration settings resolve DB → `.env` → unconfigured. Secrets are stored with `encryptSecret` and never returned to the client after the one-time display. Summaries carry booleans only (`secretReadable`, `hasPreviousSecret`).
- Web actors run the same DB selects in the same order as before, except the three exceptions in Ruling 19.
- New value sets are `text` + `check()`. IDs come from `crypto.randomUUID()`. New tables have `created_at` / `updated_at` (`timestamptz not null default now()`), and `updated_at` is set by hand on each write.
- MCP error text reaching the model comes only from `SAFE_ERRORS`, fixed strings in `lib/mcp/server.ts`, or `FIELD_VALUE_MESSAGE_PATTERN` matches.
- Pure, client-safe modules (no `db` import): `lib/token-scopes.ts`, `lib/card-templates.ts`, `lib/custom-fields/mcp-values.ts`, `lib/git/card-keys.ts`, `lib/git/github-events.ts`, `lib/git/github-repo.ts`, `lib/author.ts`.
- Exact copy (errors):
  - `"This token's scope doesn't allow this tool."`
  - `"This list has no Cancelled status. Give a closed status the role cancelled first."`
  - `"Epic not found"`
  - `"That task is not an epic. Set its type to epic first."`
  - `"A subtask can't belong to an epic. Put its parent task in the epic."`
  - `"An epic can't belong to an epic."`
  - `"That epic is archived. Unarchive it first."`
  - `"Remove its tasks from the epic first, or keep the type epic."`
  - `"Field not found"` (existing)
  - `"This field is archived"` (existing)
  - `"Two fields here use that slug. Pass the field id from list_custom_fields."`
  - `"Option not found. Use list_custom_fields to see the options."`
  - `"Two options have that label. Pass the option id."`
  - `"DATE values are written as YYYY-MM-DD."`
  - `"TEXT values are at most 5000 characters."`
  - `"PERSON values are a userId from list_members, or me."`
  - `"This field is required and can't be cleared."` (MCP text for `code: "FIELD_REQUIRED"`)
  - `"Give exactly one of listId or taskId."`
  - `"Pass at most 50 custom fields."`
  - `"This card type's template needs more: see missing."`
  - `"Template names are 1 to 80 characters."`
  - `"Required sections are 1 to 200 characters each, at most 20."`
  - `"Every required section needs a heading with that text in the template."`
  - `"Unknown required field."`
  - `"That custom field doesn't apply here."`
  - `"The template body is not valid."`
  - `"Template not found"`
  - `"GitHub webhooks are turned off for this instance."`
  - `"Enter the repository as owner/name, for example acme/web."`
  - `"That repository is already connected to this workspace."`
  - `"A workspace can connect at most 20 repositories."`
  - `"Repository not found"`
  - `"Too many secret changes. Try again later."`
  - `"The card key prefix is 2 to 10 letters A to Z, for example KAN."`
- Exact copy (UI):
  - Scope labels and help: Ruling 17.
  - Detail: `"Epic"`, `"No epic"`, `"Epic tasks"`, `"Remove from epic"`, `"Copy key"`, `"+N in projects you can't open"`.
  - Facet: `"Epic"`.
  - Settings nav: `"Card templates"`, `"Integrations"`.
  - Card template editor:
    - Labels `"Type"`, `"Name"`, `"Template"`, `"Required sections"`, `"Required fields"`, `"Enforce"`.
    - Field options `"Priority"`, `"Due date"`, `"Assignee"`, `"Tags"`.
    - Help: `"New cards of this type start with this text when their description is empty. With Enforce on, a card can't be created until every required section has its own text and every required field is set."`
    - Inherited badge `"Workspace template"`.
    - Delete dialog `"Delete this template?"` / `"New cards of this type will start empty."`.
  - Integrations page:
    - Title `"GitHub"`.
    - Buttons `"Connect repository"`, `"Regenerate secret"`, `"Stop accepting the old secret"`, `"Remove"`.
    - Switch `"Move cards automatically"`.
    - Secret dialog title `"Webhook secret"`, body `"Copy it now: you won't see it again. In GitHub open Settings → Webhooks → Add webhook, paste the Payload URL and this secret, choose Content type application/json, and select the events Pull requests and Branch or tag creation."`
    - Grace note `"The old secret keeps working until <time>."`
    - Unreadable `"Secret unreadable: regenerate it."`
    - Remove dialog `"Remove this repository?"` / `"Its webhook will stop working. Links already on cards stay."`.
  - General: `"Card key prefix"`, help `"Cards get keys like KAN-123. Put a key in a branch name or pull request to link it."`.
  - Orbit: title `"GitHub webhooks"`, description `"Let workspaces connect GitHub repositories to link pull requests and branches to cards. Changes apply immediately."`.
- UI: only `components/ui/` primitives (Dialog, Select, Popover, Input, Button, Badge, Tooltip, Switch, Checkbox), daisyUI tokens, `rounded-xl` surfaces, `rounded-md` controls, Phosphor icons with the `Icon` suffix, no `window.confirm`. Copy says "project". US English. `pnpm lint:tokens` passes.
- New pages call their guard (`requireWorkspaceAdminPage`, `requireSpaceSettingsPage`, `requireAdmin`) and are listed in `app/page-auth-guards.test.ts`.
- Tests, typecheck, lint and build run in Docker from the worktree root:
  `docker run --rm -v "$PWD":/w -v kanbanica_node_modules:/w/node_modules -w /w node:26-bookworm-slim bash -c 'npm i -g pnpm@12.15.0 >/dev/null 2>&1 && pnpm install --frozen-lockfile >/dev/null && <CMD>'`
  - "Run in Docker: `<CMD>`" below means that command.
  - For `pnpm build`, add `-e DATABASE_URL=postgresql://build:build@localhost:5432/build -e APP_SECRET=build-time-placeholder-value-000000000000 -e NEXT_TELEMETRY_DISABLED=1`.
- `pnpm lint` is advisory. For touched files, `pnpm exec biome check <files>` reports no new findings.
- Commits end with the session's attribution line. The PR targets `main`.

## Review Focus

1. **A forged, replayed or redelivered webhook.**
   - Expected:
     - A bad or missing signature gets 401 and nothing is written.
     - The same delivery id twice gives one effect; the second answers `duplicate: true`.
     - An old payload replayed after the purge is `stale`.
   - Tests: Task 8, `webhook-handler.test.ts`:
     - "a wrong signature is 401 and writes nothing"
     - "a second delivery with the same id is a no-op"
     - "an event older than 7 days is ignored as stale"
     - "a failed apply releases the claim so a redelivery runs"
2. **One repository bound in two workspaces, with `KAN-12` in both.**
   - Expected: a delivery to binding A changes only workspace A's task #12.
   - Test: Task 8, `git-effects-service.test.ts` "matching reads only the binding's workspace".
3. **A `comment` token calls `create_task`; a pre-0.14 `write` token; a stored scope of `"admin"`.**
   - Expected: `SCOPE_ERROR`; works as before; treated as `read`.
   - Tests: Task 2:
     - `server.test.ts` "a comment token is refused tasks tools before any rate limit"
     - `api-token.test.ts` "an unknown stored scope resolves to read"
4. **An agent retries an enforced-template `create_task` with the same `externalRef`.**
   - Expected: the existing task comes back with `created: false`, never a template refusal.
   - The web quick-add of an enforced type shows the missing names.
   - Tests: Task 6:
     - `task-service-template.test.ts` "a repeated ref returns the existing task before the template check"
     - "the web message lists the missing names"
5. **An epic is retyped while it has members; its members are viewed after the epic goes to the Trash; progress includes a member in a private project.**
   - Expected: the retype is refused; members show no epic; progress counts only visible members plus `hiddenCount`.
   - Tests: Task 5, `epic-service.test.ts`:
     - "retyping an epic with live members is refused"
     - "a trashed epic reads as no epic"
     - "progress counts visible members and hides the rest"

---

## Order and parallelism

| Task | Title | Depends on | Runs in parallel with | UI |
|------|-------|------------|-----------------------|----|
| 1 | Schema, migration 0047, create hooks, shared helpers | base | none (first) | |
| 2 | Token scope ladder (lib, MCP `minScope` on existing tools, token and agent UI) | 1 | 3, 4, 5, 6, 7 | UI |
| 3 | Archive and mark-duplicate services | 1 | 2, 4, 5, 6, 7 | |
| 4 | Custom field service | 1 | 2, 3, 5, 6, 7 | |
| 5 | Epic service (membership, progress, `list_tasks` filter, copies) | 1 | 2, 3, 4, 6, 7 | |
| 6 | Card template service and enforcement | 1 | 2, 3, 4, 5, 7 | |
| 7 | GitHub bindings, secrets, switch, card key prefix (backend) | 1 | 2 to 6 | |
| 8 | GitHub webhook receiver, effects, system author, prune job | 7, and 3 merged (shared files) | 9, 10, 11 | |
| 9 | MCP tools | 2, 3, 4, 5, 6 | 8, 10, 12 | |
| 10 | UI: epics and card key | 5 | 8, 9, 12 | UI |
| 11 | UI: card templates, create modal, settings nav | 6, 7, 10 | 8, 9, 12 | UI |
| 12 | UI: Orbit switch, workspace Integrations page, prefix on General | 7 | 8 to 11 | UI |
| 13 | Docs and CLAUDE.md block | 8, 9, 11, 12 | none | |
| 14 | Release 0.14.0 | all | none (last) | |

File ownership:
- Task 1:
  - `db/schema/*`, `db/migrations/*`.
  - Wiring hunks in `createTask` / `createSubtask` (`lib/services/task-service.ts`).
  - `lib/services/actor-access.ts`, `lib/status-landing.ts`, `lib/activity-log.ts`, `lib/activity-descriptions.ts`.
  - Stub files `epic-service.ts`, `custom-field-service.ts`, `card-template-service.ts`. Later tasks replace the stub bodies.
- Task 2:
  - `lib/token-scopes.ts`, `lib/api-token.ts`, `lib/services/actor.ts`, `lib/agents.ts`.
  - `app/actions/api-token.ts`, `app/actions/agent.ts`.
  - `lib/mcp/server.ts` + `server.test.ts`. Task 2 holds them until it merges, then Task 9 holds them.
  - `components/profile/api-tokens-card.tsx` and its create dialog, `components/workspace/agent-form-dialog.tsx`, `components/workspace/agents-settings.tsx`.
- Task 3:
  - A new section appended at the end of `task-service.ts`.
  - A new section appended at the end of `task-link-service.ts`.
  - The `archiveTask` / `unarchiveTask` functions in `app/actions/task.ts`.
- Task 4: `lib/services/custom-field-service.ts`, `lib/custom-fields/mcp-values.ts`, `app/actions/custom-field.ts` (value functions only).
- Task 5:
  - `lib/services/epic-service.ts`.
  - The `updateTask` hunk and the `loadTaskDetail` tail in `task-service.ts`.
  - `lib/services/task-list-service.ts`.
  - `duplicateTask` and the `updateTask` data type in `app/actions/task.ts`.
  - `duplicateList` in `app/actions/list.ts`.
  - `app/actions/epic.ts`.
- Task 6:
  - `lib/services/card-template-service.ts`, `lib/card-templates.ts`, `app/actions/card-template.ts`.
  - The `createTask` wrapper in `app/actions/task.ts` (message mapping only).
  - Queue fixtures in the existing create tests.
- Task 7: `lib/git/github-repo.ts`, `lib/git/card-keys.ts`, `lib/services/git-binding-service.ts`, `app/actions/git-integration.ts`, `lib/integration-settings.ts`, `lib/env.ts`, `app/actions/integrations.ts`.
- Task 8:
  - `lib/git/github-signature.ts`, `lib/git/github-events.ts`, `lib/git/webhook-handler.ts`, `lib/services/git-effects-service.ts`.
  - The `setTaskStatus` hunk in `task-service.ts`; the `addExternalLink` hunk in `task-link-service.ts`.
  - `lib/author.ts`.
  - `getTaskActivity` in `app/actions/task.ts`; `app/api/me/notifications/route.ts`; `lib/services/notification-service.ts`.
  - `lib/worker/*`.
  - The route file.
- Task 10: task detail panel and page, List page loader, `list-view.tsx`, `board-view.tsx`, `task-list-row.tsx`, `lib/filters/task-filter.ts`, `components/task/epic-*.tsx`.
- Task 11:
  - `components/task/create-task-modal.tsx`, `components/workspace/settings-nav.tsx`, the workspace settings layout, `components/space/space-settings-nav.tsx`.
  - Card template pages and components.
  - Its 2 lines in `app/page-auth-guards.test.ts`.
- Task 12:
  - Orbit page, form and settings index; workspace Integrations page and component; General page prefix form.
  - Its 2 lines in `app/page-auth-guards.test.ts`.
- `task-service.ts` and `app/actions/task.ts` are edited by 1, 3, 5, 6 and 8 in disjoint hunks. Merge in task order, and rebase an open task on the merged one before review.

One PR, `feat/pm-integrations`.

---

### Task 1: Schema, migration 0047, create hooks, shared helpers

**Files:**
- Modify: `db/schema/task.ts` (`epicId`, check, index; table `taskTemplate`), `db/schema/workspace.ts` (`cardKeyPrefix`, check), `db/schema/integration-settings.ts` (`githubWebhooksEnabled`).
- Create: `db/schema/git.ts` (`gitRepositoryLink`, `gitWebhookDelivery`). Modify `db/schema/index.ts` (export).
- Generate: `db/migrations/0047_pm_integrations.sql` + snapshot + journal. Create `db/migrations/pm-integrations-migration.test.ts`.
- Modify: `lib/services/task-service.ts` (create wiring only), `lib/services/actor-access.ts` (+ test), `lib/status-landing.ts` (+ test), `lib/activity-log.ts`, `lib/activity-descriptions.ts` (+ test).
- Create stubs: `lib/services/epic-service.ts`, `lib/services/custom-field-service.ts`, `lib/services/card-template-service.ts`.
- Test: `lib/services/task-service-hooks.test.ts`.

**Interfaces (Produces):**
- Schema (exact names):
  - `task`:
    - `epicId: text("epic_id").references((): AnyPgColumn => task.id, { onDelete: "set null" })`
    - `index("task_epic_id_idx").on(t.epicId).where(sql\`${t.epicId} is not null\`)`
    - `check("task_epic_not_self", sql\`${t.epicId} is null or ${t.epicId} <> ${t.id}\`)`
  - `workspace`:
    - `cardKeyPrefix: text("card_key_prefix")`
    - `check("workspace_card_key_prefix_check", sql\`${t.cardKeyPrefix} is null or ${t.cardKeyPrefix} ~ '^[A-Z]{2,10}$'\`)`
  - `integrationSettings`: `githubWebhooksEnabled: boolean("github_webhooks_enabled")` (nullable, no default).
  - `gitRepositoryLink` / `git_repository_link`:
    - Columns:
      - `id` text PK
      - `workspaceId` FK cascade
      - `provider` text not null default `'github'`
      - `repoFullName` `repo_full_name` text not null
      - `webhookSecretEncrypted` text not null
      - `previousSecretEncrypted` text
      - `previousSecretExpiresAt` timestamptz
      - `autoStatus` boolean not null default true
      - `createdBy` text not null
      - `lastDeliveryAt` timestamptz
      - `createdAt`, `updatedAt`
    - Constraints:
      - `unique("git_repository_link_workspace_repo_unique").on(workspaceId, provider, repoFullName)`
      - `check("git_repository_link_provider_check", provider in ('github'))`
      - `check("git_repository_link_repo_lower_check", repo_full_name = lower(repo_full_name))`
  - `gitWebhookDelivery` / `git_webhook_delivery`:
    - Columns: `repoLinkId` FK `git_repository_link.id` cascade, `deliveryId` text not null, `receivedAt` timestamptz not null default now.
    - Constraints: `primaryKey({ name: "git_webhook_delivery_pk", columns: [repoLinkId, deliveryId] })`, `index("git_webhook_delivery_received_idx").on(receivedAt)`.
  - `taskTemplate` / `task_template`:
    - Columns:
      - `id` text PK
      - `workspaceId` FK cascade
      - `spaceId` FK `space.id` cascade, nullable
      - `type` text `$type<TaskType>()` not null
      - `name` text not null
      - `body` json nullable
      - `requiredSections` `text().array().notNull().default(sql\`'{}'::text[]\`)`
      - `requiredFields` (same)
      - `enforce` boolean not null default false
      - `createdBy` text not null
      - `createdAt`, `updatedAt`
    - Constraints:
      - `check("task_template_type_check", type in the six 0.12.0 values)`
      - `uniqueIndex("task_template_workspace_type_unique").on(workspaceId, type).where(space_id is null)`
      - `uniqueIndex("task_template_space_type_unique").on(spaceId, type).where(space_id is not null)`
- Hand order of `0047` (edit the generated file):
  1. `SET LOCAL lock_timeout = '5s';`
  2. `ALTER TABLE "task" ADD COLUMN "epic_id" text;`
  3. `CREATE INDEX "task_epic_id_idx" ...;`
  4. The task FK and CHECK.
  5. The `workspace` column and check.
  6. The `integration_settings` column.
  7. The three `CREATE TABLE` statements, then their FKs and indexes.
  - Each statement is followed by `--> statement-breakpoint`.
- `lib/status-landing.ts`:
  ```ts
  export function statusIdByRole(database: StatusDb, listId: string, role: StatusRole): Promise<string | null>;
  // one select: where list_id = ? and role = ? order by order_index, id COLLATE "C" limit 1
  ```
- `lib/services/actor-access.ts`:
  ```ts
  export function actorWorkspaceRole(actor: Actor, workspaceId: string): Promise<"OWNER" | "ADMIN" | "MEMBER" | "GUEST" | null>;
  // null for agents (actor.agent or actor.session), for a token restricted to another workspace, and for non-ACTIVE members; else getWorkspaceMembership(...).role
  ```
- Stubs that later tasks replace (names, signatures and constants are final):
  ```ts
  // lib/services/epic-service.ts (Task 5 implements)
  export const EPIC_NOT_FOUND_ERROR = "Epic not found";
  export const EPIC_NOT_EPIC_ERROR = "That task is not an epic. Set its type to epic first.";
  export const EPIC_SUBTASK_MEMBER_ERROR = "A subtask can't belong to an epic. Put its parent task in the epic.";
  export const EPIC_IN_EPIC_ERROR = "An epic can't belong to an epic.";
  export const EPIC_ARCHIVED_ERROR = "That epic is archived. Unarchive it first.";
  export const EPIC_HAS_TASKS_ERROR = "Remove its tasks from the epic first, or keep the type epic.";
  export function checkEpicForCreate(actor: Actor, input: { workspaceId: string; epicId: string | null; isSubtask: boolean; type: TaskType }): Promise<{ ok: true } | { error: string }>;
  // stub: { ok: true } when epicId is null, else { error: EPIC_NOT_FOUND_ERROR }

  // lib/services/custom-field-service.ts (Task 4 implements)
  export type CustomFieldInput = { field: string; value: unknown }; // field: id or slug
  export type ValidatedFieldValue = { fieldId: string; value: unknown };
  export function prepareCustomFieldValues(actor: Actor, where: { workspaceId: string; spaceId: string; listId: string | null }, input: CustomFieldInput[]): Promise<{ ok: true; values: ValidatedFieldValue[] } | { error: string; code?: string }>;
  // stub: [] → { ok: true, values: [] }; non-empty → { error: "Field not found" }; no query
  export function insertCustomFieldValues(tx: Pick<typeof db, "insert">, taskId: string, values: ValidatedFieldValue[]): Promise<void>;
  // final in Task 1: no-op for []; else insert custom_field_value rows (id createId, taskId, fieldId, value)

  // lib/services/card-template-service.ts (Task 6 implements)
  export const TEMPLATE_REQUIREMENTS_CODE = "TEMPLATE_REQUIREMENTS";
  export const TEMPLATE_REQUIREMENTS_ERROR = "This card type's template needs more: see missing.";
  export type TemplateMissing =
    | { kind: "section"; name: string }
    | { kind: "field"; name: "priority" | "dueDate" | "assignee" | "tags" }
    | { kind: "customField"; id: string; name: string };
  export type TemplateCheckInput = { workspaceId: string; spaceId: string; type: TaskType; description: unknown; priority: TaskPriority; dueDateEnd: string | null; assigneeIds: string[]; tagIds: string[]; fieldValues: ValidatedFieldValue[] };
  export function applyCardTemplate(input: TemplateCheckInput): Promise<{ ok: true; description: unknown } | { error: string; code: "TEMPLATE_REQUIREMENTS"; missing: TemplateMissing[] }>;
  // stub: { ok: true, description: input.description }; no query
  ```
- `task-service.ts`:
  - `CreateTaskInput` gains `epicId?: string | null; customFields?: CustomFieldInput[]`.
  - `CreateSubtaskInput` gains `customFields?: CustomFieldInput[]`.
  - `CreateResult` error arm gains `missing?: TemplateMissing[]`.
  - In both create functions, after the tag check and the outside-transaction ref lookup, in this order:
    1. `checkEpicForCreate` (`createTask` only; `isSubtask: false`).
    2. `prepareCustomFieldValues` with `{ workspaceId, spaceId, listId }`.
    3. `applyCardTemplate` (`description` replaced by its result).
  - Any error arm is returned as is.
  - In the transaction, after the tag insert: `await insertCustomFieldValues(tx, taskId, values)`.
  - The task insert gains `...(data.epicId ? { epicId: data.epicId } : {})`.
- `lib/activity-log.ts` `ActivityEventType` gains `epic_changed` and `marked_duplicate`. `describeEvent`:
  - "added this to epic #12 Checkout"
  - "moved this from epic #3 Signup to #12 Checkout"
  - "removed this from epic #12 Checkout"
  - "marked this as a duplicate of #12 Fix login and cancelled it"

- [ ] **Step 1: Write the failing tests.**
  - `pm-integrations-migration.test.ts` (journal entry `tag.endsWith("_pm_integrations")`):
    - `"starts with SET LOCAL lock_timeout"`
    - `"adds task.epic_id with an ON DELETE SET NULL self reference, its partial index and the not-self check"`
    - `"adds workspace.card_key_prefix with its pattern check"`
    - `"adds integration_settings.github_webhooks_enabled as a nullable boolean with no default"`
    - `"creates git_repository_link with a cascading workspace FK, the provider and lowercase checks and the unique (workspace_id, provider, repo_full_name)"`
    - `"creates git_webhook_delivery with the primary key (repo_link_id, delivery_id) and a received_at index"`
    - `"creates task_template with the type check and both partial unique indexes"`
    - `"is additive"`: no `DROP`, `UPDATE` or `DELETE`.
  - `status-landing.test.ts`: `"statusIdByRole renders where role = ? order by order_index, id collate C"` (SQL render, F26).
  - `actor-access.test.ts`:
    - `"actorWorkspaceRole returns the role for a web actor"`
    - `"is null for an agent and for a session"`
    - `"is null outside the token's workspace"`
  - `task-service-hooks.test.ts` (the three stub modules mocked):
    - `"createTask calls epic, custom field and template hooks in that order after the ref lookup"`
    - `"a hook error is returned and nothing is inserted"`
    - `"the template description replaces the given one"`
    - `"custom field values are inserted inside the transaction after requireTaskCapacity"`
    - `"no epicId leaves the insert payload unchanged"`
    - `"a repeated ref returns before any hook runs"`
  - `activity-descriptions.test.ts`: one assertion per new text.
- [ ] **Step 2: Run to see them fail.** Run in Docker: `pnpm vitest run db/migrations/pm-integrations-migration.test.ts lib/status-landing.test.ts lib/services/actor-access.test.ts lib/services/task-service-hooks.test.ts lib/activity-descriptions.test.ts`. Expected: FAIL.
- [ ] **Step 3: Schema, then generate.** Run in Docker: `pnpm db:generate --name pm_integrations`. Expected: `0047_pm_integrations.sql`. Hand-order it as above and read it against Ruling 21.
- [ ] **Step 4: Implement** the helpers, stubs, wiring and events.
- [ ] **Step 5: Run.** Run in Docker: `pnpm vitest run db/migrations lib && pnpm typecheck && pnpm test`. Expected: PASS. Every existing create test is unchanged (stubs make no query).
- [ ] **Step 6: Commit** `feat(pm): schema and migration 0047 for epics, card templates and GitHub bindings`.

**Acceptance:** the migration applies to a 0.13.0 database, and behavior is unchanged.

---

### Task 2: Token scope ladder

**Files:**
- Create: `lib/token-scopes.ts`, `lib/token-scopes.test.ts`.
- Modify: `lib/api-token.ts` (re-export `TOKEN_SCOPES`, `TokenScope` from `lib/token-scopes.ts`; `resolveApiToken` uses `parseTokenScope`), `lib/api-token.test.ts`, `lib/services/actor.ts` (`scope: TokenScope`), `lib/agents.ts` (`toScope` → `parseTokenScope`), `app/actions/api-token.ts` and `app/actions/agent.ts` (`z.enum(TOKEN_SCOPES)`).
- Modify: `lib/mcp/server.ts`, `lib/mcp/server.test.ts`.
- Modify UI: `components/profile/api-tokens-card.tsx` (plus its create dialog file), `components/workspace/agent-form-dialog.tsx`, `components/workspace/agents-settings.tsx`.

**Interfaces (Produces):**
```ts
export const TOKEN_SCOPES = ["read", "comment", "tasks", "write"] as const;
export type TokenScope = (typeof TOKEN_SCOPES)[number];
export function parseTokenScope(value: unknown): TokenScope; // not one of the four → "read"
export function scopeAllows(have: TokenScope, need: TokenScope): boolean; // index(have) >= index(need)
export const TOKEN_SCOPE_LABELS: Record<TokenScope, string>; // Ruling 17
export const TOKEN_SCOPE_HELP: Record<TokenScope, string>;   // Ruling 17
export const SCOPE_ERROR = "This token's scope doesn't allow this tool.";
```
- `ToolDef` gains a required `minScope: TokenScope`.
- The gate in `define` replaces `!def.readOnly && actor.scope === "read"` with: `!scopeAllows(actor.scope, def.minScope)` → `errorResult(actor.scope === "read" ? READ_ONLY_ERROR : SCOPE_ERROR)`. It still comes first.
- `SAFE_ERRORS` gains `[SCOPE_ERROR, SCOPE_ERROR]`.
- Every existing tool gets its `minScope` from Ruling 17.
- UI:
  - The scope `Select` lists the four labels, each with its help line as the option description.
  - A token or agent row shows the label.
  - New tokens default to `tasks` in the token dialog. Agents keep the default `write`.

- [ ] **Step 1: Write the failing tests.**
  - `token-scopes.test.ts`:
    - `"scopeAllows follows read < comment < tasks < write"`: all 16 pairs.
    - `"parseTokenScope maps unknown, null and admin to read"`.
  - `api-token.test.ts`:
    - `"an unknown stored scope resolves to read"`
    - `"comment and tasks tokens resolve to their scope"`
    - `"an agent's scope comes from its row"`
  - `server.test.ts`:
    - `"every tool declares minScope, and readOnly tools exactly are read"` (iterate the registered tools).
    - `"a comment token is refused tasks tools before any rate limit"` (`consumeRateLimits` not called).
    - `"a read token still gets This token is read-only."`
    - `"a tasks token is refused create_project with the scope message"`
    - `"a write token runs every tool tier"`
    - `"the scope map matches Ruling 17"` (a literal map of name → scope).
- [ ] **Step 2: Run to see them fail.** Run in Docker: `pnpm vitest run lib/token-scopes.test.ts lib/api-token.test.ts lib/mcp/server.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the lib, then the actor type, then `define` and the annotations, then the actions, then the UI.
- [ ] **Step 4: Run.** Run in Docker: `pnpm vitest run lib app && pnpm typecheck && pnpm lint:tokens && pnpm test`. Expected: PASS.
- [ ] **Step 5: Manual check** (BrowserOS neo, local instance):
  - Create a "Read and comment" token. Over MCP, `add_comment` works and `create_task` returns the scope message.
  - An agent with "Read and edit tasks" can't `create_list`.
  - Dark mode.
- [ ] **Step 6: Commit** `feat(mcp): token scope ladder read, comment, tasks, write`.

**Acceptance:** feature 15 works over MCP and in both dialogs, and old tokens behave as before.

---

### Task 3: Archive and mark-duplicate services

**Files:**
- Modify: `lib/services/task-service.ts` (append section `// ─── Archive ───`), `lib/services/task-link-service.ts` (append `markDuplicate`), `app/actions/task.ts` (`archiveTask`, `unarchiveTask` become wrappers).
- Create: `lib/services/task-archive.test.ts`, `lib/services/mark-duplicate.test.ts`.

**Interfaces:**
- Consumes: `statusIdByRole` (Task 1), `linkTasks`, `setTaskStatus`, `createComment`, `marked_duplicate`.
- Produces:
  ```ts
  // task-service.ts
  export function archiveTask(actor: Actor, taskId: string): Promise<{ ok: true; changed: boolean } | TaskServiceError>;
  export function unarchiveTask(actor: Actor, taskId: string): Promise<{ ok: true; changed: boolean } | TaskServiceError>;
  // task-link-service.ts
  export const CANCELLED_STATUS_MISSING_ERROR = "This list has no Cancelled status. Give a closed status the role cancelled first.";
  export function markDuplicate(actor: Actor, input: { taskId: string; duplicateOfTaskId: string; comment?: unknown /* Tiptap doc */ }):
    Promise<{ ok: true; changed: boolean; linked: boolean; status: { id: string; name: string; type: string }; commentId: string | null } | TaskServiceError>;
  ```
- The web wrappers keep their signatures and return `{ ok: true }` or `{ error }`.

- [ ] **Step 1: Write the failing tests.**
  - `task-archive.test.ts`:
    - `"archive needs Edit and clears the pin fields"`
    - `"archiving an archived task changes nothing and logs nothing"`
    - `"an agent write logs with withActorSource"`
    - `"a read-only token is refused"`
    - `"a trashed task is Task not found"`
    - `"refreshes the list path with the taskId only when changed"`
    - `"unarchive mirrors archive"`
  - `mark-duplicate.test.ts`:
    - `"no cancelled-role status refuses before linking"` (no write recorded)
    - `"links duplicate_of, then moves to the first cancelled status"`
    - `"a repeat changes nothing and posts no second comment"`
    - `"link errors pass through"`: chain → `DUPLICATE_CHAIN_ERROR`, other target → `DUPLICATE_ALREADY_ERROR`.
    - `"logs marked_duplicate once"`
    - `"a listless task gets the no-list error"`
- [ ] **Step 2: Run to see them fail.** Run in Docker: `pnpm vitest run lib/services/task-archive.test.ts lib/services/mark-duplicate.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** to Rulings 2 and 3.
- [ ] **Step 4: Run.** Run in Docker: `pnpm vitest run lib app/actions && pnpm typecheck && pnpm test`. Expected: PASS, and `task-scope.test.ts` is unchanged.
- [ ] **Step 5: Commit** `feat(tasks): archive and mark-duplicate services`.

**Acceptance:** the services behave exactly like the web archive, and `markDuplicate` is safe to repeat.

---

### Task 4: Custom field service

**Files:**
- Modify: `lib/services/custom-field-service.ts` (replace the stub), `app/actions/custom-field.ts` (`setCustomFieldValue`, `deleteCustomFieldValue`, `findApplicableField` move to the service; the actions become wrappers with `webActor`).
- Create: `lib/custom-fields/mcp-values.ts`, `lib/custom-fields/mcp-values.test.ts`, `lib/services/custom-field-service.test.ts`.
- `app/actions/custom-field-scope.test.ts` must pass unchanged.

**Interfaces (Produces):**
```ts
// lib/custom-fields/mcp-values.ts (pure)
export const TEXT_MAX = 5000;
export const FIELD_VALUE_MESSAGE_PATTERN = /^(Value must be (text|a number|true or false|a single option id|a list of option ids|a valid date|a user id|at least -?\d+(\.\d+)?|at most -?\d+(\.\d+)?)|Not a valid option for this field|User is not an active workspace member)$/;
export function coerceMcpValue(field: { type: CustomFieldType; config: CustomFieldConfig }, raw: unknown, me: string): { value: unknown } | { error: string };
// Ruling 4; errors are the Global Constraints strings

// lib/services/custom-field-service.ts
export const SLUG_AMBIGUOUS_ERROR: string; export const FIELD_REQUIRED_CODE = "FIELD_REQUIRED"; export const INVALID_FIELD_VALUE_CODE = "INVALID_FIELD_VALUE";
export type CustomFieldView = { id: string; slug: string; name: string; type: CustomFieldType; required: boolean; description: string | null; options?: { id: string; label: string }[]; min?: number; max?: number };
export function listApplicableFields(actor: Actor, where: { listId: string } | { taskId: string }): Promise<{ ok: true; fields: CustomFieldView[] } | TaskServiceError>; // View; non-archived; orderIndex
export function setCustomFieldValue(actor: Actor, taskId: string, fieldRef: string, value: unknown, opts?: { coerce: boolean }):
  Promise<{ ok: true; field: CustomFieldView; value: unknown; display: string; changed: boolean } | { error: string; code?: string }>;
export function deleteCustomFieldValue(actor: Actor, taskId: string, fieldRef: string): Promise<{ ok: true; changed: boolean } | { error: string; code?: string }>;
export type TaskCustomFieldView = { id: string; slug: string; name: string; type: CustomFieldType; value: unknown; display: string };
export function loadTaskCustomFields(actor: Actor, ctx: TaskContext): Promise<TaskCustomFieldView[]>; // applicable, non-archived, value ?? defaultValue; DATE as YYYY-MM-DD
// plus prepareCustomFieldValues (final) and insertCustomFieldValues (from Task 1)
```
- `setCustomFieldValue` with `opts.coerce` (MCP) runs `coerceMcpValue` first. Web calls pass ids and raw values, and `coerce` is false.
- `value === null` routes to the delete path.
- `display` uses `describeCustomFieldValue` semantics: labels, a person's name (one `user` select only for PERSON), `Yes`/`No`, the day.

- [ ] **Step 1: Write the failing tests.**
  - `mcp-values.test.ts`:
    - `"labels resolve case-insensitively to option ids"`
    - `"an ambiguous label is refused"`
    - `"MULTI_SELECT de-duplicates mixed ids and labels"`
    - `"DATE needs YYYY-MM-DD and becomes midnight UTC"`
    - `"TEXT over 5000 is refused"`
    - `"PERSON me becomes the actor"`
    - `"NUMBER rejects NaN and strings"`
  - `custom-field-service.test.ts`:
    - `"an id wins over a slug"`
    - `"a slug used by two applicable fields is refused"`
    - `"an archived field is refused"`
    - `"View-only gets Forbidden"`
    - `"a named agent without a grant gets Task not found"`
    - `"null clears and a required field returns code FIELD_REQUIRED"`
    - `"setting the same value changes nothing and logs nothing"`
    - `"agent writes log with withActorSource"`
    - `"prepareCustomFieldValues validates every value before any insert"`
    - `"more than 50 values is refused"`
    - `"loadTaskCustomFields returns default values and display text"`
  - `custom-field-scope.test.ts` passes unchanged.
- [ ] **Step 2: Run to see them fail.** Run in Docker: `pnpm vitest run lib/custom-fields lib/services/custom-field-service.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** to Ruling 4.
- [ ] **Step 4: Run.** Run in Docker: `pnpm vitest run lib app/actions && pnpm typecheck && pnpm test`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(custom-fields): custom field value service for web and MCP`.

**Acceptance:** one service sets, clears and reads values with the web's rules, and create paths insert validated values in the create transaction.

---

### Task 5: Epic service

**Files:**
- Modify: `lib/services/epic-service.ts` (replace the stub), `lib/services/task-service.ts` (`UpdateTaskPatch.epicId`, the type-change guards, the `loadTaskDetail` tail), `lib/services/task-list-service.ts` (`epicId` filter, item `epicId`), `app/actions/task.ts` (`updateTask` data `epicId`, `duplicateTask` keeps `epicId`), `app/actions/list.ts` (`duplicateList` remap).
- Create: `app/actions/epic.ts`, `lib/services/epic-service.test.ts`, `lib/services/task-service-epic.test.ts`, `app/actions/epic-scope.test.ts`.

**Interfaces (Produces):**
```ts
export type EpicRef = { id: string; seqNumber: number; title: string };
export type EpicProgress = { total: number; closed: number; hiddenCount: number };
export type EpicMember = { id: string; seqNumber: number; title: string; status: { name: string; color: string; type: string } | null; projectId: string };
export function checkEpicForCreate(...): ...; // final, Ruling 18
export function applyEpicChange(actor: Actor, ctx: TaskContext, epicId: string | null): Promise<{ ok: true; changed: boolean } | TaskServiceError>;
export function loadTaskEpic(actor: Actor, epicId: string): Promise<EpicRef | null>;
export function loadEpicProgress(actor: Actor, epicTaskId: string, workspaceId: string): Promise<{ progress: EpicProgress; members: EpicMember[] }>;
export function loadEpicSummaries(epicIds: string[], accessibleSpaceIds: readonly string[]): Promise<Map<string, EpicRef>>; // no query for []
export function searchEpics(actor: Actor, workspaceId: string, query: string, limit?: number): Promise<EpicRef[]>; // default 20, max 50, title ILIKE or #number
// app/actions/epic.ts
export async function searchEpicsAction(workspaceId: string, query: string): Promise<{ epics: EpicRef[] } | { error: string }>;
```
- `UpdateTaskPatch` gains `epicId?: string | null`. It is handled after the existing writes by `applyEpicChange`.
- Type change in `updateTask`:
  - To `epic` with an `epic_id` set → `EPIC_IN_EPIC_ERROR`.
  - From `epic` with live members → `EPIC_HAS_TASKS_ERROR`, checked before any write.
  - From `epic` with only trashed members → those members' `epic_id` is cleared in the same update.
- `loadTaskDetail` returns `epic: EpicRef | null`, and for epics `epicProgress` and `epicMembers`.
- `ListTasksFilters` gains `epicId?: string`, where `"none"` means `isNull`. `TaskListItem` gains `epicId: string | null`.

- [ ] **Step 1: Write the failing tests.**
  - `epic-service.test.ts`:
    - `"a member must be top-level and not an epic"`
    - `"the epic must be a live top-level epic in the same workspace"` (another workspace → `Epic not found`)
    - `"an archived epic is refused"`
    - `"View on the epic and Edit on the member are needed"`
    - `"a named agent without a grant on the epic's project gets Epic not found"`
    - `"retyping an epic with live members is refused"`
    - `"retyping with only trashed members clears them"`
    - `"a trashed epic reads as no epic"`
    - `"progress counts visible members and hides the rest"`
    - `"epic_changed is logged with from and to and refreshes both tasks"`
    - `"loadEpicSummaries makes no query for an empty list"`
  - `task-service-epic.test.ts`:
    - `"updateTask with epicId null removes membership"`
    - `"loadTaskDetail adds the epic select only when epic_id is set"` (select log)
    - `"no epicId means no new select for web actors"`
  - `task-list-service.test.ts`: `"epicId and none filter"`, `"items carry epicId"`.
  - `list-duplicate-limit.test.ts` harness: `"duplicateList remaps epic_id to the copied epic"`.
  - `epic-scope.test.ts`: `"searchEpicsAction is Unauthorized without a session"`.
- [ ] **Step 2: Run to see them fail.** Run in Docker: `pnpm vitest run lib/services/epic-service.test.ts lib/services/task-service-epic.test.ts lib/services/task-list-service.test.ts app/actions`. Expected: FAIL.
- [ ] **Step 3: Implement** to Ruling 18.
- [ ] **Step 4: Run.** Run in Docker: `pnpm vitest run lib app && pnpm typecheck && pnpm test`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(tasks): epics as parents`.

**Acceptance:** a card can join, leave and move between epics within the rules, and readers never show a trashed or hidden epic.

---

### Task 6: Card template service and enforcement

**Files:**
- Create: `lib/card-templates.ts` (+ test), `app/actions/card-template.ts`, `app/actions/card-template-scope.test.ts`, `lib/services/card-template-service.test.ts`, `lib/services/task-service-template.test.ts`.
- Modify: `lib/services/card-template-service.ts` (replace the stub), `app/actions/task.ts` (`createTask` and `createSubtask` wrappers map `code === TEMPLATE_REQUIREMENTS_CODE` to `{ error: templateRequirementsMessage(missing) }`).
- Modify the queue fixtures (insert `[]` at the template lookup, Ruling 19a) in every existing test that drives `createTask` / `createSubtask` past the outside-transaction ref lookup. Find them with `grep -rln "createTask\|createSubtask" lib/services/*.test.ts app/actions/*.test.ts`.

**Interfaces (Produces):**
```ts
// lib/card-templates.ts (pure)
export const REQUIRED_FIELD_KEYS = ["priority", "dueDate", "assignee", "tags"] as const;
export const TEMPLATE_NAME_MAX = 80; export const MAX_REQUIRED_SECTIONS = 20; export const SECTION_NAME_MAX = 200;
export function isEmptyDoc(doc: unknown): boolean;
export function sectionText(doc: unknown, heading: string): string | null; // null = no such heading; whitespace-collapsed text
export function headingTexts(doc: unknown): string[];
export function missingRequirements(input: { template: { body: unknown; requiredSections: string[]; requiredFields: string[] }; description: unknown; priority: string; dueDateEnd: string | null; assigneeIds: string[]; tagIds: string[]; setFieldIds: Set<string>; fieldNames: Map<string, string> }): TemplateMissing[];
export function templateRequirementsMessage(missing: TemplateMissing[]): string; // "This card type's template needs: A, Priority."
// card-template-service.ts
export type CardTemplateView = { id: string; scope: "project" | "workspace"; type: TaskType; name: string; body: unknown; requiredSections: string[]; requiredFields: string[]; enforce: boolean; updatedAt: string };
export function listCardTemplates(actor: Actor, where: { projectId: string } | { workspaceId: string }): Promise<{ ok: true; templates: CardTemplateView[] } | TaskServiceError>;
// projectId: View; per type the effective one (project wins). workspaceId: Owner/Admin; workspace rows only.
export function saveCardTemplate(actor: Actor, input: { workspaceId: string; projectId: string | null; type: TaskType; name: string; body: unknown; requiredSections: string[]; requiredFields: string[]; enforce: boolean }): Promise<{ ok: true; template: CardTemplateView } | TaskServiceError>; // upsert on the scope's unique index
export function deleteCardTemplate(actor: Actor, templateId: string): Promise<{ ok: true } | TaskServiceError>;
export function applyCardTemplate(...): ...; // final; one select (Ruling 16); a second select of custom field names only when a customField requirement exists
// app/actions/card-template.ts: listCardTemplatesAction(where), saveCardTemplateAction(input), deleteCardTemplateAction(templateId), each "Unauthorized" without a session
```
- Writes refuse non-web actors with `"Forbidden"`.
- A project write needs `actorCheckSpaceAccess(..., "full_access")`. A workspace write needs `actorWorkspaceRole` OWNER/ADMIN.
- Writes refresh `/${ws}/${space}/settings/card-templates` or `/${ws}/settings/card-templates`.

- [ ] **Step 1: Write the failing tests.**
  - `card-templates.test.ts`:
    - `"a section ends at the next heading of the same or higher level"`
    - `"a section equal to the template's text is missing"`
    - `"an empty doc is empty"`
    - `"each required field key is checked"`
    - `"the web message lists the missing names"`
  - `card-template-service.test.ts`:
    - `"the project template wins"`
    - `"a required section without a heading in the body is refused"`
    - `"a list-scoped custom field is refused"`
    - `"Full Access for project, Owner/Admin for workspace"`
    - `"an MCP actor can't write"`
    - `"delete removes it and refreshes"`
  - `task-service-template.test.ts`:
    - `"an empty description gets the template body"`
    - `"enforce refuses with missing and writes nothing"`
    - `"a repeated ref returns the existing task before the template check"`
    - `"duplicateTask, duplicateList and bulkImportTasks are exempt"` (no template select in their select log)
    - `"the web create wrapper returns the message"`
  - `card-template-scope.test.ts`: `"each action is Unauthorized without a session"`.
- [ ] **Step 2: Run to see them fail.** Run in Docker: `pnpm vitest run lib/card-templates.test.ts lib/services/card-template-service.test.ts lib/services/task-service-template.test.ts app/actions/card-template-scope.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement**, then fix the listed fixtures.
- [ ] **Step 4: Run.** Run in Docker: `pnpm vitest run lib app && pnpm typecheck && pnpm test`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(tasks): per-type card templates with required sections and fields`.

**Acceptance:** templates fill empty descriptions and, with Enforce, block incomplete creates for every actor with a precise `missing` list.

---

### Task 7: GitHub bindings, secrets, switch, card key prefix (backend)

**Files:**
- Create: `lib/git/github-repo.ts`, `lib/git/card-keys.ts` (+ tests), `lib/services/git-binding-service.ts` (+ test), `app/actions/git-integration.ts`, `app/actions/git-integration-scope.test.ts`.
- Modify: `lib/env.ts` (`GITHUB_WEBHOOKS_ENABLED: z.preprocess((v) => v === "true" || v === "1", z.boolean())`), `lib/integration-settings.ts` (`isGithubWebhooksEnabled`, summary `github: { enabled }`) + test, `app/actions/integrations.ts` (`github?: { enabled?: unknown }`, audit `github (webhooks on|off)`) + test.

**Interfaces (Produces):**
```ts
// lib/git/github-repo.ts
export function normalizeRepoFullName(raw: string): string | null; // owner/name or https://github.com/owner/name(.git)?; lowercased
// lib/git/card-keys.ts
export const CARD_KEY_PREFIX_PATTERN = /^[A-Z]{2,10}$/;
export const CARD_KEY_PREFIX_ERROR = "The card key prefix is 2 to 10 letters A to Z, for example KAN.";
export function normalizeCardKeyPrefix(raw: string): string | null; // trim, uppercase, test pattern
export function formatCardKey(prefix: string, seqNumber: number): string;
export function extractCardKeys(prefix: string, texts: string[], max?: number): number[];  // Ruling 8, distinct, max 10
export function extractClosingKeys(prefix: string, text: string): number[];
// lib/services/git-binding-service.ts
export const MAX_REPOSITORIES_PER_WORKSPACE = 20; export const SECRET_GRACE_MS = 86_400_000;
export type RepoBindingView = { id: string; repoFullName: string; autoStatus: boolean; webhookUrl: string; lastDeliveryAt: string | null; secretReadable: boolean; previousSecretActiveUntil: string | null; createdAt: string };
export function generateWebhookSecret(): string;
export function listRepoBindings(actor: Actor, workspaceId: string): Promise<{ ok: true; bindings: RepoBindingView[] } | TaskServiceError>;
export function connectRepository(actor: Actor, workspaceId: string, repo: string): Promise<{ ok: true; binding: RepoBindingView; secret: string } | TaskServiceError>;
export function regenerateWebhookSecret(actor: Actor, bindingId: string): Promise<{ ok: true; secret: string; previousActiveUntil: string } | TaskServiceError>;
export function revokePreviousSecret(actor: Actor, bindingId: string): Promise<{ ok: true } | TaskServiceError>;
export function setAutoStatus(actor: Actor, bindingId: string, on: boolean): Promise<{ ok: true } | TaskServiceError>;
export function removeRepository(actor: Actor, bindingId: string): Promise<{ ok: true } | TaskServiceError>;
export function setCardKeyPrefix(actor: Actor, workspaceId: string, prefix: string | null): Promise<{ ok: true; prefix: string | null } | TaskServiceError>;
export type WebhookBinding = { id: string; workspaceId: string; repoFullName: string; autoStatus: boolean; cardKeyPrefix: string | null; secrets: string[] };
export function loadBindingForWebhook(id: string): Promise<WebhookBinding | null | "unreadable">; // joins workspace (status ACTIVE) for the prefix
export function claimDelivery(bindingId: string, deliveryId: string): Promise<boolean>;
export function releaseDelivery(bindingId: string, deliveryId: string): Promise<void>;
export function touchBindingDelivery(bindingId: string, at: Date): Promise<void>;
// app/actions/git-integration.ts: one action per service write plus listRepoBindingsAction; "Unauthorized" without a session
```
- Every service write:
  - Needs `actorWorkspaceRole` OWNER/ADMIN, else `"Forbidden"`.
  - Resolves the binding's workspace from its row; another workspace's id gives `"Repository not found"`.
  - Calls `refreshWorkspace(ws, [`/${ws}/settings/integrations`])`. `setCardKeyPrefix` calls `refreshWorkspace(ws)` (the layout).
- Connect and regenerate need `isGithubWebhooksEnabled()`, and consume `github-secret:<userId>` before generating.

- [ ] **Step 1: Write the failing tests.**
  - `card-keys.test.ts`:
    - `"matches KAN-12 in feature/kan-12-login, a title and a body"`
    - `"does not match XKAN-12, KAN-12a or KAN-"`
    - `"drops leading zeros and duplicates and caps at 10"`
    - `"closing keywords: Fixes KAN-3, closes: kan-4, resolved KAN-5"`
    - `"a prefix needs 2 to 10 letters"`
  - `github-repo.test.ts`:
    - `"accepts owner/name and repo URLs with .git"`
    - `"rejects spaces, three segments and 101-character parts"`
  - `git-binding-service.test.ts`:
    - `"connect stores only ciphertext and returns the secret once"` (row value differs from the secret; `decryptSecret` gives it back)
    - `"a duplicate repository and the 21st are refused"`
    - `"regenerate keeps the old secret for 24 hours and revoke ends it"`
    - `"loadBindingForWebhook returns both secrets inside the grace window and only the current one after it"`
    - `"an undecryptable secret reads unreadable"`
    - `"members and agents are Forbidden"`
    - `"switch off refuses connect and regenerate but allows remove"`
    - `"the secret is never logged"` (console spy)
    - `"claimDelivery is true once per binding and delivery"`
  - `integration-settings.test.ts`: `"github switch: DB true/false wins, null falls back to GITHUB_WEBHOOKS_ENABLED, then off"`.
  - `integrations` action test: `"github.enabled must be boolean"`.
  - `git-integration-scope.test.ts`: `"each action is Unauthorized without a session"`.
- [ ] **Step 2: Run to see them fail.** Run in Docker: `pnpm vitest run lib/git lib/services/git-binding-service.test.ts lib/integration-settings.test.ts app/actions`. Expected: FAIL.
- [ ] **Step 3: Implement** to Rulings 6, 7, 8 and 13.
- [ ] **Step 4: Run.** Run in Docker: `pnpm vitest run lib app && pnpm typecheck && pnpm test`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(github): repository bindings, webhook secrets and card key prefix`.

**Acceptance:** admins can bind repositories, see a secret once, rotate it with grace and set a prefix. The switch resolves DB → `.env` → off.

---

### Task 8: GitHub webhook receiver, effects, system author, prune job

**Files:**
- Create:
  - `lib/git/github-signature.ts` (+ test), `lib/git/github-events.ts` (+ test), `lib/git/webhook-handler.ts` (+ test).
  - `lib/services/git-effects-service.ts` (+ test), `lib/services/system-writer.ts`.
  - `app/api/integrations/github/[repoLinkId]/webhook/route.ts` (+ `route.test.ts`).
  - `lib/worker/handlers/git-delivery-prune.ts` (+ test).
- Modify:
  - `lib/services/task-service.ts`: extract `commitStatusChange` from `setTaskStatus`; add `applySystemStatusChange`.
  - `lib/services/task-link-service.ts`: extract `upsertExternalLinkRow`.
  - `lib/author.ts` (+ test).
  - `app/actions/task.ts` (`getTaskActivity` display), `app/api/me/notifications/route.ts` (+ test), `lib/services/notification-service.ts`.
  - `lib/worker/job-types.ts`, `ensure-queues.ts`, `job-descriptions.ts`, `boss.ts`, `job-types.test.ts`.
  - The activity feed filter (`matchesAuthorFilter`).

**Interfaces (Produces):**
```ts
// lib/git/github-signature.ts
export function verifyGithubSignature(rawBody: Uint8Array, header: string | null, secrets: readonly string[]): boolean; // Ruling 9
// lib/git/github-events.ts
export const STALE_EVENT_MS = 7 * 86_400_000;
export type GithubPullRequestEvent = { kind: "pull_request"; action: "opened" | "reopened" | "edited" | "ready_for_review" | "converted_to_draft" | "closed"; repo: string /* lower */; repoDisplay: string; number: number; title: string /* ≤500 */; body: string /* ≤65536 */; headRef: string; draft: boolean; merged: boolean };
export type GithubBranchEvent = { kind: "branch_created"; repo: string; repoDisplay: string; branch: string };
export type ParsedGithubEvent = { kind: "ping" } | { kind: "ignored"; reason: "event" | "action" | "stale" } | GithubPullRequestEvent | GithubBranchEvent;
export function parseGithubEvent(eventName: string, payload: unknown, receivedAt: Date): ParsedGithubEvent;
export function payloadRepo(payload: unknown): string | null; // lowercased repository.full_name
// lib/services/system-writer.ts
export type SystemWriter = { userId: "system:github"; displayName: "GitHub"; meta: { source: "github"; delivery: string } };
export function githubWriter(deliveryId: string): SystemWriter;
// task-service.ts
export function applySystemStatusChange(input: { taskId: string; workspaceId: string; statusId: string; writer: SystemWriter; extraMeta: Record<string, unknown> }): Promise<{ changed: boolean }>;
// task-link-service.ts
export function upsertExternalLinkRow(input: { taskId: string; workspaceId: string; kind: "pull_request" | "branch"; url: string; externalId: string; title: string | null; state: PrState | null; provider: "github" }, writer: SystemWriter | { userId: string; agentId: string | null; meta: Record<string, unknown> }): Promise<{ created: boolean; changed: boolean; skipped: boolean }>;
// git-effects-service.ts
export function applyGithubEvent(binding: WebhookBinding, event: GithubPullRequestEvent | GithubBranchEvent, deliveryId: string): Promise<{ changedTaskIds: string[] }>; // Ruling 11, refreshes each changed task
// lib/git/webhook-handler.ts
export function handleGithubWebhook(request: Request, repoLinkId: string): Promise<Response>; // Ruling 9 table
// lib/author.ts
export const SYSTEM_ACTORS: Readonly<Record<string, { name: string }>>; export function isSystemActorId(id: string | null | undefined): boolean;
// AuthorType = "human" | "agent" | "system"; authorDisplay(f & { userId?: string | null })
// worker
// JOB_NAMES.GIT_DELIVERY_PRUNE = "git.delivery-prune"; GIT_DELIVERY_PRUNE_CRON = "45 3 * * *"; queue { expireInSeconds: 300, policy: "exclusive", retryLimit: 0 }
export function pruneWebhookDeliveries(now?: Date): Promise<number>; // received_at < now - 8 days, batches of 5000, at most 20
```
- The route: `export const runtime = "nodejs"`. `POST` → `handleGithubWebhook(request, (await params).repoLinkId)`. `GET` → 405.
- Description: `"Deletes GitHub webhook delivery ids older than 8 days. Repeats inside that window are ignored; older events are ignored as stale."`

- [ ] **Step 1: Write the failing tests.**
  - `github-signature.test.ts`:
    - `"accepts GitHub's documented example"`: secret `"It's a Secret to Everybody"`, body `"Hello, World!"`, header `sha256=757107ea0eb2509fc211221cce984b8a37570b6d7586c22c46f4379c8b043e17`.
    - `"rejects a wrong secret, a wrong length, a non-hex value and a missing prefix"`
    - `"accepts the previous secret"`
    - `"uses timingSafeEqual"` (spy)
  - `github-events.test.ts`:
    - `"maps the six PR actions and ignores others"`
    - `"a create of a tag is ignored"`
    - `"an event updated 8 days ago is stale"`
    - `"create with pushed_at as epoch seconds"`
    - `"truncates title and body"`
  - `webhook-handler.test.ts`:
    - One test per row of the Ruling 9 table, with the exact status and body.
    - `"a wrong signature is 401 and writes nothing"`
    - `"a second delivery with the same id is a no-op"`
    - `"an event older than 7 days is ignored as stale"`
    - `"a failed apply releases the claim so a redelivery runs"`
    - `"the per-binding limit counts only verified requests"`
    - `"the limiter down is 503 for the binding limit and allowed for the IP limit"`
    - `"never logs the body, the signature or the secret"`
  - `git-effects-service.test.ts`:
    - `"matching reads only the binding's workspace"`
    - `"opened moves todo to the first in_review status and links the PR open"`
    - `"a draft PR links as draft and moves nothing"`
    - `"merged with Fixes KAN-3 moves to done, without a keyword only the state changes"`
    - `"never moves out of done, cancelled or waiting_on_owner"`
    - `"no role on an ACTIVE status is left alone"`
    - `"auto_status off links only"`
    - `"an archived task is linked, not moved"`
    - `"a branch create links the branch and moves todo to in_progress"`
    - `"the 51st link is skipped without error"`
    - `"a link a person added (same external_id) is updated, not duplicated"`
    - `"activity rows carry user system:github and source github with the delivery"`
    - `"watchers get GitHub moved notifications"`
    - `"refreshWorkspace runs once per changed task"`
  - `task-service.test.ts`: `"setTaskStatus web select and write order is unchanged after the extraction"`.
  - `author.test.ts`: `"system:github displays as GitHub with type system"`, `"the people and agents filters exclude system rows"`.
  - notifications `route.test.ts`: `"a system actor reads actorType system and name GitHub"`.
  - `git-delivery-prune.test.ts`: `"deletes rows older than 8 days in batches"`.
  - `job-types.test.ts`: `"git.delivery-prune has a queue, a description, a schedule and a handler"`.
- [ ] **Step 2: Run to see them fail.** Run in Docker: `pnpm vitest run lib/git lib/services/git-effects-service.test.ts lib/author.test.ts lib/worker app/api`. Expected: FAIL.
- [ ] **Step 3: Implement** to Rulings 5 and 9 to 15.
- [ ] **Step 4: Run.** Run in Docker: `pnpm vitest run lib app && pnpm typecheck && pnpm test`. Expected: PASS.
- [ ] **Step 5: Manual check** (local instance, GitHub not needed):
  - Bind `acme/web` and set the prefix `KAN`.
  - Sign a saved `pull_request` payload with `openssl dgst -sha256 -hmac <secret>` and `curl` it to the webhook URL with `X-GitHub-Event: pull_request` and `X-GitHub-Delivery: test-1`.
  - The card shows the PR and moves to In Review live.
  - Repeat it: the answer is `duplicate`.
  - Change one byte: 401.
- [ ] **Step 6: Commit** `feat(github): webhook receiver with signature, replay and isolation checks, and auto-status`.

**Acceptance:** feature 13 works end to end inside one workspace, and every security row of Review Focus 1 and 2 has a passing test.

---

### Task 9: MCP tools

**Files:** Modify `lib/mcp/server.ts`, `lib/mcp/server.test.ts`.

**Interfaces:**
- Consumes the Produces blocks of Tasks 2 to 6. Signatures are in the table "Final MCP tool signatures" below. Exact descriptions are given there or in the steps.
- Shared fields:
  ```ts
  const customFieldValueField = z.union([z.string().max(5000), z.number(), z.boolean(), z.array(z.string().max(200)).max(100), z.null()]);
  const customFieldsField = z.record(z.string().min(1).max(200), customFieldValueField).optional()
    .describe("Custom field values by field id or slug (list_custom_fields). Values as in set_custom_field.");
  ```
- `create_task` / `create_subtask`:
  - More than 50 keys → `errorResult("Pass at most 50 custom fields.")`.
  - Keys map to `CustomFieldInput[]`.
  - A `TEMPLATE_REQUIREMENTS` code → `errorResult(JSON.stringify({ error: TEMPLATE_REQUIREMENTS_ERROR, code: "TEMPLATE_REQUIREMENTS", missing }, null, 2))`.
- `serviceError` maps:
  - `code === "FIELD_REQUIRED"` → `"This field is required and can't be cleared."`.
  - `code === "INVALID_FIELD_VALUE"` → the message when `FIELD_VALUE_MESSAGE_PATTERN` matches, else the generic error.
- `SAFE_ERRORS` gains every new error string of Global Constraints that a service returns, each mapped to itself.
- `CONTENT_NOTICE` adds `customFields[].value and display, epic.title`.
- `get_task` adds:
  - `key`: `formatCardKey(prefix, seq)` when the workspace has a prefix, else null. The prefix is read in the same `getTask` workspace data, or one select after all others.
  - `epic`, `epicProgress`, `customFields` (`loadTaskCustomFields`).
- New tools: all `idempotent: true` where written, none `creates` or `destructive`. The count is N + 6.
- Description texts:
  - `mark_duplicate`: "Mark taskId as a duplicate of duplicateOfTaskId: it links them (duplicate_of, as link_tasks does) and moves taskId to its list's first status with role cancelled. Nothing changes when that list has no cancelled-role status. comment (Markdown) is posted on taskId the first time only. Needs Edit on taskId's project and View on the original. Safe to repeat."
  - `archive_task`: "Archive a task, as Archive in the app does: it leaves boards and search but keeps everything; unarchive_task brings it back. Needs Edit permission. Safe to repeat. Tasks can't be deleted over MCP."
  - `unarchive_task`: "Bring back an archived task (see archive_task). Needs Edit permission. Safe to repeat."
  - `list_custom_fields`: "List the custom fields that apply to a list (listId) or to a task's list (taskId); give exactly one. Items have id, slug, name, type (TEXT, NUMBER, CHECKBOX, SINGLE_SELECT, MULTI_SELECT, DATE, PERSON), required, description, options [{ id, label }] for selects and min and max for numbers. Use the id or slug with set_custom_field and create_task customFields. Returns { items, nextCursor: null }."
  - `set_custom_field`: "Set one custom field on a task. field is the id or slug from list_custom_fields. value by type: TEXT a string (max 5000), NUMBER a number, CHECKBOX true or false, SINGLE_SELECT an option id or label, MULTI_SELECT a list of option ids or labels, DATE YYYY-MM-DD, PERSON a userId from list_members or me. null clears it; a required field can't be cleared. Needs Edit permission. Safe to repeat."
  - `list_card_templates`: "List the card templates that apply to a project, at most one per card type (the project's own wins over the workspace's). body is the Markdown a new card of that type starts with when you send no description. When enforce is true, create_task and create_subtask refuse a card of that type until every requiredSections heading has its own text (not the template's) and every requiredFields entry is set (priority, dueDate, assignee, tags, customField:<id>); the refusal lists them in missing. Call it before creating typed cards. Returns { items, nextCursor: null }."
  - Appended sentences:
    - `create_task`: "Card templates (list_card_templates) may fill an empty description and require sections and fields. customFields sets field values by id or slug. epicId puts the task in an epic: a top-level task of type epic in the same workspace."
    - `create_subtask`: "Card templates and customFields work as on create_task."
    - `update_task`: "epicId moves the task into an epic, or null takes it out (top-level, non-epic tasks only)."
    - `list_tasks`: "epicId lists an epic's tasks; none lists tasks in no epic."
    - `get_task`: "It also returns key (like KAN-123, for branch names and pull requests, when the workspace has a card key prefix), epic, epicProgress (epics only) and customFields."
- The "Nothing to update" check of `update_task` includes `epicId`.

- [ ] **Step 1: Write the failing tests** (services mocked):
  - `"tool count is N + 6"`
  - `"the six new tools have minScope per Ruling 17 and the right annotations"`
  - `"mark_duplicate converts the comment and returns changed, linked, status, commentId"`
  - `"archive_task and unarchive_task return archived and changed"`
  - `"list_custom_fields needs exactly one of listId or taskId"`
  - `"set_custom_field passes coerce true and maps FIELD_REQUIRED and value messages"`
  - `"an unknown validator message becomes the generic error"`
  - `"create_task passes customFields and epicId; 51 keys are refused"`
  - `"create_task returns the missing list as JSON on TEMPLATE_REQUIREMENTS"`
  - `"update_task with only epicId is not Nothing to update"`
  - `"list_tasks passes epicId and items carry epicId"`
  - `"get_task returns key, epic, epicProgress and customFields"`
  - `"list_card_templates returns Markdown bodies"`
  - `"every new service message is in SAFE_ERRORS"`
- [ ] **Step 2: Run to see them fail.** Run in Docker: `pnpm vitest run lib/mcp/server.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** to the table.
- [ ] **Step 4: Run.** Run in Docker: `pnpm vitest run lib/mcp && pnpm typecheck && pnpm test`. Expected: PASS.
- [ ] **Step 5: Manual check** (Claude Code against a local instance):
  - `mark_duplicate` on a full_workflow list goes to Cancelled.
  - `set_custom_field` by label.
  - `create_task` with an enforced template returns `missing`.
  - `epicId`, `archive_task`.
  - A `comment` token is refused `create_task`.
- [ ] **Step 6: Commit** `feat(mcp): duplicates, archive, custom fields, card templates and epics`.

**Acceptance:** features 11, 12, 14 and 16 are usable over MCP with the exact signatures below.

---

### Task 10 (UI): Epics and card key

**Files:**
- Create: `components/task/epic-picker.tsx`, `components/task/epic-chip.tsx`, `components/task/epic-tasks.tsx`, `components/task/card-key-chip.tsx`.
- Modify: `components/task/task-detail-panel.tsx`, `app/(app)/[workspaceId]/task/[taskId]/_components/task-detail-page.tsx`, the List page loader (`loadEpicSummaries(epicIds, accessibleSpaceIds)` after every existing load; `workspace.cardKeyPrefix`), `list-view.tsx`, `board-view.tsx`, `components/task/task-list-row.tsx`, `lib/filters/task-filter.ts` (+ test).

**Interfaces:**
- Consumes: Task 5 (`EpicRef`, `searchEpicsAction`, the `updateTask` web action with `epicId`, detail `epic` / `epicProgress` / `epicMembers`).
- Produces:
  - `EpicPicker({ workspaceId, value: EpicRef | null, onChange(epic: EpicRef | null), disabled })`: a `Popover` with a search `Input` and results, plus "No epic". Task 11 reuses it.
  - `EpicChip({ epic })`.
  - `EpicTasks({ workspaceId, members, progress })`: rows like the 0.12.0 Links rows, a `progress` bar (`closed / total`), and the hidden-count line.
  - `CardKeyChip({ value })`: monospace, copies with toast "Copied".
- `FilterableTask` gains `epicId?: string | null`. `TaskFilterState` gains `epicFilter?: string[]`, where `"none"` matches `null`. The filter is persisted in the view prefs.

- [ ] **Step 1: Write the failing tests.** `task-filter.test.ts`: `"epicFilter matches ids and none"`, `"no epicFilter changes nothing"`.
- [ ] **Step 2: Run to see them fail.** Run in Docker: `pnpm vitest run lib/filters/task-filter.test.ts`. Expected: FAIL.
- [ ] **Step 3: Build** the components, then the detail panel and page, then the loader, rows and cards, then the facet.
- [ ] **Step 4: Static checks.** Run in Docker: `pnpm typecheck && pnpm lint:tokens && pnpm exec biome check <touched files> && pnpm test`. Expected: PASS.
- [ ] **Step 5: Manual check** (BrowserOS neo):
  - Put two cards in an epic from the panel; the chips show live.
  - The epic's detail shows the progress bar.
  - Trash the epic: the chips disappear. Restore it: they return.
  - A member in a private project shows "+1 in projects you can't open".
  - The key chip copies `KAN-7`.
  - Dark mode, narrow width.
- [ ] **Step 6: Commit** `feat(tasks): epics and card keys on task views`.

**Acceptance:** feature 16 is visible and editable on the web within each viewer's access.

---

### Task 11 (UI): Card templates, create modal, settings nav

**Files:**
- Create:
  - `components/task/card-template-editor.tsx`, `components/space/card-templates-settings.tsx`, `components/workspace/card-templates-settings.tsx`.
  - `app/(app)/[workspaceId]/[spaceId]/settings/card-templates/page.tsx` (`requireSpaceSettingsPage()`).
  - `app/(app)/[workspaceId]/settings/card-templates/page.tsx` (`requireWorkspaceAdminPage()`).
- Modify:
  - `components/task/create-task-modal.tsx`.
  - `components/space/space-settings-nav.tsx` ("Card templates").
  - `components/workspace/settings-nav.tsx` + `app/(app)/[workspaceId]/settings/layout.tsx`: "Card templates" always; "Integrations" when `showIntegrations={await isGithubWebhooksEnabled()}`.
  - `app/page-auth-guards.test.ts` (the 2 pages).

**Interfaces:**
- Consumes: Task 6 actions, `REQUIRED_FIELD_KEYS`, `headingTexts`; `EpicPicker` (Task 10); `CustomFieldEditor`; `TaskDescriptionEditor` (no `imageUpload`).
- Produces:
  - `CardTemplateEditor({ scope, template | null, type, customFields, onSaved })`:
    - Name `Input`.
    - Body `TaskDescriptionEditor`.
    - "Required sections": a `Checkbox` per heading in the body.
    - "Required fields": `Checkbox`es for Priority, Due date, Assignee, Tags, plus applicable custom fields.
    - Enforce `Switch`, Save.
    - Delete through a `Dialog` (Global Constraints copy).
  - The settings pages show one tab per type (`TaskTypeBadge withLabel`). The project page marks an inherited workspace template with the "Workspace template" badge and lets the user create a project override.
  - Create modal:
    - Loads the effective templates with `listCardTemplatesAction({ projectId })` when it opens.
    - When the Type changes and the description is empty or still equals the previous template's body, it sets the new template body.
    - For enforced templates, it shows a muted "Required: …" line and renders `CustomFieldEditor` for each required custom field, sending `customFields`.
    - An "Epic" row with `EpicPicker` sends `epicId`.
    - Server errors toast.

- [ ] **Step 1: Build** the editor and the two pages, then the nav, then the modal.
- [ ] **Step 2: Static checks.** Run in Docker: `pnpm typecheck && pnpm lint:tokens && pnpm exec biome check <touched files> && pnpm vitest run app/page-auth-guards.test.ts && pnpm test`. Expected: PASS.
- [ ] **Step 3: Manual check** (BrowserOS neo):
  - Create a Bug template with "Steps to reproduce" required and Priority required, with Enforce on.
  - The modal prefills it when the Type is set to Bug.
  - Saving untouched shows the toast listing both. Filling them creates the card.
  - A List quick-add of a Bug shows the toast.
  - A project override wins over the workspace template.
  - A View-only member can't open the page.
  - Dark mode.
- [ ] **Step 4: Commit** `feat(tasks): card template settings and create-modal prefill`.

**Acceptance:** feature 14 is configurable and usable on the web.

---

### Task 12 (UI): Orbit switch, workspace Integrations page, card key prefix

**Files:**
- Create:
  - `app/(orbit)/orbit/settings/github/page.tsx` (`requireAdmin()`), `components/orbit/settings/github-webhooks-settings-form.tsx` (pattern of `mcp-settings-form.tsx`).
  - `app/(app)/[workspaceId]/settings/integrations/page.tsx` (`requireWorkspaceAdminPage()`, `notFound()` when the switch is off), `components/workspace/github-integration-settings.tsx`, `components/workspace/card-key-prefix-form.tsx`.
- Modify: `app/(orbit)/orbit/settings/page.tsx` (section with `GithubLogoIcon`), `app/(app)/[workspaceId]/settings/general/page.tsx` (prefix form), `app/page-auth-guards.test.ts` (its 2 pages).

**Interfaces:**
- Consumes: Task 7 actions and the `RepoBindingView` type.
- Produces the Integrations page:
  - Repository rows with: name, the "Move cards automatically" `Switch`, last delivery (relative time or "No deliveries yet"), secret status ("Secret unreadable: regenerate it." in `text-error`), grace note, and the buttons Regenerate / Stop accepting the old secret / Remove (`Dialog` confirm).
  - "Connect repository" `Dialog` with an `Input` "owner/name".
  - The one-time secret `Dialog` shows the Webhook URL and the secret, each with a copy button, plus the Global Constraints body copy. Closing it clears the secret from state.

- [ ] **Step 1: Build** the Orbit page and form, then the prefix form, then the Integrations page.
- [ ] **Step 2: Static checks.** Run in Docker: `pnpm typecheck && pnpm lint:tokens && pnpm exec biome check <touched files> && pnpm vitest run app/page-auth-guards.test.ts && pnpm test`. Expected: PASS.
- [ ] **Step 3: Manual check** (BrowserOS neo):
  - Turn the switch on in Orbit; Integrations appears.
  - Connect a repository; the secret shows once. Reload: it is gone.
  - Regenerate: the grace note shows. Stop accepting the old secret: the note goes.
  - Remove: confirm dialog.
  - Set the prefix to `kan`: it saves as `KAN` and the detail shows `KAN-1`. `KAN1` is refused with the copy.
  - Switch off: the page 404s and the nav item hides.
  - Dark mode.
- [ ] **Step 4: Commit** `feat(github): Orbit switch, workspace integrations page and card key prefix`.

**Acceptance:** an instance admin and a workspace admin can set up feature 13 without touching `.env`.

---

### Task 13: Docs and CLAUDE.md

**Files:**
- Create: `docs/git-integration.md`.
- Modify: `docs/mcp.md`, `docs/mcp-user-guide.md`, `docs/integrations.md`, `docs/task-model.md`, `docs/permission-model.md`, `docs/agents.md`.
- `CLAUDE.md`: the docs-writer applies the block below (0.11.0 ruling) and adds `docs/git-integration.md` to the Feature Docs table.

**Content:**
- `docs/git-integration.md`:
  - Setup: Orbit switch or `GITHUB_WEBHOOKS_ENABLED`; prefix; connect; the GitHub steps.
  - Card keys and closing keywords.
  - The effects and auto-status table (Ruling 11).
  - Security: signature, replay window, rotation and grace, rate limits, logging, isolation, `APP_SECRET` rotation → regenerate.
  - The response code table (Ruling 9).
  - Troubleshooting by GitHub delivery status.
  - Tests table.
- `docs/mcp.md` new "## 17. PM integrations (0.14.0)":
  - The six tools, the changed params and outputs, the scope ladder and tool map (Ruling 17), the template `missing` JSON shape.
  - Update the §5.1 tool list and the delete/archive rule sentence (`archive_task` / `unarchive_task` mirror the web).
  - The count N + 6.
- `docs/mcp-user-guide.md` "## Epics, templates and fields": `list_card_templates` → `create_task` with sections and `customFields` and `epicId` → `set_custom_field` → `mark_duplicate`. Plus choosing a token scope.
- `docs/integrations.md`: § "GitHub webhooks switch" (DB → `.env` → off); webhook secrets in the `APP_SECRET` rotation section.
- `docs/task-model.md`: § Epics (Ruling 18, F25 note), § Card templates (Ruling 16), § Migrations (0047).
- `docs/permission-model.md`:
  - Project table: Edit gains "put tasks in epics, set custom field values"; Full Access gains "project card templates".
  - Workspace: Owner/Admin "workspace card templates, GitHub repositories, card key prefix".
  - Token scopes section.
- `docs/agents.md`: agent scopes use the ladder.

**Proposed CLAUDE.md block** (new section after "### Card Type, Refs, Links and Status Roles"):

```markdown
### Epics, Card Templates, Token Scopes and GitHub
- **Epics:** `task.epic_id` (self FK, `ON DELETE SET NULL`). Members are top-level non-epic tasks; the epic is a live top-level `type = 'epic'` task in the same workspace. Readers treat an epic that is trashed, not an epic, or in a project the viewer can't open as "no epic". Logic in `lib/services/epic-service.ts`. One level of subtasks stays the rule.
- **Card templates:** `task_template` (project row wins over workspace row, one per type). `applyCardTemplate` runs in `createTask`/`createSubtask` for every actor: empty description gets the body; `enforce` refuses with `code: "TEMPLATE_REQUIREMENTS"` and `missing`. Duplicates, list copies and CSV import are exempt. A repeat create by `externalRef` returns before the template check.
- **Custom field values:** `lib/services/custom-field-service.ts` for web and MCP; MCP value coercion in `lib/custom-fields/mcp-values.ts`.
- **Token scopes:** `read < comment < tasks < write` (`lib/token-scopes.ts`). Every MCP tool declares `minScope`; `define` refuses first. Unknown stored scopes read as `read`.
- **GitHub:** platform switch `integration_settings.github_webhooks_enabled` (nullable: DB → `GITHUB_WEBHOOKS_ENABLED` → off). Per-repository secrets in `git_repository_link`, encrypted with `encryptSecret`, shown once, 24 h grace on rotation. The webhook route verifies HMAC with `timingSafeEqual`, de-duplicates by `(repo_link_id, delivery_id)`, ignores events older than 7 days, and applies effects in the route (not a job) so `refreshWorkspace` works. Webhook writes use the system writer (`system:github`, shown as "GitHub") and only the binding's workspace. Never log bodies, signatures or secrets. See `docs/git-integration.md`.
```

- [ ] **Step 1: Write** the doc changes, checking every name, message, constant and path against the merged code.
- [ ] **Step 2: Check.** Run in Docker: `pnpm docs:check`. Expected: PASS.
- [ ] **Step 3: Commit** `docs(pm): epics, card templates, scopes and GitHub integration`.

**Acceptance:** every Ruling appears in a doc, and the CLAUDE.md block is applied.

---

### Task 14: Release 0.14.0

**Files:** `package.json`, `CHANGELOG.md`, `README.md` (generated block).

- [ ] **Step 1:** Confirm that `v0.13.0` is tagged, the branch is rebased on `main`, `package.json` reads `0.13.0`, and the migration is still `0047` (Ruling 1).
- [ ] **Step 2:** Set `"version": "0.14.0"`. Add `## [0.14.0] - <release day, YYYY-MM-DD>`:
  - `### Added`:
    - Epics: put cards in an epic, with chips on cards, an Epic filter and progress on the epic.
    - Card templates per type, per project or workspace, with required sections and fields.
    - GitHub: connect repositories with per-repository webhook secrets. Pull requests and branches named with a card key (like KAN-123) link to cards and move them to In Review, In Progress or Done.
    - Card key prefix.
    - Token scopes: Read only, Read and comment, Read and edit tasks, Full access.
    - MCP: `mark_duplicate`, `archive_task`, `unarchive_task`, `list_custom_fields`, `set_custom_field`, `list_card_templates`; `customFields` and `epicId` on create; `epicId` on `update_task` and `list_tasks`; `key`, `epic`, `epicProgress` and `customFields` on `get_task`.
  - `### Changed`:
    - Archiving an archived task no longer writes a second activity row.
    - Setting a custom field to its current value no longer logs.
  - `### Upgrade notes`:
    - Migration `0047_pm_integrations` adds `task.epic_id`, `workspace.card_key_prefix`, `integration_settings.github_webhooks_enabled` and the tables `git_repository_link`, `git_webhook_delivery` and `task_template`. It changes no data.
    - It locks `task` for writes while it runs. Run it with the app stopped, or retry after a lock-timeout failure.
    - Existing tokens keep Read only or Full access.
    - GitHub webhooks stay off until an instance admin turns them on in Orbit → Settings → GitHub webhooks, or sets `GITHUB_WEBHOOKS_ENABLED=true`.
    - Webhook secrets are encrypted with `APP_SECRET`. After rotating it, regenerate each repository's secret.
    - Subtasks placed under an epic before 0.14.0 are not converted into epic members.
- [ ] **Step 3:** Run in Docker: `pnpm docs:sync && pnpm docs:check && pnpm typecheck && pnpm lint:tokens && pnpm test`, then `pnpm build` with the build env vars. Expected: all PASS.
- [ ] **Step 4: Commit** `Kanbanica 0.14.0` (version, changelog and README block in one commit). Open the PR to `main`. After the merge, block on `timeout 170 gh run watch <id> || echo still running` until `release.yml` tags `v0.14.0`.

**Acceptance:** CI is green on `main`, and the `v0.14.0` tag and GitHub Release exist.

---

## Final MCP tool signatures (new or changed in 0.14.0)

| Tool | Flags | minScope | Params (zod) | Result |
|------|-------|----------|--------------|--------|
| `mark_duplicate` (new) | write, idempotent | tasks | `{ taskId: z.string(), duplicateOfTaskId: z.string(), comment: z.string().max(2000).optional() }` | `{ changed, linked, status: { id, name, type }, commentId: string \| null }` |
| `archive_task` (new) | write, idempotent | tasks | `{ taskId: z.string() }` | `{ archived: true, changed }` |
| `unarchive_task` (new) | write, idempotent | tasks | `{ taskId: z.string() }` | `{ archived: false, changed }` |
| `list_custom_fields` (new) | read | read | `{ listId: z.string().optional(), taskId: z.string().optional() }` (exactly one) | `{ items: [{ id, slug, name, type, required, description, options?: [{ id, label }], min?, max? }], nextCursor: null }` |
| `set_custom_field` (new) | write, idempotent | tasks | `{ taskId: z.string(), field: z.string().min(1).max(200).describe("Field id or slug"), value: customFieldValueField }` | `{ field: { id, slug, name, type }, value, display, changed }` |
| `list_card_templates` (new) | read | read | `{ projectId: z.string() }` | `{ items: [{ type, scope: "project" \| "workspace", name, body (Markdown), requiredSections: string[], requiredFields: string[], customFields: [{ id, slug, name }], enforce }], nextCursor: null }` |
| `create_task` (changed) | write, creates | tasks | `{ listId: z.string(), title: z.string().trim().min(1).max(500), description: z.string().max(100_000).optional(), priority: z.enum(PRIORITIES).optional(), startDate: dayField.optional(), dueDate: dayField.optional(), statusId: z.string().optional(), assigneeIds: z.array(z.string()).max(20).optional(), assignSelf: z.boolean().optional(), type: typeField.optional(), externalRef: externalRefField.optional(), tags: tagListField.optional(), notify: z.boolean().optional(), customFields: customFieldsField, epicId: z.string().optional().describe("A top-level task of type epic in the same workspace.") }` | `{ ...cardView, created }`; template refusal: JSON text `{ error, code: "TEMPLATE_REQUIREMENTS", missing }` |
| `create_subtask` (changed) | write, creates | tasks | `{ parentTaskId: z.string(), title, description, priority, startDate, dueDate, assigneeIds, assignSelf, statusId: z.string().optional(), type: typeField.optional(), externalRef: externalRefField.optional(), tags: tagListField.optional(), notify: z.boolean().optional(), customFields: customFieldsField }` (shared fields as on `create_task`) | as `create_task` |
| `update_task` (changed) | write, idempotent | tasks | `{ taskId: z.string(), title: z.string().trim().min(1).max(500).optional(), description: z.string().max(100_000).optional(), descriptionAppend: z.string().max(100_000).optional(), descriptionSection: z.object({ heading, content, mode }).optional(), priority: z.enum(PRIORITIES).optional(), startDate: dayField.nullable().optional(), dueDate: dayField.nullable().optional(), type: typeField.optional(), externalRef: externalRefField.nullable().optional(), epicId: z.string().nullable().optional().describe("An epic's id, or null to take the task out of its epic.") }` | `cardView` |
| `list_tasks` (changed) | read | read | the 0.12.0 shape + `epicId: z.string().max(200).optional().describe('An epic id, or "none" for tasks in no epic.')` | `{ items, nextCursor }`; each item adds `epicId: string \| null` |
| `get_task` (changed output) | read | read | unchanged `{ taskId?, workspaceId?, number?, commentsCursor? }` | adds `key: string \| null`, `epic: { id, number, numberLabel, title } \| null`, `epicProgress: { total, closed, hiddenCount } \| null`, `customFields: [{ id, slug, name, type, value, display }]` |
| every other tool | unchanged | Ruling 17 | unchanged | unchanged |

`typeField`, `externalRefField`, `tagListField` and `dayField` are the 0.12.0 / existing shared fields. `notify`, `descriptionAppend` and `descriptionSection` are the 0.13.0 D4/D6 shapes, unchanged.


## Preflight rulings

Scan: `.superpowers/sdd/2026-12-05-pm-features-0.14/preflight.md` (42 findings, PF-01 to PF-42). Every recommended ruling there is accepted and binding; where a ruling conflicts with a task's text, the ruling wins. Choices the scan left open, decided by the lead:

- PF-01: update_task = the 0.13.0 shape plus only `epicId`. No descriptionAppend / descriptionSection anywhere in 0.14.0.
- PF-02 / PF-19: base N = 43 (read it from the base's tool-count test); 0.14.0 = 49. edit_task_description = `tasks`. Task 2's literal map covers the 43 base tools; Task 9 extends it to 49.
- PF-03: keep setTaskStatus as is; extract only the small parameterized helper (or duplicate ~25 lines in applySystemStatusChange if extraction is invasive). The select-order test uses the 0.13.0 order.
- PF-04: both parts. (1) git_webhook_delivery gets `body_sha256 text not null` with a unique index; a repeat body under any delivery id answers duplicate. (2) Ordering without a new column: never move a link from merged/closed to open/draft unless the action is `reopened`.
- PF-05: git_webhook_delivery gets `completed_at timestamptz` (null until applied); stale-lease reclaim after 2 minutes.
- PF-06: `create` events are never stale; keep the 7-day rule for pull_request.
- PF-07: per-IP bucket counts only failed requests (read the bucket first, consume in failure branches).
- PF-08: applySystemStatusChange locks the task row (FOR UPDATE) and re-checks the allowed-from set in one transaction.
- PF-09 to PF-18, PF-21 to PF-29, PF-31 to PF-42: as written in the scan.
- PF-20: build base is feat/pm-agent-workflow; Task 14 rebases on main after v0.13.0 is tagged and confirms package.json 0.13.0 and newest migration 0046. Tasks 10, 11, 13 start only after 0.12.0 Tasks 7, 8 and 10 are in the base. Task 13 edits docs/task-model.md (0.12.0 Task 10 creates it).
- PF-30: exempt git_webhook_delivery from createdAt/updatedAt in the CLAUDE.md block ("a delivery log keyed by received_at").
- PF-13: dispatch order: Task 1; then 2, 3, 4, 5, 6, 7 in parallel; Task 9 after 2-7; Task 10 after 5 and 7; Task 8 after 7 and 3.
- PF-41: shared client-facing types live in pure files (lib/epics.ts, lib/card-templates.ts, lib/git/binding-types.ts), imported with `import type`.
- PF-22: commits carry the git author only.
