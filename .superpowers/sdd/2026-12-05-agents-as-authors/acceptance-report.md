# Acceptance report: Agents as authors (0.10.0)

Date: 2026-12-05. Branch `worktree-agent-a9842989fe047eb1f`, base `ec04b8e` (feat/agents-as-authors merged with 0.9.0). No tracked file changed, nothing committed. Everything under `.superpowers/sdd/2026-12-05-agents-as-authors/` is untracked acceptance scaffolding.

Result: 0 product FAILs. About 122 checks PASS (105 scripted, about 17 browser/SQL). Eight scripted FAILs in the first runs were defects in my own scripts (wrong column names, one wrongly designed scenario); each was fixed and re-run, and the re-runs PASS (see "Superseded FAILs").

## Setup

| # | Check | Command | Expected | Actual | Result |
|---|-------|---------|----------|--------|--------|
| S1 | Typecheck | Docker `node:26-bookworm-slim`, pnpm 12.15.0, `kanbanica_node_modules` volume, only the worktree mounted: `pnpm typecheck` | exit 0 | `tsc --noEmit`, `TYPECHECK_EXIT=0` (typecheck.log) | PASS |
| S2 | Full suite | same container: `pnpm test` | all pass | 159 files, 2320 tests passed, `TEST_EXIT=0` (test.log) | PASS |
| S3 | Build image | `docker compose -p kanbanica-accept10 ... build` | builds | image `kanbanica-accept10:local` built (build.log) | PASS |
| S4 | Migrations incl. 0044 | `up postgres migrate` | migrate exit 0, tables exist | `[migrate] done.`, 45 rows in `drizzle.__drizzle_migrations`, tables `agent` and `agent_space_grant` exist | PASS |
| S5 | Seed | `seed.sql` + `pnpm create:admin` x3 | W1 (OWNER, ADMIN, MEMBER), W2, MCP on, password sign-in on | done; `integration_settings.mcp_enabled=true`, `password_signup_enabled=true` | PASS |

Fixtures: W1 `ws-w1` (owner Olivia OWNER, Adam ADMIN, Mia MEMBER), W2 `ws-w2` (owner only). P1 "Alpha" `tkdu884ryzzwo3xby8b4103r`, list `snk08tpw32532kj87aexufql`. P2 "Beta" `v2md81pohgbw76e8ov5b6ibr`, list `gc65gdoqhfjtver4nc5slrng`. W2 project `l80iuexpzg0qaf7bvqta2j5w`. Tasks: T1A "P1 task one" (assigned owner), T1B "P1 task two", T2 "P2 secret task" (assigned owner), TW2 "W2 task". Personal tokens (owner, member) were inserted by SQL; agent tokens come from the real code paths.

Agents: **Agent A** (created in the Settings → Agents UI; read-write, Edit on P1, owner Olivia), **Agent B** (lib `createAgent`; read scope, View on P1), **Agent C** (write scope, View on P1), **Agent D** (write, Edit on P1; later deleted in the UI), **Agent E** (owner Adam; full_access P1, edit P2).

Run scripts: `lib.sh`, `run1.sh` to `run7.sh` (outputs in `run*.out`), `mcp.sh`. Tokens are in `~/.config/kanbanica/accept10.env` (keys `TOK_OW`, `TOK_MW`, `TOK_A`, `TOK_A2`, `TOK_B`, `TOK_C`, `TOK_D`, `TOK_E`).

## 1. Access cap (run1.out)

All PASS, 34 checks. Agent A (Edit on P1) and Agent B (View on P1):

| # | Check | Expected | Actual | Result |
|---|-------|----------|--------|--------|
| C1/C1b | A `list_workspaces` | W1 only | `[ws-w1]` | PASS |
| C2/C2b | A `list_projects` | P1 only | P1 only | PASS |
| C3/C4 | A `list_lists` P1 / P2 | ok / not found | ok / `Project not found` | PASS |
| C5/C5b | A `list_statuses` P2 list / P1 list | not found / ok | `List not found` / ok | PASS |
| C6/C6b | A `get_task` P2 task / P1 task | not found / ok | `Task not found` / ok | PASS |
| C7 | A `list_task_statuses` on P2 task | not found | `Task not found` | PASS |
| C8 | A `set_task_status` on P2 task | not found | `Task not found` | PASS |
| C9 | A `create_task` on P2 list | reads as not found | `List not found, or it is archived.` | PASS |
| C9b-d | A `add_comment`/`update_task` on P2 task, `get_task` on W2 task | not found | `Task not found` x3 | PASS |
| C10 | A `create_project` | refused | `Agents can't create projects.` | PASS |
| C11/C11b | A `list_notifications`, `mark_notifications_read` | refused | `Agents have no inbox.` x2 | PASS |
| C12/C12b | A `search_tasks "task"` | only P1 | P1 tasks only, no "P2 secret" | PASS |
| C13/C13b/C13c | A `list_my_tasks` | only P1; owner control sees P2 | A: P1 task one only; owner: both | PASS |
| C14 | A `get_current_sprint` on P2 | not found | `Project not found` | PASS |
| C15/C15b | A `list_members` | all members, no agents (by design) | Adam, Mia (and owner listing), no agents | PASS |
| B1/B2 | B reads P1 task / P2 task | ok / not found | ok / `Task not found` | PASS |
| B3-B7 | B `create_task`, `add_comment`, `update_task`, `assign_task`, `set_task_status` | refused read-only | `This token is read-only.` x5 | PASS |

