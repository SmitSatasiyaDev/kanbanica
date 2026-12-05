# Task 10 report: docs for the card model

Branch `wt-pm-task10`, from `60b1771` (`feat/pm-card-model`: 0.11.0 plus 0.12.0 Tasks 1 to 6 and 9).

Status: DONE_WITH_CONCERNS. The concerns are at the end. The UI passages for Tasks 7 and 8 are marked for a recheck after those tasks merge.

## What was written

| File | Change |
|---|---|
| `docs/task-model.md` (new) | Card types, status roles, landing and done rules, both templates (full tables), external refs, card links and external links, who can link and who sees links, where things show, activity, copying, import and export, Trash, agents, migration 0046 with its backfill, upgrade notes, tests table, "not in 0.12.0". |
| `docs/mcp.md` | Task 6 had already written section 15 (named "Card model tools (0.12.0)") and the tool table. Checked against `lib/mcp/server.ts` and the services. Added: a pointer to `docs/task-model.md`, the `type_changed` and `external_ref_changed` activity note, the "branch is given as its web URL" rule, and a fix to the "External link not found" row (see Differences, item 8). |
| `docs/mcp-user-guide.md` | Task 6's "Types, references, tags and links" section is now "Board tools", and ends with a worked flow: `create_project` with `full_workflow`, `create_task` with `type` and `externalRef` (retry returns `created: false`), `list_tasks`, `set_task_status` by role, `link_tasks`, `add_external_link` (and the same URL again with a new state), `complete_task`. |
| `docs/permission-model.md` | Edit row gains the type, ref, link and external link wording. Full access row gains "set status roles". New "Links" note under section 2. Section 9a: named agents can't create tags. Tests table row. |
| `docs/trash.md` | New "External refs and restore" section. |
| `docs/import-export.md` | Type and External Ref in the exported columns, Type mapping and header aliases, Type validation rules, landing-status default for a blank Status, two new error rows, and the line that import never sets a ref. |
| `docs/agents.md` | New "Card model tools and agents" section, the tag refusal, the `created: false` no-assign rule, `list_tasks` in "where agent assignees show", stamping and data model rows for the two link tables, a tests row. |

CLAUDE.md is untouched, as instructed.

## CLAUDE.md block for the lead

Place it after "### Custom Fields". It is the brief's block with these changes to match the shipped code: the create-with-ref rule names the one refusal case; the move and restore paths are named; the no-chains rule runs both ways; caps and the per-task lock are added; the tag rule and `landingStatusId` helper files are added.

```markdown
### Card Type, Refs, Links and Status Roles
- **Type:** `task.type` (`task|feature|bug|chore|spike|epic`, text + CHECK, default `task`; no badge for `task`; `epic` only top-level). Constants in `lib/task-types.ts`. Never model type as a tag or custom field.
- **External ref:** `task.external_ref`, unique per list among non-trashed tasks (`task_list_external_ref_unique`). Create with an existing ref returns that task with `created: false` and writes nothing (a ref held by a task with a different parent is refused instead). Moves into a list where the ref is taken are refused (`moveTask`, `bulkMoveTasks`, `bulkUpdateStatus`); Trash restore (`restoreTasks`) clears a clashing ref; copies get none. Every path that changes `task.list_id` or `deleted_at` must keep this.
- **Links:** blocks/blocked-by stay in `task_dependency`; relates-to and duplicate-of live in `task_link` (relates normalized with `normalizeRelatedPair`, `task_id < target_task_id`; one `duplicate_of` per task, no chains in either direction; at most 100 per task); PR/branch/commit/URL links in `task_external_link` (at most 50 per task, canonical URL plus a provider key in `external_id`). Logic in `lib/services/task-link-service.ts`, adds run under a per-task advisory lock; readers hide targets outside the viewer's projects (`hiddenCount`).
- **Status roles:** `list_status.role` (`backlog, todo, on_hold, in_progress, in_review, waiting_on_owner, blocked, done, cancelled`) must fit the status type (DB CHECK); a type change clears an unfitting role. New tasks land on `landingStatusId` (todo role → first OPEN → first); `complete_task` uses `doneStatusId` (done role → first CLOSED). Server callers that already hold the statuses use `pickLandingStatus` / `pickDoneStatus` (`lib/status-templates.ts`); UI code uses `lib/status-ui-picks.ts` (`landingStatusOf`, `doneStatusOf`, `reopenStatusOf`). Never hardcode status names. Templates (`default`, `full_workflow`) in `lib/status-templates.ts`.
- **Tags over MCP:** `lib/services/tag-service.ts`. A named agent can attach existing tags but can't create them; a session on a personal token can. `set_task_tags` with `createMissing` also counts against the create limit.
- **New value sets are text + CHECK, never a pgEnum value add** — the migrator runs all pending migrations in one transaction, and Postgres refuses a freshly added enum value inside it.
- **`list_tasks`** (`lib/services/task-list-service.ts`) is the one filtered task query for MCP; keep its filters and the MCP params in step.
```

