# Acceptance report: MCP projects/lists/statuses + copy statuses (branch base 1f550ec)

Date: 2026-12-05. Nothing was changed in tracked files and nothing was committed.

## Setup

| # | Check | Command | Expected | Actual | Result |
|---|-------|---------|----------|--------|--------|
| S1 | Typecheck of the combined branch | Docker `node:26-bookworm-slim`, pnpm 12.15.0, volume `kanbanica_node_modules`: `pnpm typecheck` | exit 0 | `tsc --noEmit`, `TYPECHECK_EXIT=0` | PASS |
| S2 | Full test suite | same container: `pnpm test` | all pass | 149 files, 2081 tests passed, `TEST_EXIT=0` (stderr noise about Google/SMTP settings in `bulk-import-tasks.test.ts` comes from mocked db, tests pass) | PASS |
| S3 | Build image and start stack | `docker compose -p kanbanica-accept -f .superpowers/sdd/2026-12-05-mcp-projects-lists-statuses/acceptance-compose.yml up -d --build` | image builds, migrate exits 0, app healthy | migrate `Exited (0)`, app `healthy` on 127.0.0.1:3910 | PASS |
| S4 | Users and tokens | `pnpm create:admin ... --password-stdin` in app container, then `seed.sql` | owner (OWNER ws A and B), member (MEMBER ws A), 4 tokens | created; hashes via SHA-256 of the full token, same as `hashToken` | PASS |

Fixtures (test only): workspaces `ws-accept-a` (owner OWNER, member MEMBER) and `ws-accept-b` (owner OWNER). Tokens:
`kbn_AcceptOwnerWrite` (ow), `kbn_AcceptOwnerRead` (or), `kbn_AcceptMemberWrite` (mw), `kbn_AcceptOwnerRestrictedB` (rb, write, restricted to ws B).
Driver: `mcp.sh <ow|or|mw|rb> <tool> '<json>'` (curl to `POST /api/mcp`, JSON-RPC `tools/call`).
MCP is on by default (`integration_settings.mcp_enabled` default true; row inserted with `true`). Password sign-in enabled with `password_signup_enabled = true`.

## MCP: protocol

| # | Check | Expected | Actual | Result |
|---|-------|----------|--------|--------|
| P1 | `initialize` | server info returned | `serverInfo kanbanica`, `protocolVersion 2025-03-26` | PASS |
| P2 | `tools/list` | 26 tools; `list_statuses` readOnly; `create_project` destructiveHint false; `delete_status` destructiveHint true | 26; `list_statuses {readOnlyHint:true}`; `create_project {readOnlyHint:false,destructiveHint:false}`; `delete_status {readOnlyHint:false,destructiveHint:true}` | PASS |

## MCP: owner write token

| # | Check | Expected | Actual | Result |
|---|-------|----------|--------|--------|
| O1 | `create_project {workspaceId:ws-accept-a,name:"Acceptance One"}` | project, list "List", 4 default statuses, url | ok; statuses Todo(OPEN), In Progress(ACTIVE), Review(ACTIVE), Done(CLOSED); `url http://localhost:3910/ws-accept-a/<p>/list/<l>` | PASS |
| O2 | `create_list` in that project | list with 4 default statuses, url | ok, 4 statuses, url | PASS |
| O3 | `list_statuses` on new list | `[{id,name,type,color,dashboardCategory}]` board order, no orderIndex | Todo/In Progress/Review/Done with colors `#6B7280/#3B82F6/#F59E0B/#10B981`, categories OPEN/WORKING/REVIEW/COMPLETED | PASS |
| O4 | `create_status "QA" ACTIVE #8B5CF6` | created; dashboardCategory defaults from type | ok, `dashboardCategory:"WORKING"` | PASS |
| O5 | `update_status` rename QA to "QA Check" | renamed | ok, name "QA Check" | PASS |
| O6 | `update_status` type of only CLOSED ("Done") to OPEN | refused | isError `A list must have at least one closed status` | PASS |
| O7 | `update_status` with no fields | fixed error | isError `Pass at least one of name, color, type or dashboardCategory.` | PASS |
| O8 | `update_status` unknown id | mapped message | isError `Status not found. Use list_statuses to see valid ids.` | PASS |
| O9 | `delete_status` QA Check | ok | `{deleted:true,id,listId}`; list back to 4 statuses | PASS |
| O10 | `delete_status` the only CLOSED status | refused | isError `A list must have at least one closed status` | PASS |
| O11 | `create_status` name "todo" (case differs, exists) | duplicate message | isError `That name is already used here. Pick another name.` | PASS |

## MCP: delete with tasks

| # | Check | Expected | Actual | Result |
|---|-------|----------|--------|--------|
| D1 | `create_task` in "Review", then `delete_status` "Review" | refused with count | isError `1 task(s) still use this status. Move them to another status with set_task_status first.` | PASS |
| D2 | Task archived, `delete_status` "Review" | archived-or-trashed message | isError `Archived or trashed tasks still use this status. Restore and move them, or delete them permanently, first.` | PASS |
| D3 | Task trashed (not archived), same call | same message | same message | PASS |

D2/D3: no MCP archive/trash tool exists, so the task was archived/trashed by SQL (`task.is_archived` / `task.deleted_at`).

## MCP: copy statuses

