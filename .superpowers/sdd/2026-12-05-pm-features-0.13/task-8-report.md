# Task 8 report: docs for 0.13.0

Branch `wt-13-task8`, cut from `915d583`, then fast-forwarded to `f4544b7` (`feat/pm-agent-workflow` with the Task 6 fix `64d2aed`, which makes every no-op `edit_task_description` read `outcome: "unchanged"`). No code changed. No migration.

## Files changed

- `docs/mcp.md`
- `docs/mcp-user-guide.md`
- `docs/agents.md`
- `docs/task-model.md`
- `docs/permission-model.md`

## What changed, by file

**`docs/mcp.md`**
- Header line names sections 15 and 16. §5.1 `set_task_status` row points at the waiting notice. §11.1 says `notify: false` skips all three create notices. §14.3 gives the tool count for 0.13.0 (43).
- §16 gets the signature table from the Task 6 report at the top, the comment-marker table (agent viewer and personal token without a session), the personal-token rule for `update_comment`, the "edited mark is the only trace" sentence, the deleted-comment change, the `notify` rationale and cost, and the `edit_task_description` details (lock, snapshot, stored shape, activity texts, size cap, every no-op reads `unchanged`).
- New §16.7 (the waiting queue: rules, since fallback, list move ends agent attribution, cards created in a waiting status are not queued, the count route) and §16.8 (the `waiting_on_you` notification: when, who, `includeActorUser`, no double notice, titles).
- §16.1: `whoami` no longer says it "counts against no rate limit"; the per-request limits still apply.
- §11.4 and §16.6 already had the `mcp:create-hour:<userId>` row (300 an hour), "rejected calls count" and the covered tools; checked against `writeBlocked` and left.

**`docs/mcp-user-guide.md`**
- New "## Working with your owner": `whoami`; `isMe` / `isOwner` / `sameOwner`; `update_comment`; asking for input with `set_task_status` to a `waiting_on_owner` status; `list_my_tasks` `waitingOnMe` and `statusRoles`; `edit_task_description` for notes; `notify: false` for bulk creates. The three loose paragraphs Task 6 had placed after "Descriptions" moved into it.
- Limits paragraph now names `set_task_tags` with `createMissing: true` (lead item 1). Intro bullets mention comment edits, partial description edits and asking for input. The Descriptions paragraph says what a no-op returns.

**`docs/agents.md`**
- New "## PM workflow and agents (0.13.0)" with "What agents can do", "Comment identity" and "Waiting on owner". There was no "What agents can do" heading in the file, so `update_comment` lives in that new subsection.
- F2 (a list move ends the agent-moved queue entry), F17 (a card created directly in Waiting on You is not queued; move it with `set_task_status`) and F19 (no activity row for agent comment edits; the "edited" mark is the only trace) are written in.
- Line 161 now lists `mcp:create-hour`. Line 280 now reads "Only `set_task_tags` with `createMissing: true` counts against the create limits." (lead item 2; same meaning as the 0.12.0 fix).
- The Notifications section names `waiting_on_you` as a second exception to the self-filter. Test table has three new rows. Status line mentions 0.13.0.

**`docs/task-model.md`**
- "The `waiting_on_owner` role (0.13.0)" under Status roles, "Description edits (0.13.0)", "Quiet create (0.13.0)", two new activity rows (`status_changed`, `description_updated`), the notification sentence, the "Not in 0.12.0" bullet (the queue is no longer planned), and test rows.

**`docs/permission-model.md`**
- Comment-edit rule (web author column vs MCP `isMe`), description partial-edit level, two agent bullets, test rows.

## Verification

- `docker run --rm --name kanbanica-test-wt-13-task8 -v "$PWD":/w -w /w node:26-bookworm-slim node scripts/sync-readme.mjs --check`: "README's image-tag block is already in sync with package.json." (This is what `pnpm docs:check` runs.)
- Every behavior was read in code on `f4544b7`: `lib/services/waiting-queue.ts`, `lib/services/task-service.ts` (`setTaskStatus`, `waitingActorName`, `createTask` notify), `app/actions/task.ts` (`bulkUpdateStatus`), `lib/services/task-description-service.ts`, `lib/description-sections.ts`, `lib/services/comment-service.ts` (`editComment`), `lib/author.ts` (`commentMarkers`), `lib/mcp/server.ts`, `app/api/me/waiting-on-me/route.ts`, `lib/notifications/*`, `lib/activity-descriptions.ts`. Tool count: 43 `define(` calls.
- Test files named in the docs exist (`ls`).

## Where the code differs from the plan (the code wins in the docs)

