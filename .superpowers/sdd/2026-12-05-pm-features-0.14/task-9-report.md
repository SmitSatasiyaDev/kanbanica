# Task 9 report: MCP tools (43 to 49)

Branch `wt-14-task9`, based on `e32ba98`, then `feat/pm-integrations` (37ceade, with the Task 5 and Task 7 fix rounds) merged in. No push. Tasks 5 and 6 (`wt-14-task5` fe4ad0d, `wt-14-task6` 812dd37) are ancestors of this branch, so nothing newer is waiting.

## Result

- Six new tools, changed signatures on `create_task`, `create_subtask`, `update_task`, `list_tasks` and `get_task`, 49 tools in all.
- Checks (remote Docker, whole worktree, after the merge): `pnpm typecheck` clean, `pnpm lint:tokens` clean, `pnpm test` 230 files passed (5 skipped, the pg tests), 4387 tests passed (8 skipped).
- Every new test was written first and watched failing (90 failures on the first run: missing tools, missing `fieldRefsById`, missing `cardKeyPrefix`).
- Real-stack run: 59 checks, all passed (details below).
- No schema change, no migration.

## Final signature table (as registered)

| Tool | Flags | minScope | Params | Result |
|------|-------|----------|--------|--------|
| `mark_duplicate` (new) | write, idempotent | tasks | `{ taskId, duplicateOfTaskId, comment?: string max 2000 (Markdown) }` | `{ changed, linked, status: { id, name, type }, commentId: string \| null, note? }`; `note` is set only when a comment was given and `commentId` is null |
| `archive_task` (new) | write, idempotent | tasks | `{ taskId }` | `{ archived: true, changed }` |
| `unarchive_task` (new) | write, idempotent | tasks | `{ taskId }` | `{ archived: false, changed }` |
| `list_custom_fields` (new) | read | read | `{ listId?, taskId? }` (exactly one, else "Give exactly one of listId or taskId.") | `{ notice, items: [{ id, slug, name, type, required, description, options?, min?, max? }], nextCursor: null }` |
| `set_custom_field` (new) | write, idempotent | tasks | `{ taskId, field: string 1..200, value: string(5000) \| number \| boolean \| string[](100 x 200) \| null }` | `{ field: { id, slug, name, type }, value, display, changed }` |
| `list_card_templates` (new) | read | read | `{ projectId }` | `{ notice, items: [{ type, scope, name, body (Markdown), requiredSections, requiredFields, customFields: [{ id, slug, name }], enforce }], nextCursor: null }` |
| `create_task` | write, creates | tasks | 0.13.0 shape (notify field verbatim) + `customFields` (record, max 50 keys) + `epicId` | `{ ...cardView, created }`; template refusal: error text with JSON `{ error, code: "TEMPLATE_REQUIREMENTS", missing, notice }` |
| `create_subtask` | write, creates | tasks | 0.13.0 shape + `customFields` (no `epicId`) | as `create_task` |
| `update_task` | write, idempotent | tasks | 0.13.0 shape + `epicId: string \| null` only (PF-01) | `cardView` |
| `list_tasks` | read | read | 0.13.0 shape + `epicId` (id or "none") | items add `epicId: string \| null` |
| `get_task` | read | read | unchanged | adds `key`, `epic: { id, number, numberLabel, title } \| null`, `epicProgress: { total, closed, hiddenCount } \| null`, `customFields: [{ id, slug, name, type, value, display }]` |

Descriptions are the brief's text. The 0.14 sentences are appended after 0.13's. Two descriptions go beyond the brief on purpose: `mark_duplicate` states PF-37 (the default four-status lists have no cancelled role, so it answers an error there; the comment is best effort, `commentId` null and a repeat will not post it, post it with `add_comment`).

## Decisions, and what I added beyond the file list