Source "Source Custom": statuses Backlog(OPEN,#111111,OPEN), Doing(ACTIVE,#222222,WORKING), QA(ACTIVE,#333333,REVIEW), Shipped(CLOSED,#444444,COMPLETED), Parked(OPEN,#555555,WORKING); a second list "Later list" with default statuses was added to prove the first list is the one copied.

| # | Check | Expected | Actual | Result |
|---|-------|----------|--------|--------|
| C1 | `create_project name:"Copy Target", copyStatusesFrom:<Source Custom>` | 5 statuses, same order, type, color, dashboardCategory | `list_statuses` and SQL show the 5 statuses with identical type/color/category, `order_index` 1000..5000; the source's second list is not used | PASS |
| C2 | `copyStatusesFrom` = archived project | fixed error, no project created | isError `Project to copy statuses from not found`; space count unchanged | PASS |
| C3 | `copyStatusesFrom` = project in other workspace | same | same message; no project created | PASS |
| C4 | `copyStatusesFrom` = `does-not-exist` | same | same message; no project created | PASS |
| C5 | Source whose only list is archived | no-list error | `That project has no lists to copy statuses from` | PASS |
| C6 | Source whose first list has no CLOSED status | no-closed error | `That project's first list has no closed status, so its statuses can't be copied` | PASS |
| C7 | `copyStatusesFrom: ""` | defaults | Todo, In Progress, Review, Done | PASS |

Checked in SQL after C2-C4: `select ... from space` still lists the same 5 projects (4 in ws A, 1 in ws B).

## MCP: other tokens

| # | Check | Expected | Actual | Result |
|---|-------|----------|--------|--------|
| R1 | Read token: `create_project`, `create_list`, `create_status`, `update_status`, `delete_status` | each `This token is read-only.` | all five isError `This token is read-only.` | PASS |
| R2 | Read token: `list_statuses` | works | ok, 4 statuses | PASS |
| M1 | Member token `create_project` | `Only workspace Owners and Admins can create projects.` | exact | PASS |
| M2 | Member token `create_list` / `create_status` / `delete_status` on a public project | Full Access messages | `You need Full Access on this project to create lists.` / `... to manage statuses.` x2 | PASS |
| M3 | Member token `list_statuses` | works (view) | ok, 4 statuses | PASS |
| X1 | Restricted token (ws B), ids from ws A: `create_project` | not found | `Workspace not found` | PASS |
| X2 | same: `create_list` | not found | `Project not found` | PASS |
| X3 | same: `list_statuses`, `create_status` | not found | `List not found` x2 | PASS |
| X4 | same: `update_status`, `delete_status` | not found | `Status not found. Use list_statuses to see valid ids.` x2 | PASS |
| X5 | same: `create_project` in ws A with `copyStatusesFrom` in ws B | not found | `Workspace not found` | PASS |
| X6 | restricted token, ws B, `copyStatusesFrom` = ws A project | copy not found | `Project to copy statuses from not found` | PASS |
| X7 | restricted token, ws B, plain `create_project` | works | ok | PASS |

## Web: duplicateList

| # | Check | Expected | Actual | Result |
|---|-------|----------|--------|--------|
| W1 | Signed in as owner in the browser, opened "Source Custom > List" board, list menu "..." > Duplicate > Duplicate List (name "List (Copy)") | copied statuses keep `dashboard_category` | SQL on `list_status`: List (Copy) has Backlog OPEN/OPEN, Doing ACTIVE/WORKING, QA ACTIVE/REVIEW, Shipped CLOSED/COMPLETED, Parked OPEN/**WORKING** (same as the source; the fixed bug would have reset Parked to OPEN), order 1000..5000 | PASS |

## Not checked

- Rate-limit counts (`mcp:create` / `mcp:write`): covered by unit tests only, not driven over HTTP.
- Live update of an open browser tab after an MCP write, and the web Manage Statuses dialog toast: not checked here. The sidebar showed all MCP-created projects and lists after load.
- The create-project dialog's Statuses picker and the web `createSpace` `copyStatusesFrom` path: left to the UI reviewer.

## Observations (not failures)

- Project names are unique case-sensitively (`eq(space.name, name)`), so "acceptance one" was accepted next to "Acceptance One". `main` does the same, so this is web parity. The tool description says "Project names must be unique in the workspace".
- The login page only shows the password form when `password_signup_enabled` is true (`getAuthMethods`); with it off only the magic link form shows.

## Totals

40 checks run: 40 PASS, 0 FAIL.

## Stack

- URL: http://localhost:3910 (127.0.0.1 only)
- Login: `owner@accept.test` / `AcceptPass-2026!` (OWNER of "Accept A" and "Accept B"); `member@accept.test` / `AcceptPass-2026!` (MEMBER of "Accept A")
- Compose project: `kanbanica-accept`; file `.superpowers/sdd/2026-12-05-mcp-projects-lists-statuses/acceptance-compose.yml` (untracked, with `.env.accept`)
- Teardown: `docker compose -p kanbanica-accept -f .superpowers/sdd/2026-12-05-mcp-projects-lists-statuses/acceptance-compose.yml down -v` then `docker image rm kanbanica-accept:local`
- Test projects in "Accept A": Acceptance One, Source Custom (custom statuses, 2 lists plus "List (Copy)"), Copy Target, Odd NoList, Odd NoClosed, Empty Copy, acceptance one, To Archive (archived).