1. `edit_task_description` `outcome` has a fourth value, `"unchanged"`, for every no-op (`64d2aed`). The plan table had three.
2. `update_comment` has one more fixed error: "The comment text could not be converted." (in `SAFE_ERRORS`).
3. The queue ignores a `status_changed` row when a newer `task_moved` row exists (F2 fix round). The plan's Ruling 5 did not say so.
4. `whoami` is `needsSession` (F14). The plan's table did not show it.
5. The agent's `update_comment` and `edit_task_description` count against `mcp:write` only. Only `set_task_tags` with `createMissing` joins the create buckets.
6. F18 (a toast on `res.error` at the web `editComment` call site, `components/task/task-activity-feed.tsx:893`) is not in the code yet, so the docs do not mention it.
7. `docs/task-model.md` still holds two `<!-- CHECK AFTER TASKS 7-8 MERGE -->` comments (lines 70 and 201 before my edits). They belong to the 0.12.0 docs work and are untouched.

## CLAUDE.md block for the lead (do not apply from here)

The section "### Card Type, Refs, Links and Status Roles" does not exist in `CLAUDE.md` on this branch. It comes from the 0.12.0 Task 10 block. If it is still missing when you apply this, create it with the three bullets below.

In "### Notifications", after the per-trigger defaults bullet:

```markdown
- **Self-filter exception:** `createNotifications({ includeActorUser: true })` keeps the actor's own user as a recipient (mute and preference checks still apply). Only `setTaskStatus` passes it, for a non-web actor: an agent moving a task to a `waiting_on_owner`-role status tells its owner with `waiting_on_you`. Recipients of `waiting_on_you` (human assignees, plus the owner for a non-web actor) are left out of that move's `task_status_changed` / `task_completed`. Web `bulkUpdateStatus` sends it to each task's assignees only. `moveTask` and `bulkMoveTasks` never send it. Defaults: in-app, push and email on, sound off.
```

In "### My Tasks (global)":

```markdown
- My Tasks opens with a **"Waiting on you"** group (`getWaitingOnMe`, `app/actions/my-tasks.ts`, backed by `lib/services/waiting-queue.ts`); a task in the Waiting group leaves the other groups, so no card shows twice, and a `?focus=` link hides the group. The sidebar My Tasks item shows the queue count as a badge, read from `GET /api/me/waiting-on-me` (`{ count }`, refreshed every 30 s and on realtime `data_changed`). Not on the Workspace Overview.
```

In "### Agents as Authors":

```markdown
- **Comment identity:** `commentMarkers` (`lib/author.ts`) decides `isMe` / `isOwner` / `sameOwner` for `get_task` comment authors (`whoami` says who the connection is). Over MCP only `isMe` comments can be edited (`update_comment`, `editComment` in `comment-service.ts`); on the web a person edits comments whose author column is theirs, including their agents'. An agent's edit writes no activity row: the web "edited" mark is the only trace.
```

In "### MCP Server & API Tokens", in the Rules bullet:

```markdown
Every create tool (`create_task`, `create_subtask`, `create_project`, `create_list`, `create_status`, and `set_task_tags` with `createMissing`) also consumes `mcp:create-hour:<userId>` (300 an hour, `CREATE_LIMIT_PER_HOUR` in `lib/mcp/server.ts`). Rejected calls count.
```

In "### Card Type, Refs, Links and Status Roles":

```markdown
- **Waiting queue:** derived, never stored (`lib/services/waiting-queue.ts`): open tasks in a `waiting_on_owner`-role status where the person is a human assignee or an agent acting for them made the latest move into that status. `setTaskStatus` and `bulkUpdateStatus` log `status_changed` with `to`; a list move writes none, so it ends the agent-moved queue entry. A card created straight into a waiting status is not queued: move it with `set_task_status`.
- **Description edits:** partial edits go through `updateTaskDescription` (`lib/services/task-description-service.ts`), which merges under a row lock; pure rules in `lib/description-sections.ts`. Never merge description content outside that lock. A full `updateTask` takes no such lock, so the lock protects partial edits from each other only.
- **Quiet create:** `notify: false` on `createTask` / `createSubtask` silences every create notification (`task_created`, `task_assigned`, `mention_description`); activity and refresh still run.
```

Optionally in "### Task Descriptions": "- Partial edits (`edit_task_description`) are covered under Card Type, Refs, Links and Status Roles."

## Suggested CHANGELOG lines for 0.13.0

Per the plan, 0.13.0 has no migration. Base for the changelog is `v0.12.0`.