Also for CLAUDE.md:

1. Add to the Feature Docs table: `| Task model (types, refs, links, status roles) | docs/task-model.md |`.
2. F21: in "MCP Server & API Tokens", Rules, after the sentence ending "(today only `delete_status`; statuses have no archive state, so there is no `archive_status`) when they enforce exactly the same permission and safeguards as the matching web action.", add: "Removing a link, an external link or a tag (`unlink_tasks`, `remove_external_link`, `set_task_tags` with `remove`) is not a delete tool: it needs Edit, is reversible by one call, and is not marked `destructiveHint`."
3. In "Agents as Authors", Access bullet or "What agents can't do" area (optional): "Named agents can't create tags."

## Text for the CHANGELOG and DEPLOYMENT.md (not edited, release time)

Suggested `[Unreleased]` or `0.12.0` upgrade lines, matching the 0.11.0 wording:

- Migration `0046_pm_card_model` runs automatically on start. It adds `task.type`, `task.external_ref`, `list_status.role`, the tables `task_link` and `task_external_link`, and sets roles on statuses whose name and type match a template name exactly (so boards with Todo, In Progress, Review and Done now land new tasks in Todo and complete into Done). It deletes no rows.
- It takes locks on `task` and `list_status` and holds them until the file finishes (reads and writes on those tables wait). It sets a 5-second lock timeout, so if a conflicting lock is held it rolls back with nothing half applied. Stop the app before upgrading, or run it again at a quieter time.
- A local development database that applied an earlier draft of `0046` must be reset (`pnpm db:reset`), because the migration was edited after it ran. Production installs are not affected.

## Differences between the plan or brief and the code

The code wins in each case. Items 1 to 6 are in `docs/task-model.md` as the code has them.

1. Ruling 19 says 0046 adds three `task` indexes. It adds one (`task_list_external_ref_unique`). The two workspace indexes were dropped (F23).
2. Ruling 11: a create whose ref is held by a subtask under another parent is refused, not returned (lead ruling, T3). Restore retries once after a unique violation.
3. Ruling 6: duplicate chains are refused in both directions (extra error "This task has duplicates of its own, so it can't be marked as a duplicate."). Adds take a per-task advisory lock. Only `task_link` rows count toward the 100 cap.
4. Ruling 10 lists four backfill updates. The migration has ten (the nine template names plus the old name `Review`).
5. Ruling 12: URLs are canonicalized and carry `external_id`, with a unique index on (`task_id`, `external_id`). Titles are capped at 200 characters. Only `github.com` and `gitlab.com` are recognized.
6. Ruling 13: unlinking `relates_to`, `duplicate_of` or `blocked_by` works when the target is no longer visible; `blocks` then reads "Target task not found".
7. `docs/mcp.md` §14.5 said `remove_external_link` of an unknown link returns "External link not found". The tool returns `{ removed: false }`. The text now says so, and "External link not found" is listed for the rare `add_external_link` race.
8. The lead's note says to reset a dev database with `pnpm db:local`. `db:local` only starts the bundled database. The reset command is `pnpm db:reset` (`db/reset.ts`, then migrate), the same one the 0045 notes use. The docs say `pnpm db:reset`.
9. The brief names mcp.md section 15 "Board tools". Task 6 had named it "Card model tools (0.12.0)", and other text already links to it by number. I kept the name and used "Board tools" for the user guide section, as the brief says.

## Passages to recheck after Tasks 7 and 8 merge

All are marked in `docs/task-model.md` with an HTML comment (`CHECK AFTER TASKS 7-8 MERGE`), so `grep -n "CHECK AFTER" docs/task-model.md` finds them.

