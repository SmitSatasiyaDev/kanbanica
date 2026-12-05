# 0.14.0 final fix wave 2 (from the scoped re-review)

Base: `feat/pm-integrations` at cf3b932. Source: the re-review findings below (lead's copy). One agent, small round.

1. **Bug docs** (CLAUDE.md "Bug Fix Documentation"): write a `docs/bugs/2026-12-06-bug-<title>.md` + `docs/bugs/2026-12-06-solution-<title>.md` pair (matching titles) for each bug the final fix wave fixed:
   - a required DATE custom field blocked web task and subtask create (MCP-only coercion applied to web actors) — `prepareCustomFieldValues`;
   - a GitHub webhook moved and notified cards in an archived list or project — `findCards`/`moveCard`;
   - a merge with no `done`-role status could file a card under a `cancelled`-role status — `doneStatus` `excludeCancelled`;
   - hidden epic ids stayed in `epic_changed` activity meta — `redactEpicActivity`;
   - an enforced card template blocked web subtasks with no way to fill the requirements — create modal subtask mode and web `createSubtask` fields.
   Read the code at the base to describe symptom, location, root cause, and the fix (files touched, why it works). Read existing pairs in `docs/bugs/` for style.
2. **Stale docs:** `docs/mcp.md` (~1156) and `docs/task-model.md` (~243) say readers drop only a hidden epic's title and number. They now also replace its id with `"hidden"` in `epic_changed` meta. Update both.
3. **`lib/activity-redaction.ts` `searchableActivityMeta`** (~71): for `epic_changed`, drop the hidden side's `from`/`to` id from the searched text, consistent with `redactEpicActivity`. Add a test.
4. **`lib/services/epic-service.ts`** (~136): rewrap the long reflowed comment line.
5. **`app/actions/task-limit-enforcement.test.ts`** (~1005): add a case proving the web `createSubtask` action forwards `assigneeIds` and `description` to the service.

Accepted, no change: `EpicPicker` `h-7` in the create modal also applies below `sm` (28 px, meets 24 px; the ruling chose matching the chips).