```markdown
### Added
- `whoami` tells an MCP client who it acts as: the person, the named agent, the session, the token's scope and its workspace restriction.
- `get_task` marks each comment author with `isMe`, `isOwner` and `sameOwner`, and `update_comment` edits a comment the agent wrote itself. Images on the comment stay, and people newly mentioned are notified.
- `edit_task_description` adds to a description or replaces or extends one section under a heading, without sending the rest. Edits made at the same time never overwrite each other.
- A "Waiting on you" queue. A move into a status with the role `waiting_on_owner` notifies the task's assignees, and the owner when an agent made the move. The queue shows as the first group on My Tasks and as a count on My Tasks in the sidebar. `list_my_tasks` takes `waitingOnMe` to read it and `statusRoles` to filter by role. The new notification is "Waiting on you" in Notification settings and in the Inbox filters.
- `notify: false` on `create_task` and `create_subtask` creates quietly: no notice to project members, assignees or people mentioned in the description. The activity entry and the live board update still happen.

### Changed
- Editing a comment on the web now notifies people newly mentioned in it, as posting a comment does.
- Editing a deleted comment is refused ("Comment not found").
- People who get "Waiting on you" for a move no longer also get "status changed" for the same move.
- MCP create tools are also capped at 300 per hour per user, on top of 30 per minute. Refused calls count toward the cap.

### Upgrade notes
- No migration.
```

On the F1 "Changed" line: `notify` is new in 0.13.0, so "`notify: false` now also silences assignee and mention notices" describes a change from the unreleased outline, not from anything a user on 0.12.0 had. The Added entry above already says all three are silenced. If you still want the Changed line, use: "- `notify: false` on `create_task` and `create_subtask` also silences the assignee and mention notices, not only the project-wide "task created" notice." It reads as new behavior to someone on 0.12.0, so I left it out of Changed.

## Open questions

- F1 Changed line: see above. Add it or fold it into Added (my default)?
- `docs/mcp.md` §16.2 documents a personal token without a session as able to edit the person's own comments, including web comments (`commentMarkers` with no agent id makes `isMe` true for them). The plan says "MCP only when isMe", so this follows, but you may want it called out in the user guide too. It is in `docs/mcp.md` and `docs/permission-model.md` only.

## Worth remembering (project map)

- Suggested line: "The waiting queue is `lib/services/waiting-queue.ts` (derived from `status_changed` rows with `meta.to` and `task_assignee`; feeds `list_my_tasks` `waitingOnMe`, the My Tasks group and `GET /api/me/waiting-on-me`). Partial description edits are `lib/services/task-description-service.ts` with pure rules in `lib/description-sections.ts`. Comment markers are `commentMarkers` in `lib/author.ts`; comment edits go through `editComment` in `lib/services/comment-service.ts`."
- The project map file is missing in this worktree: Read of `.claude/memory/reference-project-map.md` failed with "File does not exist." Map lines go here.

## Fix round 1

Review items, applied in a new commit. Nothing was run on the host, and no code changed.

Docs edited (`docs/mcp.md`, `docs/mcp-user-guide.md`):
- `docs/mcp.md` §5.1 note (about line 278): `set_task_tags` with `createMissing: true` counts against `mcp:create` and `mcp:create-hour`.
- `docs/mcp.md` §13 Refusals (about line 624): a refused agent call consumes none of the `mcp:write`, `mcp:create` and `mcp:create-hour` budgets.
- `docs/mcp.md` §15.6 (about line 829): the `createMissing` call also counts against `mcp:create-hour` (300 an hour, since 0.13.0).
- `docs/mcp.md` §16 intro: "changes to five existing tools": new parameters on `list_my_tasks`, `create_task` and `create_subtask`, new output fields on `get_task`, and a new sentence in the `update_task` description.
- `docs/mcp-user-guide.md` "Working with your owner": "A client that keeps no session acts as you, so `isMe` also covers comments you wrote by hand, and it can edit them."

CLAUDE.md block changes for the lead (these replace or extend the matching text above):

1. "### Agents as Authors", the existing Notifications bullet: change "with one exception: an agent that addresses its owner directly (...)" to "with two exceptions: an agent that addresses its owner directly (...) (`DIRECT_ADDRESS_TRIGGERS`), and `waiting_on_you` (`includeActorUser`, see Notifications)".
2. "Comment identity" bullet, final text:

```markdown
- **Comment identity:** `commentMarkers` (`lib/author.ts`) decides `isMe` / `isOwner` / `sameOwner` for `get_task` comment authors (`whoami` says who the connection is). Over MCP only `isMe` comments can be edited (`update_comment`, `editComment` in `comment-service.ts`); on the web a person edits comments whose author column is theirs, including their agents'. A client that keeps no session acts as the person, so `isMe` also covers comments they wrote by hand, and it can edit them. An agent's edit writes no activity row: the web "edited" mark is the only trace.
```

CHANGELOG changes (replace the matching lines above):

- Added, `edit_task_description`: "`edit_task_description` adds to a description or replaces or extends one section under a heading, without sending the rest. Two partial edits made at the same time never overwrite each other. A full `update_task` takes no lock, so it can still overwrite a concurrent edit."
- Changed, waiting notice: "A person who is both an assignee and a watcher gets 'Waiting on you' instead of 'status changed' for that move."

Ruling confirmed by the lead: the F1 `notify` text stays under Added; no Changed line for it.