1. "Where they show", the list that starts "On the web, with the card views": labels (Type, Ref, Copy ref, Edit ref, Clear ref, Add ref, Links, Related, Duplicate of, Duplicates, Pull requests and links, Add link, Add URL, state names, "No links yet.", "Link removed"), the ref chip (16 characters), link indicators, the Type and Links facets, "Group by Type", the create-task Type select, and "section hidden without Edit and nothing to show". All copied from the plan.
2. "Where a new task lands": the paragraph after the comment says the create-task dialog, the List quick-add and the board reopen move use `pickLandingStatus`. On this branch only the services, CSV import and the `moveTask` fallbacks do. Task 9's report also says the Create Task dialog still defaults to Plans on a Full workflow list.
3. "Where they show", the line "Not covered in 0.12.0: Sprint views, My Tasks, Calendar, the search palette and the Agents page" follows Ruling 16. Confirm Task 7 and 8 did not add any of them.
4. The "Status" line at the top of `docs/task-model.md` says the card views are described from the plan. Reword it once Tasks 7 and 8 merge.

The status screens (Role select, help text, "Role cleared" toast, Statuses field in the Create project and Create list dialogs) are Task 9 and are merged; I checked their strings in the code.

## Verification

- `docker run --rm -v "$PWD":/w -w /w node:26-bookworm-slim node scripts/sync-readme.mjs --check`: "README's image-tag block is already in sync with package.json." (`pnpm docs:check` is that script; it only checks the README tag block, so it says nothing about the new text.)
- Every `*.test.ts` path named in the three tests tables exists (checked with a shell loop).
- Claims checked against code: `lib/status-templates.ts` (both template tables, pickers), `lib/status-landing.ts`, `db/migrations/0046_pm_card_model.sql` (columns, constraint and index names, the ten updates), `lib/task-links.ts` (URL rules, messages, caps), `lib/services/task-link-service.ts` (permissions, no chains, idempotence, canonical URL, upsert, remove by url), `lib/services/task-service.ts` (ref holder rules), `lib/trash.ts` and `app/actions/trash.ts` (restore), `app/actions/list.ts` (`duplicateList` copies `task_link` under `copyDependencies`), `app/actions/task.ts` (`duplicateTask`), `lib/import-export/*` (Type and External Ref), `lib/services/tag-service.ts`, `lib/mcp/server.ts` (40 tools, `create_task`, `remove_external_link` result, link view shape), `lib/activity-descriptions.ts`, `components/common/status-choice-field.tsx` and `components/list/list-statuses-settings.tsx` (strings).
- Not run: the full test suite and typecheck (docs only, no code changed).
- A scan of my new text for em dashes finds none.

## Concerns

1. `restoreTasks` retries once after a unique violation on the ref index. The ledger lists a final-wave fix that wraps a second conflict in a clear `{ error }`. It is not on this branch, so `docs/trash.md` says only "the whole restore runs once more". Add a sentence when that fix lands.
2. The migration upgrade text is in `docs/task-model.md` only. `CHANGELOG.md` and `DEPLOYMENT.md` § 8 are not edited (suggested text above). The changelog entry should say 0046 holds its locks for the whole migration, as Task 1 reported.
3. The IDE markdown linter flags table pipe spacing and a few list and heading blank lines in all the docs (`MD060`, `MD032`, `MD022`). The files already had those findings; I matched their style.
4. `docs/mcp.md` §15.4 and the user guide say a named agent "can't create tags". That is the `actor.agent` check, so a session on a named agent's token is also refused, as `docs/agents.md` already says for the other refusals. I did not repeat this in every place.

## Worth remembering (project map)

Suggested line: "Card model reference: `docs/task-model.md` (types, refs, links, status roles, migration 0046). MCP tools: `docs/mcp.md` §15 and the 'Board tools' section of `docs/mcp-user-guide.md`."

The agent memory note `reference-dev-db-reset-command` (dev database reset is `pnpm db:reset`) is saved under `.claude/agent-memory/anthology-docs-writer/`.

## Fix round 1

Merged `934b565` (`feat/pm-card-model` with the Task 6 and Task 7 fix rounds) into `wt-pm-task10` first, then checked each change against the code. This round replaces "Passages to recheck" above: the Task 7 passages are now verified and unmarked. Only the Task 8 passages and the Trash retry have markers.

