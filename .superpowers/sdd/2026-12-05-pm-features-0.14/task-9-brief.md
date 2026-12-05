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