Grant levels (run3.out, Agent C: write scope, View grant), all PASS:
V1 comment ok. V2 `update_task`, V3 `create_task`, V4 `set_task_status`, V5 `assign_task` refused (`Task not found, or you do not have permission to do this.`). V6 P2 not found.

## 2. Authorship (run2.out, run2b.out)

Agent A: assign Mia to T1B, comment on T1B, update title and priority, set status "In Progress", create task assigned to Mia, comment on it, `assign_task` with no userId.

| # | Check | Expected | Actual | Result |
|---|-------|----------|--------|--------|
| A1-A6 | Calls succeed | ok | all `isError:null` | PASS |
| A7 | `assign_task` without `userId` | assigns the owner | assignee Olivia Owner | PASS |
| S1 | `comment.agent_id` / `author_id` | 2 rows, `agent_id`=A, `author_id`=owner | 2 | PASS |
| S2/S2b | `task.reporter_agent_id` / `reporter_id` on the created task; owner-made tasks | A / owner; null for owner-made | `A/owner`; 0 stamped | PASS |
| S3 | `activity_log.agent_id` | stamped on A's actions | `assignee_added, comment_added, priority_changed, status_changed, task_created, title_changed` | PASS |
| S3b/S3c/S3d | `activity_log.user_id` = owner; no `agentId` left in `meta` | 0 offenders | 0 / 0 / 0 | PASS |
| S4/S4b | member notifications `actor_agent_id`=A, `actor_id`=owner | rows exist | 6 rows | PASS |
| S5/S5b | titles | all `Agent A (agent) ...` | 6 of 6, e.g. `Agent A (agent) assigned you to "P1 task two"` | PASS |
| S6/S6b | owner not notified of own agent's actions | 0 | Olivia had 0 notifications | PASS |
| G1 | `get_task` agent comment author | `{type:"agent", id:<agentId>, name, onBehalfOf:{id,name}}` | exact match | PASS |
| G2 | member sees the same author | agent | agent | PASS |
| H1 | human comment author | `{type:"human", id, name}` | `{"type":"human","id":<Mia>,"name":"Mia Member"}` | PASS |

## 3. Lifecycle