1. `set_task_tags` with `createMissing: true` counts against `mcp:create` (and `mcp:write`). `docs/agents.md` (the 0.12.0 section) says so and notes that `list_tasks` with `agentAssigneeId: "me"` fails closed when the session could not be attached. `docs/mcp-user-guide.md` Limits sentence names tag creation. `docs/task-model.md` Agents section says so. Difference item 6 (the old Ruling 5 claim) is dropped, and the CLAUDE.md block above has the create-limit sentence.
2. `docs/task-model.md` landing section now describes `lib/status-ui-picks.ts`: every create dialog (including Sprint, which passes its list id), reopen to the landing status (first ACTIVE when no open status), and done to Done, never Cancelled. The "dialog defaults to Plans" caveat and its marker are gone.
3. The link permission table in `docs/task-model.md` now separates link and unlink: unlink of `blocked_by`, `relates_to` and `duplicate_of` needs Edit on `taskId` only, and `blocks` (link or unlink) needs View and Edit on the target. `docs/permission-model.md` matches.
4. `docs/trash.md` and `docs/task-model.md` say a clashing ref is cleared and the restore retries once; a second conflict currently throws. Each place has a `CHECK AFTER FINAL WAVE` comment for the planned fix.
5. The tag refusal reads precisely in `docs/agents.md`, `docs/permission-model.md`, `docs/mcp.md` §14.5 and `docs/task-model.md`: only `createMissing: true` with at least one name in `add` that doesn't exist, from an actor with `actor.agent` (a named agent's token, or a session on it) (`tag-service.ts`, mode `create`). Existing names attach as usual. Without `createMissing`, an unknown name gives the "don't exist" text.
6. `docs/mcp.md` §15.1: the content notice names the title, label and url of each `externalLinks[]` entry.
7. US spelling: "recognized" and "recognize" in `docs/mcp-user-guide.md` (lines 28, 120, 152). No "recognis" remains in `docs/`.
8. `list_tasks` `externalRef` still leaves out archived tasks unless `includeArchived: true`: stated in `docs/mcp.md` §15.2 and the user guide.
9. User guide step 5: with no roles, `complete_task` takes the first done-type status in board order.
10. Task 7 passages rewritten from the merged code: the Status line, the "Where they show" list (Type select after Priority, Ref under the title with Copy, Edit, Clear and Add ref, View-only sees Copy only, type badge in the inbox panel header and task page footer, Epic disabled for subtasks, Epic in the warning color, the narrow ref chip, Type facet on List and Board including the mobile sheet and saved in view prefs, Group by Type with drag changing the type, ref search, create dialog Type select), and two tests rows (`lib/status-ui-picks.test.ts`, `lib/filters/task-filter.test.ts`). The Links section, indicators and Links facet keep a `CHECK AFTER TASK 8 MERGE` marker.
11. CLAUDE.md block edits: "(a ref held by a task with a different parent is refused instead)", and UI code uses `lib/status-ui-picks.ts` (`landingStatusOf`, `doneStatusOf`, `reopenStatusOf`).

Task 8 merge (`a6b7328` merged into `wt-pm-task10`). The three `CHECK AFTER TASK 8 MERGE` passages in `docs/task-model.md` are rewritten from `components/task/task-links.tsx`, `components/task/task-link-indicators.tsx`, `lib/filters/task-filter.ts` and the Task 8 report, and the marker is gone. The "Status" line and the tests row no longer say the Links views are unverified.

- Links section: placement (under Dependencies; accordion item with a count on the task page), the four groups, row contents, the state select or read-only pill, "Remove link" with the "Link removed" undo toast, the Duplicates-row remove needing Edit on the duplicate's project, "Add link" (Relates to or Duplicate of, with Duplicate of disabled when an original exists) and "Add URL" (Detect default, state select for pull requests), "No links yet.", and the visibility rules for viewers without Edit.
- Indicators: pull request count with the best state named by order (Open, Draft, Merged, Closed) and tooltip text, linked-task count, "Duplicate" badge with its two tooltips, icon below 28rem. States are described by name, not color, as ruled.
- Links facet: options, desktop, combined popover and mobile sheet, chips, persisted, any-option match, no summary never matches.
- Ref chip: hidden in a narrow List row (name cell under 28rem) that also has link indicators; rows without links keep the narrow chip; the panel and page show the full ref.
- "+N in projects you can't open": described as the hidden related and duplicate links, per the ruling. The shipped code (`hiddenCount` from `loadTaskLinks`) still also counts hidden blockers, so I added a `CHECK AFTER FINAL WAVE` comment in `docs/task-model.md` to revisit that paragraph, the "Who can link, and who sees links" section and `docs/mcp.md` §15.1 once the alignment lands.

Remaining markers (`grep -n "CHECK AFTER" docs/*.md`): two `CHECK AFTER FINAL WAVE` in `docs/task-model.md` (restore retry, `hiddenCount`) and one in `docs/trash.md` (restore retry). I did not run pnpm or node on the host.
