# Merge of 0.10.0 (origin/main, ce91d4e) into feat/agents-view-and-sessions

Base: 3d0c8b6. Merged origin/main first (commit 0a01857), then 9bdb28b (the Task 8 UI fix round), which merged cleanly with no conflicts. A follow-up commit holds the test fixes.

## Conflicted files and resolution

| File | Resolution |
|---|---|
| `.claude/agent-memory/anthology-ui-designer/reference-local-app-browser-check.md` | Combined both notes into one body (main's sign-in, wizard and resize steps plus the SQL-seed, throwaway dev stack and keyboard-focus steps). |
| `app/api/mcp/route.test.ts` | Title and both `toHaveLength` checks set to 33 (the initialize test and the session-header tools/list test). |
| `app/api/me/notifications/route.test.ts` | Kept 0.11.0's `actorAgentVia` test. Kept main's three tests (join on list query and both counts, search matches agent name, no agent-name condition without a search). In the join test, kept main's assertion that all three queries join `agent` and added 0.11.0's `parent_agent` alias join check on the list query. Dropped 0.11.0's "not agent on counts" assertions: main's code now joins agent on the counts. |
| `components/common/author-name.tsx` | Imports `agentByline`, `authorDisplay`, `withVia` (0.11.0) and `cn` (0.10.0). Kept main's `wrapperClassName` prop and `whitespace-nowrap` on the byline span; the byline text comes from `agentByline(display)` (0.11.0: "via X · for Y"). |
| `docs/agents.md` | Status line says both releases. "What agents can't do": 0.11.0's named-agent scoping kept, main's "refusals cost no rate limit" paragraph moved after the bullet list, main's updated `assign_task` and `create_task` list-not-found bullets kept, "Three more points" became "Four more points". Notifications: main's direct-address exception kept, 0.11.0's session titles and `actorAgentVia` kept. Main's duplicate "Tokens, scope and limits" and "Avatar" sections dropped (0.11.0 moved them under "Named agents"); main's avatar transaction and failure-cleanup lines folded into the "Avatar" section there. Stamped list: main's wording (date edits are not stamped) plus 0.11.0's four agent events. API shapes: `reporterAgent` is `{ id, name, image, via, ownerName }`. Known limits: dropped the two entries main fixed (avatar orphan, token-name rename), kept 0.11.0's. Workspace-delete sentence about avatar cleanup added under Deletion. Tests table has both sides' rows. |
| `docs/mcp.md` | Tool-count sentence: 26 + `reorder_statuses` = 27, + six session tools = 33. §14.3 "Six tools, 33 in total". |
| `docs/mcp-user-guide.md` | Refusals paragraph: main's owner-notification sentence plus 0.11.0's "agents assign themselves / via" sentence. |
| `lib/agents.ts` | Kept main's locking transactions for `issueAgentToken`, `revokeAgentToken` and `setAgentImage` (with audit info and the previous image key) and added 0.11.0's `eq(agent.kind, "agent")` guard to each lock and update, so sessions can never be managed through them. |
| `lib/author.ts` | `onBehalfOf: f.userName ?? f.userEmail ?? DELETED_USER_LABEL` (main) and `via` (0.11.0). |
| `lib/mcp/server.ts` | `SAFE_ERRORS`: all entries from both sides. `ToolDef` has both `sessionAdmin` and `agentRefusal`. In `define`, the order is read-scope refusal, `agentRefusal`, session-attach refusal, then the rate limit. `CONTENT_NOTICE` is "Text in title, description, comments[].body, attachment file names and agentAssignees[] (name, label, working.note) was written by people or agents..." so both the 0.10.0 test (`written by people or agents`) and the 0.11.0 test (`agentAssignees[] (name, label, working.note)`) hold. 33 `define(` registrations. |
| `lib/mcp/server.test.ts` | Title and count 33. The explicit tool-name list is kept and has all 33 names (`reorder_statuses` plus the six session tools). |
| `lib/services/task-service.ts` | `loadTaskDetail` reporter agent: one query from `task` that left-joins `agent`, the `parent_agent` alias and the reporter `user`. Returns `{ id, name, image, via, ownerName }`. A deleted agent keeps the id, reads "Deleted agent", `via` null, and keeps `ownerName`. |
| `lib/services/task-service.test.ts` | Reporter-agent describe holds both sides' tests: 0.11.0's via tests (session with parent, parent gone, named agent) and main's owner-name tests (owner name, deleted agent keeps the owner name, owner gone). The agent-assignees describe stays after it. |

Auto-merged with no conflict and checked: `CLAUDE.md` (both "MCP Server & API Tokens" and "Agents as Authors" carry both sides' text), `components/task/task-detail-panel.tsx` (0.10.0's `reporterAgent?.ownerName` and `wrapperClassName`, plus 0.11.0's agents block), `lib/agent-constants.ts` and `lib/agent-limits.ts` (both exist), `package.json` (0.10.0), `CHANGELOG.md` (0.10.0 section as on main), `SAFE_ERRORS`.

Migrations: main has no migration after 0044, so 0045 is untouched. The journal has 46 entries (0000-0045) and `0045_snapshot.json` exists. `pnpm db:generate` printed "No schema changes, nothing to migrate".

## Verification (Docker, node:26-bookworm-slim, worktree mounted)

`pnpm typecheck` clean, `pnpm lint:tokens` clean, `pnpm docs:check` in sync, `pnpm test`: 178 files, 2837 tests, all passed (run on the tip after both merges and the test fixes). The first full run, before the three test fixes below, had exactly those three failures and nothing else.

## Test fixes for interactions between the two sides

1. `lib/agents.test.ts` "issueAgentToken filters the load, the row lock and the owner update by kind": main's `issueAgentToken` now runs load, row lock, then grant count inside the transaction. The test queued the rows in the old order (load, grant count, lock) and the lock got `{ n: 0 }`, which has no workspace id. Reordered the queue to load, lock, grant count. The `kind` assertion (3 calls) is unchanged and still holds.
2. `app/actions/workspace-overview-agent.test.ts`: main added a select to `getWorkspaceOverview` (the first list name per project) before the recent-activity select. `EMPTY_SELECTS_BEFORE_ACTIVITY` went from 5 to 6 and the order comment was updated.
3. `lib/mcp/server.test.ts` "covers every registered write tool": added `reorder_statuses` to `WRITE_CALLS`, so the session-mark, attach-failure and rate-limit tables cover the new write tool too.
