# Task 6 report: MCP tools (0.13.0)

Branch `wt-13-task6`, cut from `ef94d4d` (feat/pm-agent-workflow with 0.13.0 Tasks 1-5). Merged in: `wt-13-task4` at `e2b8221` (Task 4 fix round) and `feat/pm-card-model` at `545f64f` (0.12.0 Task 6 fix round). No migration, no schema change.

Status: DONE. Tool count is 43 (40 + 3).

## What was built

- `lib/mcp/server.ts`: three new tools (`whoami`, `update_comment`, `edit_task_description`); `list_my_tasks` gains `statusRoles` and `waitingOnMe`; `create_task` and `create_subtask` gain `notify`; `get_task` comment and reply authors gain `isMe`, `isOwner`, `sameOwner`; `CREATE_LIMIT_PER_HOUR = 300` and a third bucket in `writeBlocked`; new `SAFE_ERRORS` entries; description edits for `update_task`, `get_task`, `create_task`, `create_subtask`, `list_my_tasks`.
- `lib/mcp/server.test.ts`, `app/api/mcp/route.test.ts` (tool count 43, and `comment-service` mock now spreads the original so the module's error constants exist at import).
- `docs/mcp.md` (tool table, count, §5.2, §11.1, §11.4, §12, §13, new §16) and `docs/mcp-user-guide.md`.

## Signature table (every new or changed tool)

| Tool | Annotations | Params | Result |
|---|---|---|---|
| `whoami` (new) | read, `needsSession` | none | `{ user: { id, name, email }, agent: { id, name } \| null, session: { id, name, label, parentAgentId } \| null, scope: "read" \| "write", workspaceId: string \| null }` |
| `update_comment` (new) | write, idempotent, not destructive | `{ commentId: z.string(), text: z.string().trim().min(1).max(50_000) }` | `{ commentId, changed, url }` |
| `edit_task_description` (new) | write, not destructive, **no** `idempotentHint` | `{ taskId: z.string(), append?: z.string().trim().min(1).max(100_000), section?: { heading: z.string().trim().min(1).max(200), content: z.string().max(100_000), mode?: "replace" \| "append" } }` | `{ changed, outcome: "appended" \| "replaced" \| "created" \| "unchanged", url }` |
| `get_task` (changed) | read | unchanged | `comments[].author` and `replies[].author` (human and agent shapes) gain `isMe`, `isOwner`, `sameOwner` |
| `list_my_tasks` (changed) | read | adds `statusRoles?: z.array(z.enum(STATUS_ROLES)).min(1).max(9)`, `waitingOnMe?: boolean` | items gain `status.role`; with `waitingOnMe` each item gains `waiting: { since, assignedToMe, movedBy: { type: "human" \| "agent", id, name } \| null }` |
| `create_task` (changed) | write, creates | adds `notify?: boolean` | unchanged |
| `create_subtask` (changed) | write, creates | adds `notify?: boolean` | unchanged |
| `update_task` (changed) | write, idempotent | unchanged | unchanged (description text only) |

Deviation from the brief's table: `edit_task_description.outcome` has a fourth value, `"unchanged"`. See decision 3.

Descriptions are the brief's text, except `list_my_tasks`, `get_task`, `create_task`, `create_subtask` and `update_task`, where the merged 0.12.0 wording is kept and the 0.13.0 clauses are added (preflight F8): `list_my_tasks` keeps "When nextCursor is not null, call again with cursor set to it to get the next page." and "Use this to answer"; `create_task` and `create_subtask` say "they are notified unless notify is false" (F1); `create_task` ends its notify sentence with "Pass notify: false to create without notifying anyone."

## Lead decisions applied

1. **Comment edit with `keepImages`.** After `convertText` (which already runs `validateTiptapDoc` in comment mode), `update_comment` refuses a body that is not `{ type: "doc", content: [non-empty array] }` with `COMMENT_TEXT_ERROR` = "The comment text could not be converted." (in `SAFE_ERRORS`) before `editComment` is called. Tests: a doc with no content array, with non-array content, a non-doc root, a doc holding a node outside the allowlist, and a converter error; `editComment` is never called in any of them.
2. **Description edits.** `convertText(..., "description", ...)` runs `validateTiptapDoc` in description mode on the whole converted doc; only `doc.content` goes to `updateTaskDescription` as blocks. Attachments resolve through `listDescriptionAttachments(actor, taskId, ids)`, which returns only this task's inline attachments, so a foreign id stays plain text; file keys come from the database row. Tests: a foreign attachment id stays text, a forged `noteImage` attribute and a node outside the allowlist are refused before the service.
3. **Task 4 fix round (merged, `e2b8221`).** A section edit on a missing section with nothing to add returns `{ ok: true, changed: false, outcome: "created" }`; the tool reports that as `outcome: "unchanged"` (test). The service still says `created`, so the tool maps it; every other outcome passes through. Blank section content (`""` or whitespace) is sent as `blocks: []`: the converter would otherwise return one empty paragraph, which would stay under a cleared heading and would create a heading for a missing section (found by a failing test, then fixed). The tool description says "Empty content with mode replace clears the section; a missing section with empty content is left alone."
4. **SAFE_ERRORS** gains `DESCRIPTION_TOO_LONG_ERROR`, `DESCRIPTION_UNREADABLE_ERROR`, `SECTION_HEADING_ERROR`, `COMMENT_NOT_FOUND_ERROR` (themselves), `COMMENT_EDIT_OWN_ERROR` (to "You can only edit your own comments: those with author.isMe true in get_task.") and `COMMENT_TEXT_ERROR`. The tool-level fixed texts "Pass exactly one of append or section." and "Use waitingOnMe or statusRoles, not both." are strings in `server.ts`.
5. **`feat/pm-card-model` 545f64f merged.** Its conditional `creates` (a function of the args, used by `set_task_tags` with `createMissing`) goes through the same `writeBlocked`, so such a call now consumes `mcp:create` and `mcp:create-hour`. Tests cover the keys and a refusal when only the hourly bucket is spent. One conflict, in `docs/mcp.md` §11.4 (the rate table); both sides kept.
6. **Preflight (Task 6 findings).** F1 copy, F8 (merged text kept, one count test named "tool count is N + 3 (33 in 0.11.0, 40 in 0.12.0, 43 in 0.13.0)", the two exact rate-limit assertions updated), F11 (300 an hour; docs say rejected calls count and name every tool the cap covers), F14 (`whoami` has `needsSession`, test), F19 (a `Viewer` is built once in `createMcpServer` and threaded through `commentAuthor` and `commentView`, including the reply recursion), F6 (own volume `kanbanica-13t6-node-modules`).

## Tests (names from the brief)

All in `lib/mcp/server.test.ts`: tool count is N + 3; whoami returns user, agent, session, scope and workspaceId (personal token, named agent, session); whoami works with a read-only token (and is refused when the session could not be attached); update_comment and edit_task_description are refused for read-only tokens (the read-only table and `mocks.editComment` / `mocks.updateTaskDescription` not called); edit_task_description is not marked idempotent; get_task comment authors and replies carry isMe, isOwner and sameOwner (session and named-agent viewers, plus the updated old exact-shape tests); update_comment converts the text, passes keepImages and returns changed; update_comment maps Unauthorized to Comment not found and the own-comments message; edit_task_description needs exactly one of append or section; edit_task_description passes converted blocks with mentions and attachments; list_my_tasks passes statusRoles and returns status.role; list_my_tasks waitingOnMe calls listWaitingOnMe and returns waiting; list_my_tasks refuses waitingOnMe with statusRoles; create_task and create_subtask pass notify; create tools consume the hourly bucket; other writes don't; every new service message is in SAFE_ERRORS. Extra: description text tests, the section and unchanged cases above, update_comment non-doc refusals, foreign attachment, `set_task_tags` with `createMissing` hourly bucket.

## Verification

- RED (before any production code): `pnpm vitest run lib/mcp/server.test.ts app/api/mcp/route.test.ts` -> 66 failed, 428 passed (the failures are the new tools, markers, buckets and SAFE_ERRORS texts missing).
- GREEN after the code: `pnpm vitest run lib/mcp app/api/mcp` -> 565 passed, 1 failed (blank section content produced `[{type:"paragraph"}]`, not `[]`); fixed, see decision 3. Typecheck clean on that state.
- Final, after both merges (Docker `node:26-bookworm-slim`, own volume `kanbanica-13t6-node-modules`): `pnpm typecheck` clean, `pnpm lint:tokens` clean, `pnpm test` 205 files, 3853 tests passed. The `545f64f` merge also brought the 0.12.0 UI tasks into this branch; the run covers them.
- Biome on `lib/mcp/server.ts`: only finding kinds that were already there at `ef94d4d` (`useImportType` on the same 10 import lines, `useUnicodeRegex` x2, `noAwaitInLoops`, `useDestructuring`); formatted with `biome format`, so no format finding. `server.test.ts` and `route.test.ts` keep their baseline `useImportsFirst`, `noAwaitInLoops`, `useUnicodeRegex` and format findings; the new tests add `noAwaitInLoops` in a few `for ... await call` loops, the same pattern the file already uses.
- ~~Manual check (brief step 5) not run: no running app in this environment. The behavior is covered by the mocked tool tests and the service tests of Tasks 2 to 5.~~ Superseded (final fix wave).

## Notes for the lead

- `app/api/mcp/route.test.ts` is outside the brief's file list. Its two `toHaveLength(40)` became 43, and its `comment-service` plain mock now spreads the original: `server.ts` reads `COMMENT_EDIT_OWN_ERROR` at import to build `SAFE_ERRORS`, which a plain factory without it makes throw.
- `outcome: "unchanged"` is the one addition to the signature table. If the lead prefers `outcome: "created"` with `changed: false`, it is a one-line change plus one test.
- The heading in a `section` is capped at 200 characters in the zod schema, and the service caps the normalized text too.
- The project map file is missing in this worktree (`.claude/memory/reference-project-map.md`: "File does not exist").

## Real-stack check (brief step 5, base 915d583 merged into the branch)

Setup: Postgres 17 and `next dev` in Docker on one private network, migrations applied, one workspace with an owner and a teammate, a write and a read token for the owner and a write token for the teammate, MCP on (default). Tokens were throwaway strings kept only in `/tmp` scripts that were deleted. Project created through `create_project` with `statusTemplate: full_workflow`. Everything below ran over HTTP against `/api/mcp`.

| Check | Result |
|---|---|
| `whoami`, no session id | `session: null`, `agent: null`, `scope: write`, owner as `user` |
| `whoami`, with the id from `initialize` | `session: { id, name: "owner write · 8b1a", label: null, parentAgentId: null }` (created on that call) |
| `whoami`, read token | works, `scope: read` |
| `create_task`, default, assignee + `<@mate>` in the description | notifications `task_assigned` and `mention_description` for the mate |
| `create_task`, `notify: false`, same assignee and mention | no notification rows for the task; `task_created` activity row still written |
| `set_task_status` into "Waiting on You" by the owner's session | `waiting_on_you` rows for the owner and for the assignee, titled "owner write · 7e94 (agent for Olive Owner) is waiting on you: ..." |
| `list_my_tasks` `waitingOnMe` (owner, not assigned) | 1 item, `waiting.assignedToMe: false`, `movedBy: { type: "agent", ... }`, `status.role: waiting_on_owner` |
| `list_my_tasks` `waitingOnMe` (assignee) | same item, `assignedToMe: true` |
| `list_my_tasks` `statusRoles` | `["waiting_on_owner"]` returns that task; `["todo"]` returns only the todo-role one; default list shows `status.role` on both |
| `waitingOnMe` + `statusRoles` | "Use waitingOnMe or statusRoles, not both." |
| `edit_task_description` append (twice) | both appended; the second adds the text again (not idempotent, as documented) |
| section replace, own inline image | image node kept, row kept |
| section replace, forged ids: another task's inline attachment, an unknown id | both stay plain text ("theirs", "ghost"); the other task's attachment row untouched |
| section append / clear / missing section with empty content / missing section with content | `appended` / `replaced` (heading kept, body empty) / `changed: false, outcome: "unchanged"`, nothing written / `created` under a new level-2 heading |
| section replace that drops the only link to an inline image | attachment row deleted; activity rows written with the matched heading; none for the no-ops |
| neither or both of `append`, `section` | "Pass exactly one of append or section." |
| `update_comment` on a session's own comment with an image | `changed: true`, text replaced, the `noteImage` node and its attachment row kept, "edited" set, the newly mentioned teammate got `mention_comment` |
| same text again | `changed: false` |
| edits to a teammate's comment, the owner's by-hand comment (as a session), the session's comment (as the plain token) | each refused with "You can only edit your own comments: those with author.isMe true in get_task." |
| plain token edits its own by-hand comment, teammate edits own | `changed: true` |
| missing comment id | "Comment not found" |
| `get_task` markers | session sees `isMe` on its own, `isOwner` on the owner's by-hand comment, none on the teammate's; the plain token sees `sameOwner` on the session's comment and `isMe` on its own |
| hourly counter | after 5 creates: `mcp:create-hour:<owner>` = 5 in one hourly window, `mcp:create:<owner>` = 5 across two minute windows; reads and refused read-token calls added nothing |
| read token on `update_comment`, `edit_task_description`, `create_task` | each "This token is read-only."; reads still work |

One defect found and fixed (lead's review finding, confirmed live): a no-op `replace` or `append` on an existing section returned `changed: false` with `outcome: "replaced"` or `"appended"`. Every `changed: false` result is now `outcome: "unchanged"` (regression tests: a replace of identical text, an append of nothing, and a whole-description append, all with the service saying `changed: false`). Checked live afterwards: replacing a section with its own text and appending nothing both return `unchanged`, with no activity row. The docs (`docs/mcp.md` §16.5, user guide) still describe `unchanged` only for a missing section; the lead assigned that wording to the docs writer.

Teardown: both containers, the network, the node_modules volume and the anonymous Postgres volume removed (the volume was confirmed as mine by its WAL before removal), the app's `uploads/` test image removed, `/tmp` helper scripts deleted. The remote host was not used. Final state of the code: `tsc` and `biome format` clean; `pnpm vitest run lib/mcp app/api/mcp` 579 passed.

## Worth remembering (project map)

Suggested line: "MCP tools live in `lib/mcp/server.ts` (43 tools after 0.13.0, counts asserted in `lib/mcp/server.test.ts` and `app/api/mcp/route.test.ts`); 0.13.0 tools call `comment-service.editComment`, `task-description-service.updateTaskDescription` and `waiting-queue.listWaitingOnMe`; every create tool (and `set_task_tags` with `createMissing`) also consumes `mcp:create-hour:<userId>` (300 an hour)."