| # | Check | Expected | Actual | Result |
|---|-------|----------|--------|--------|
| UI1 | Create Agent A in Settings → Agents (name, Read and write, P1 = Edit) | row appears, token shown once | row "Agent A / Olivia Owner / 1 / Read and write"; token dialog with copy command | PASS |
| L1 | Revoke A's token (UI confirm dialog) | next call fails | `Unauthorized`, `revoked_at` set | PASS |
| L2 | Old token after reissue | still refused | `Unauthorized` | PASS |
| L3 | Issue new token (UI) | new token works, grants kept | `get_task` P1 ok, P2 `Task not found` | PASS |
| O1-O3c | Agent E, owner Adam ADMIN: reads and edits P2, creates in P1; Adam not self-notified | works | ok; Adam 0 notifications | PASS |
| O4-O7 | Adam demoted to MEMBER with VIEW on P1 only | reads P1, edit/create refused (grant full_access capped), comment ok | read ok; `update_task`/`create_task` refused; comment ok | PASS |
| O8, O9, O9b, O9c | P2 private, Adam has no row (run4b.out) | E: not found, hidden from project list and search | `Task not found`; P2 absent; no search hit | PASS |
| 2b | P2 public, Adam MEMBER (run4b.out) | view level only | comment ok, `update_task` refused | PASS |
| O10 | Adam demoted to GUEST | not found everywhere | `Task not found`, `list_workspaces` empty | PASS |
| O11/O11b | Adam back to ADMIN | agent works again, nothing revoked | works; 1 live token | PASS |
| R0-R3b | Remove Adam from W1 in Settings → Members (UI) | E token revoked in same transaction, agent stays, other tokens untouched | token `revoked_at` set, 0 live, agent row stays, other 4 live tokens untouched | PASS |
| R2/R4/R4b | E call after removal; after re-adding Adam to W1 (SQL row) | refused; rejoin does not revive | `Unauthorized` both times; 0 live tokens | PASS |
| U1/U1b/U2 | Owner banned (SQL), then unbanned | agent refused while banned | `Unauthorized` (owner's own token too), works after unban | PASS |
| U3/U4 | `integration_settings.mcp_enabled=false` | endpoint 404 for agent token | 404; works again when on | PASS |
| X1-X3 | Delete Agent D (UI confirm dialog) | agent, tokens, grants gone | all 0 | PASS |
| X4/X5 | D's comment and activity kept | kept | 1 comment, 2 activity rows | PASS |
| X6 | D's old token | refused | `Unauthorized` | PASS |
| X7/X8 | `get_task` D comment author | `Deleted agent` with `onBehalfOf` owner; others unaffected | `{"type":"agent","id":<D>,"name":"Deleted agent","onBehalfOf":{Olivia}}`; Agent C intact | PASS |

## 4. Web read models (logged in in BrowserOS Neo)

| # | Check | Expected | Actual | Result |
|---|-------|----------|--------|--------|
| N1 | `GET /api/me/notifications?workspaceId=ws-w1` as Mia | `actorType`, `actorAgentId`, `actorAgentName`, `actorAgentImage` present | 6 items, each `"actorType":"agent"`, `actorAgentName":"Agent A"`, `actorName":"Olivia Owner"`, title `Agent A (agent) ...` | PASS |
| W1 | Task activity feed (T1B, as Mia) | agent avatar, name, "Agent" badge, "for Olivia Owner" on comment and activity rows | all rows show `Agent A [Agent] for Olivia Owner` | PASS |
| W2 | Space activity (P1) | badge and "for" on rows | yes | PASS |
| W3 | Workspace overview, Recent Activity | same | yes | PASS |
| W4 | Inbox | badge and "for Olivia Owner" on each item | yes (6 items) | PASS |
| W5 | Reporter row (inbox inline task panel, task created by A) | agent with badge, "for Olivia Owner" | `Reporter / AA / Agent A / Agent / for Olivia Owner` | PASS |
| W6 | Feed filter on a task with agent items | All activity / People / Agents | options present; People hides agent rows; Agents hides human rows | PASS |
| W7 | Feed filter on a task with no agent items (TW2) | no filter shown | no "All activity" control | PASS |
| W8 | Deleted agent in the feed (T1A) | "Deleted agent" + badge + "for Olivia Owner" | yes, for comment and priority-change row | PASS |
| W9 | Personal API tokens page | no agent tokens; hint to Settings → Agents | no agent rows; hint line present | PASS |
| W10 | Audit log | `agent.created`, `agent.token_revoked`, `agent.token_issued`, `agent.deleted`; no token or hash | 4 rows from UI actions, metadata `{name, scope, grantCount, workspaceId}` only | PASS |

## Superseded FAILs (script defects, not product bugs)

- run2.sh: S3, S4, S4b, S5, S5b, S6b FAILed because my SQL used `notification.user_id` / `activity_log.action`; the columns are `recipient_id` and `event_type`. The writes had already happened; I re-ran only the SQL half as run2b.sh, all PASS.
- run4.sh: O8 and O9 FAILed because P2 was a public project, so a MEMBER owner legitimately sees it at view level (E correctly could not edit it). The scenario was wrongly designed; run4b.sh makes P2 private and PASSes.

## Observations (not failures)

1. Cookie clash: `localhost` cookies are not isolated by port, and this stack uses the same `APP_SECRET` as the 0.9.0 stack on 3910. Signing in on 3920 replaced the shared `better-auth.session_token` cookie, which may have signed out an open tab on 3910. `127.0.0.1:3920` is refused by the origin check (`INVALID_ORIGIN`), so use `http://localhost:3920`.
2. `create_task` on a list the owner cannot reach (Agent E, P2 private) answers `Task not found, or you do not have permission to do this.`, while an agent with no grant gets `List not found, or it is archived.` Both read as not found; the wording differs and says "Task" for a list.
3. The Reporter row exists only in `TaskDetailPanel` (inbox inline panel). The full `/[workspaceId]/task/[taskId]` page shows no reporter row at all. Looks pre-existing, not an agent regression.
4. Agents created by script (`lib/agents.ts` directly) write no audit entry; only the actions do. Expected.

## Stack state for the UI reviewer

Left running. Unread notifications for Mia reset to unread. Agent A: 3 comments plus activity; Agent C and E comments on T1A; Agent D deleted with its comment and priority change still in the feed (task "P1 task one"). Owner session is signed in in BrowserOS tab "localhost:3920/ws-w1/api-tokens".