1. **`readOnly` is derived from `minScope`** (coordinator note from the Task 2 review). `ToolDef` is now a union (`{ minScope: "read"; readOnly: true }` or a higher tier with `readOnly: false`), so a mismatched pair does not compile. `define()` also computes `readOnly = def.minScope === "read"` and uses it for the session check, the write limit, the session stamp and the annotations, so the flag cannot disagree at run time. The existing invariant test stays. New tests: an agent actor (named agent and session) is refused one tier below each write tool's `minScope` and runs at it, before the agent refusal, the session check and any rate limit; a comment-scope agent is refused a tasks tool and a tasks-scope agent a write tool.
2. **`getTask` returns `cardKeyPrefix`** (`lib/services/task-service.ts`, outside the brief's file list). One select on `workspace` after every other select in `getTask`, so no earlier select moves. Null without a prefix. `FullTask` gained the field. Tests in `task-service.test.ts` (read from the task's own workspace, after the other selects; null).
3. **`fieldRefsById(workspaceId, ids)` in `custom-field-service.ts`** (outside the file list): `{ id, slug, name }` of non-archived fields by id, no query for `[]`. `list_card_templates` needs the names for `customFields`, and `CardTemplateView` carries only `customField:<id>` strings. The caller got the ids from template rows it was already allowed to read, which the function says. Test in `lib/services/custom-field-refs.test.ts` (a new file, so no collision with Task 4's).
4. **Epic serialization** (lead note): `get_task` reads `epic` and `epicProgress` only from what `getTask` returns (`loadTaskEpic` and `loadEpicProgress`, visibility-checked). It never serializes `task.epicId`; a test has a task row with `epicId` and a null `epic` and checks the raw id is not in the output. `list_tasks` items carry `TaskListItem.epicId`, which Task 5 already nulls for an epic the viewer can't see. I do not return `epicMembers` or `epicTotalMembers`: the signature table has no member list on `get_task` (members come from `list_tasks({ epicId })`, which pages). The "Showing 200 of N" line is Task 10's.
5. **Epic tool scope** (lead note): the epic tools are `create_task` and `update_task`, both `tasks`. A test sends a comment-scope token `update_task` with `epicId` (a string and null) and `create_task` with `epicId`: all three get `This token's scope doesn't allow this tool.` and neither service runs nor a rate limit is counted.
6. **Authorization before `loadTaskCustomFields`**: `get_task` calls it only after `getTask` succeeded (View access checked there), with a fresh `resolveTaskContext(taskId, actor)`. If that returns null, `customFields` is `[]` and the loader is not called. A refused `get_task` never reaches it.
7. **`serviceError`**: new branches, in this order:
   - `TEMPLATE_REQUIREMENTS` returns the fixed error text, the code, `missing` and a `notice` (names capped at 200 characters; a refusal with no list carries `[]`).
   - `FIELD_REQUIRED` returns "This field is required and can't be cleared."
   - `INVALID_FIELD_VALUE` shows the text when it is in SAFE_ERRORS (the five coercion messages) or matches `FIELD_VALUE_MESSAGE_PATTERN`, else the generic error.
8. **SAFE_ERRORS** gained: `CANCELLED_STATUS_MISSING_ERROR`, the six epic errors, "Field not found", "This field is archived", `SLUG_AMBIGUOUS_ERROR`, `DUPLICATE_FIELD_ERROR`, "Pass at most 50 custom fields.", the five coercion messages (as literals, with a test that runs `coerceMcpValue` and shows its text), "Give exactly one of listId or taskId.", `TEMPLATE_REQUIREMENTS_ERROR` and the seven template service errors. `NO_LIST_ERROR` was already there.
9. **`mark_duplicate` comment**: converted as a comment (mentions through `resolveTaskMentionTargets` on `taskId`) and validated before any service call, so an unreadable comment changes nothing. A blank comment counts as none. When a comment was given and `commentId` comes back null the result adds `note: "No comment was posted by this call. If the task doesn't have it yet, post it with add_comment."`.
10. **`CONTENT_NOTICE`** adds "customFields[].value and display, and epic.title". `list_custom_fields` and `list_card_templates` carry their own `notice` field (PF-28); both cap names at 200 characters.
11. **PF-40a**: a null in `create_task.customFields` is passed to the service, which skips it. Checked on the real stack.
12. `app/api/mcp/route.test.ts`: the two `toHaveLength(43)` checks are now 49 (also the test title).

## Tests added or changed

- `lib/mcp/server.test.ts`: the count tests (N + 6, 49 names, annotations), `TOOL_SCOPES` (49, per-tier lengths 18 read and 20 tasks), the `writes` and `WRITE_CALLS` tables, the agent-scope ladder block, and a new 0.14.0 section: mark_duplicate (8), archive/unarchive (2), list_custom_fields (4), set_custom_field (5), create_task/create_subtask (7), update_task epicId (6), list_tasks epicId, get_task (4), list_card_templates (3), descriptions (2), SAFE_ERRORS (28). 668 tests in the file.
- `lib/services/task-service.test.ts` (+2), `lib/services/custom-field-refs.test.ts` (2 new), `app/api/mcp/route.test.ts` (counts).
- Biome: my hunks are formatted; the pre-existing format and `useImportsFirst` noise in the two big test files is untouched.

## Real-stack run (Docker on the build host, from this worktree)

Setup: Postgres 16 and `next dev --turbopack` on one network, all 48 migrations applied by `pnpm db:migrate:prod`, one tsx script (deleted afterwards) that seeds a user, a workspace with card key prefix `KAN`, hashed tokens in four scopes (made in memory, never printed or written to a file; the script deletes its rows when done), three custom fields (single select, number 0..13, required text) and an enforced `bug` template, then drives the app over HTTP with the MCP SDK client. Projects and lists are created through the MCP tools. Result: **59 checks, ALL PASS**.

- 49 tools registered.
- `list_custom_fields`: three fields with slugs, options, min and max, required; notice; a call with both ids or neither is refused with the fixed text.
- `list_card_templates`: Markdown body (`## Steps to reproduce`), required section, `customFields` with the slug, `enforce`.
- Enforced template: `create_task` of a bug without description, priority or severity returns the JSON with `code: "TEMPLATE_REQUIREMENTS"` and `missing` (section, priority, custom field Severity); the satisfied call creates the task.
- Custom fields by slug: create with `{ severity: "High", points: 3, area: "web" }`; `get_task` shows `key: "KAN-<n>"` and `customFields` with value `o-high` and display `High`; a null value at create is skipped; the same field twice, an unknown field and 51 keys are refused with the fixed texts.
- `set_custom_field`: by slug and by label ("low" stores the option id), repeat reports `changed: false`, 99 on a max-13 number shows "Value must be at most 13", a string shows "Value must be a number", an unknown label shows the option text, a required field cannot be cleared, an optional one clears, an unknown slug is "Field not found".
- `mark_duplicate` on the default list (no cancelled role): the fixed error, and the task keeps its status with no link and no comment. On the `full_workflow` list: goes to Cancelled, linked `duplicate_of`, one comment; the repeat reports `changed: false`, `commentId: null` and the `note`; the original lists the copy under `duplicates`.
- Epics: `create_task` with `epicId`; `get_task` shows `epic` and, on the epic, `epicProgress { total: 1, closed: 0, hiddenCount: 0 }`; no raw `epicId` in the output; `list_tasks` with the epic id and with `none`; `update_task` with only `epicId` null and then the id again; unknown epic, non-epic target and epic-in-epic refused; `create_subtask` with `customFields`; an empty `update_task` is still refused.
- Archive: `archived: true, changed: true`, repeat `changed: false`, `get_task` shows archived; unarchive the same.
- Scopes: a comment token is refused `create_task`, `update_task` (with `epicId`), `archive_task`, `unarchive_task`, `set_custom_field` and `mark_duplicate` with "This token's scope doesn't allow this tool."; the same token can call `list_custom_fields` and `add_comment`. A read token gets "This token is read-only." from `archive_task`. A tasks token can `create_task` and `archive_task` and is refused `create_project`.
- Teardown: containers, network, the per-worktree volume and the remote copy are gone (checked). The `.next` folder `next dev` wrote on the host is root-owned, so the helper's clean step could not delete it; I removed it with a throwaway container. No token or host name was written to a file.

## Concerns

- `getTask` now does one more select (the prefix) for every `get_task` and web `getTask` caller. It runs last, so no existing select order moved; the cost is one primary-key read.
- `fieldRefsById` has no access check by design (see 3). A future caller must pass ids from rows it already read.
- `list_card_templates` omits `stale` (a requirement whose field is archived or gone): the signature table has no such field. `requiredFields` still lists the id and `customFields` leaves it out, so an agent can tell. Say if you want `stale` in the output.
- (Superseded by fix round 1: the constants are now exported and used in SAFE_ERRORS.) The coercion messages in SAFE_ERRORS are literals copied from `lib/custom-fields/mcp-values.ts` (those constants are not exported). A test runs `coerceMcpValue` and checks its text maps to itself, so a rewording fails there.
- Task 13 docs: the `mark_duplicate` PF-37 note, the `note` field, `notice` on both list tools, and the 49 tool count (also asserted in `app/api/mcp/route.test.ts`).

## Worth remembering (project map lines for the lead)

- `lib/mcp/server.ts`: `ToolDef` ties `readOnly` to `minScope` (a union); `define()` derives it. A new tool adds itself to `TOOL_SCOPES`, `writes` and `WRITE_CALLS` in `lib/mcp/server.test.ts` and to the counts in `app/api/mcp/route.test.ts`.
- `lib/services/custom-field-service.ts` `fieldRefsById(workspaceId, ids)`: id, slug and name of non-archived fields, for `list_card_templates`.
- `lib/services/task-service.ts` `getTask` returns `cardKeyPrefix` (read last), used for `get_task.key`.
- Cleanup duty: a new tool whose output shows admin-written text (field names, template names, section names) carries a `notice` and caps names at 200 characters.

## Fix round 1

The lead's four items. Tests were changed first; three failed for the right reason (description and label caps, `get_task` name cap, the `fieldRefsById` call shape). For item 3 I wrote the service line before the test, so I checked the test by removing the workspace line: it failed, and the line is back.

1. **`get_task` custom field names**: `customFields[].name` goes through `capName` (200). `CONTENT_NOTICE` now names `customFields[].name`, then `customFields[].value and display`, then `epic.title`.
2. **`list_custom_fields`**: `description` is cut at 1000 characters and each `options[].label` at 200 in the MCP view (names stay at 200). A null description stays null.
3. **`fieldRefsById(workspaceId, ids)`** filters `custom_field_definition.workspace_id`. To give the tool the workspace, `listCardTemplates` now also returns `workspaceId` (the workspace of the project it just checked View access on; the workspace listing returns the one it was given). `list_card_templates` passes `res.workspaceId`. Tests: `custom-field-refs.test.ts` renders the where clause (workspace id and field id both bound, ANDed, no `or`), `card-template-service.test.ts` checks the returned `workspaceId` for both call shapes, `server.test.ts` checks the call is `("w1", ["f1"])`. The web action `listCardTemplatesAction` returns the same object, so its result gains `workspaceId`; no caller reads it.
4. **Coercion messages**: `OPTION_NOT_FOUND_ERROR`, `OPTION_AMBIGUOUS_ERROR`, `DATE_ERROR`, `TEXT_LENGTH_ERROR` and `PERSON_ERROR` are exported from `lib/custom-fields/mcp-values.ts` and used in SAFE_ERRORS. The literal drift test stays, and a new test checks the exported constants equal the literals.

Verification (remote Docker, whole worktree): `pnpm typecheck` clean, `pnpm lint:tokens` clean, `pnpm test` 230 files passed (5 skipped), 4391 tests passed (8 skipped). Biome format clean on the touched source files.

### Extra keys in tool output, for the Task 13 docs

- `create_task` and `create_subtask` template refusal: error text is JSON `{ error, code: "TEMPLATE_REQUIREMENTS", missing: [{ kind: "section" | "field" | "customField", name, id? }], notice }`.
- `mark_duplicate`: `note` (only when a comment was given and `commentId` is null).
- `list_custom_fields` and `list_card_templates`: `notice` next to `items` and `nextCursor`.
- `get_task`: `key`, `epic`, `epicProgress`, `customFields` (names capped at 200).
- `list_custom_fields` items: `description` capped at 1000, `name` and `options[].label` at 200.
- `list_tasks` items: `epicId`.
