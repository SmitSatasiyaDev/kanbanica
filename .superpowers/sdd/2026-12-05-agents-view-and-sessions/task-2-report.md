# Task 2 report: connection sessions

Status: DONE. Commit a85b77c on branch worktree-agent-a7ee1282a1b73bf99 (base 54baaba). Not pushed.

## Session-header verdict: the plan's assumption holds

Checked in `@modelcontextprotocol/sdk` 1.32.2 (read from the shared `kanbanica_node_modules` volume):

- `dist/esm/server/webStandardStreamableHttp.js`
  - `validateSession()` (line ~737): `if (this.sessionIdGenerator === undefined) return undefined`. In stateless mode (the route's `sessionIdGenerator: undefined`) the transport never checks `Mcp-Session-Id`, so any value passes through untouched.
  - It never issues one either: `this.sessionId = this.sessionIdGenerator?.()` stays `undefined`, and the `mcp-session-id` response header is only set `if (this.sessionId !== undefined)` (lines ~280, 333, 636, 936). So the route has to add the header itself on `initialize`. It does, by re-wrapping the response (same body, status, headers, plus `Mcp-Session-Id`), only when the status is 2xx.
  - A stateless transport still refuses a second request (`_hasHandledRequest`), which is why the route keeps one server and transport per request. No in-process state is needed, so the "new server per request" rule is intact.
- `dist/esm/client/streamableHttp.js`
  - Line ~322: the client reads `mcp-session-id` from any POST response and stores it. Line ~77: it sends it on every later request (`_commonHeaders`). `terminateSession()` (line ~446) sends `DELETE` with the header and accepts 405 as fine.
  - Claude Code's own client is closed source, so I verified the SDK client only. Claude Code is documented as a Streamable HTTP client that follows the spec ("MUST include it on all subsequent requests"), and clients that drop the header get no session and write under the token as in 0.10.0 (Ruling 2, accepted cost).
- Route-level proof (real transport and real SDK client, `app/api/mcp/route.test.ts`):
  - "initialize returns a signed Mcp-Session-Id and writes nothing".
  - "tools/list with the session header succeeds on the stateless transport" (valid header and a made-up one both return 200).
  - "the SDK client keeps the id from initialize and sends it on every later request": a real `Client` + `StreamableHTTPClientTransport` wired to `POST`/`DELETE` through a fetch shim. Initialize carries no id; the notification, the tool call and the DELETE all carry the issued one, and the tool call reaches `withConnectionSession` with that uuid.

No alternative design was needed.

## What changed

- `lib/agent-sessions.ts` (new): the interface from the brief, exactly: `newConnectionId`, `verifyConnectionId` (null for null, over 100 chars, malformed, bad or foreign signature; `timingSafeEqual`), `withConnectionSession`, `startNamedSession`, `endConnectionSession`, `markSessionWrite`, `defaultSessionName`, the three error constants.
- `app/api/mcp/route.ts`:
  - `preflight()` (switch, origin) and `authenticate()` (token, rate limits) are shared by POST and DELETE; POST order is unchanged.
  - POST: `initialize` anywhere in the (possibly batched) body gives a new connection id and no DB write. Otherwise a `tools/call` with a verified header runs `withConnectionSession`. The id is added to a 2xx initialize response.
  - DELETE: switch 404, origin 403, token 401, then a verified header ends the session; a missing or forged header gives 204. GET stays 405.
- `lib/mcp/server.ts`: `markSessionWrite` between the write rate limit and `def.run`; `session=` in the log line; `start_session` and `end_session` (28 tools); `commentAuthor` adds `via` and `session`; three new `SAFE_ERRORS`.
- `lib/services/comment-service.ts`: `agentKind`, `agentParentId`, `agentParentName` through `alias(agent, "parent_agent")` on both comment queries. No new select. They are null for human comments.

## Tests (written first)

- `lib/agent-sessions.test.ts` (27 tests) covers every brief case plus: a never-seen session is touched, a fresh one is not; `hasWritten` mapping; `lt` throttle in the WHERE; label-only rename and empty label clears; refusal of blank names; refresh-per-workspace de-duplication; `markSessionWrite` is awaited; name cut keeps the suffix.
- `app/api/mcp/route.test.ts`: the six brief tests plus batch detection, no-header call, id not issued on a failed initialize, DELETE ordering, and the real-SDK-client test.
- `lib/mcp/server.test.ts`: all five brief tests plus: every write tool marks the session (table, with a coverage test against `listTools`), a refused write marks nothing, a failed mark refuses the call, log line, schema max lengths, error mapping, start/end not counting as a write.
- `lib/services/comment-service.test.ts`: both brief tests plus a deleted-parent case.
- Red phase: route, server and comment-service tests were run red before the code (23 failures). `lib/agent-sessions.test.ts` was written before the module but I wrote the module before running it, so it never ran red. I checked it has teeth with a mutation (broke the signature compare: 4 tests in 2 files failed), then reverted.
- Existing tests changed: the two "26 tools" counts, the "no session id is issued" assertion, the 405-on-DELETE test, the `author` shape of an agent comment (`via: null, session: false`), and the log-line assertion (`session=-`).

## Verification (Docker, node:26-bookworm-slim, pnpm 12.15.0)

- `pnpm test`: 162 files, 2425 tests, all pass.
- `pnpm typecheck`: clean.
- `pnpm exec biome check` on touched source files: `lib/agent-sessions.ts` clean; no new findings in route.ts, server.ts, comment-service.ts (the remaining ones are on lines I did not touch). Test files carry the repo's usual `useImportsFirst` findings from the `vi.mock` pattern.
- My containers ran with `--rm`; none remain. Two other `kanbanica-test-agent-*` containers on the host belong to other agents and were left alone.
- Step 5 of the brief (manual check with Claude Code against a local instance) was not run: no running app or browser in this environment.

## Decisions and deviations the lead should know

1. **`sessionAdmin` flag (small addition to the brief).** `start_session` and `end_session` do not call `markSessionWrite`. Without this, the first `start_session` would stamp `first_write_at`, so the next `start_session` would see `hasWritten` and end the session and start a fresh one, leaving a kept row for nothing. The tool description ("after the session has already written something") only makes sense if naming is not itself a write. Task 5 note: a session that only named itself has `first_write_at` null and is purge-eligible 24 h after it was last seen; an active session is never purged. If you want these two tools to count as writes, delete the `sessionAdmin` lines in `lib/mcp/server.ts` and flip the test "start_session and end_session do not count as the session's first write".
2. **Task 5 note handled.** Both session inserts (first use, and replacement after a write or an idle end) set `last_seen_at = now`; both are asserted. `first_write_at` is stamped in `define()` for every non-read-only tool except the two above, so all write paths (comment, task create/update, status, assign, attachment, project/list/status tools, notifications) are covered; the table test fails if a new write tool is not covered.
3. **DELETE is rate limited** with the same per-token and per-user check as POST (the brief's order list does not mention it). Cheap, and it stops a valid token from hammering the session lookup.
4. **`withConnectionSession` never throws.** Beyond the limiter cases in the brief, a DB error on select/insert also returns the actor unchanged with one log line (Ruling 4: a session problem never breaks a tool call).
5. **`markSessionWrite` failure refuses the call** (generic error) rather than running unmarked: the purge safety depends on the stamp existing before the write.
6. `defaultSessionName` cuts the base, not the suffix, when over 60 characters.

## Concerns

- **DELETE with a valid id and no active session** goes through `withConnectionSession`, which creates a session row (and spends one of the 300 hourly session creations) just to end it. Harmless: the row has no `first_write_at` and is purged after 24 h. This is what the brief specifies (`endConnectionSession(await withConnectionSession(...))`); a clean fix is a `create: false` option on `withConnectionSession`. Say if you want it.
- **Stale `hasWritten` inside one batched POST** (two tool calls in one JSON-RPC batch, `add_comment` then `start_session`): both see the pre-batch snapshot, so `start_session` renames in place a session that just wrote. Claude Code does not batch. Rare, and only affects the name on that session's own history.
- Idle-end in `withConnectionSession` and the end-and-restart in `startNamedSession` clear working rows but refresh nothing (the brief says only `endConnectionSession` refreshes). The Agents page's 60 s refresh covers it.
- Start-of-session rate limit is checked after the select, so reconnect loops only spend budget when a new row would be inserted.

## Worth remembering (project map lines for the lead)

- `lib/agent-sessions.ts`: connection-session registry (signed `Mcp-Session-Id`, `withConnectionSession`, `startNamedSession`, `endConnectionSession`, `markSessionWrite`); consumed by `app/api/mcp/route.ts` and `lib/mcp/server.ts`.
- `app/api/mcp/route.ts`: POST adds `Mcp-Session-Id` on initialize and attaches the session on `tools/call`; DELETE ends the connection's session.
- Memory note saved: `.claude/agent-memory/anthology-implementer/project-mcp-connection-sessions.md` (force-added, the folder is git-ignored but other notes are tracked).

---

# Fix round (review of a85b77c)

Commit 1d6f4af, same branch, on top of `feat/agents-view-and-sessions` at 501be6e (merged first; Task 5's four indexes are in 0045). Not pushed.

1. **Duplicate sessions.** `agent_session_connection_idx` is now UNIQUE on `(token_id, connection_id) WHERE kind = 'session' AND ended_at IS NULL` (`db/schema/agent.ts`, `0045_agents_view_and_sessions.sql`, `meta/0045_snapshot.json`). Migration order is unchanged: `SET LOCAL lock_timeout`, then all five partial indexes, then the tables and agent statements. I edited the SQL and snapshot by hand and confirmed with `pnpm db:generate` that drizzle-kit reports "No schema changes", so snapshot and schema agree. `withConnectionSession` inserts with `.onConflictDoNothing().returning({ id })`, and on no row re-selects the winner (it throws if there is still none). The hourly limit is checked only after the lookup finds nothing, i.e. right before an insert. Test: two parallel first calls against an in-memory unique-table stand-in give one row and the same session id; mutating the code to ignore the conflict fails it.
2. **DELETE never creates.** New select-only `findConnectionSession(actor, uuid)`; DELETE calls it, then `endConnectionSession`. No insert, no touch, no `mcp:session:` rate-limit key. An idle but still-active row is returned so it gets ended. Tests in `lib/agent-sessions.test.ts` (no writes, no rate-limit call) and `route.test.ts` (`withConnectionSession` never called by DELETE, no session budget key).
3. **In-place rename guard.** The rename update now has `isNull(agent.firstWriteAt)` in its WHERE and returns the matched id. No match falls through to end-and-restart (`renamed: false`). Tests: guard asserted via the `isNull` spy; a "concurrent write got in first" case where the update matches nothing ends the old row and inserts a new one.
4. **Fail closed.** `withConnectionSession` no longer swallows database errors (lookup, idle end, insert all throw). Limiter refusal or limiter failure still returns the actor unchanged (Ruling 4). The route catches the throw, logs one line, and calls `createMcpServer(actor, { sessionAttachFailed: true })`. `define()` then refuses every non-read-only tool, including `start_session` and `end_session`, with `SESSION_ATTACH_ERROR` ("Could not attach this connection's agent session. Try again.", in `SAFE_ERRORS`). It does this after the read-only-token check and before the write rate limit, so a refused write counts for nothing. Reads run as the token. Tests in `route.test.ts` (real transport) and `server.test.ts` (every write tool in the table).
5. **Sanitize name and label.** `cleanText`: collapse whitespace, remove `\p{Cc}` and the bidi marks (U+061C, U+200E, U+200F, U+202A-202E, U+2066-2069), collapse again, trim; the length checks run on the cleaned text. A name that is empty after cleaning gives the name error; a label that is empty clears it. I deliberately left zero-width joiners alone (emoji sequences need them).
6. **GET** answers 405 with `Allow: POST, DELETE`.
7. **Extra index (coordinator message).** `task_agent_assignee_workspace_created_idx` on `(workspace_id, created_at DESC NULLS LAST)` in schema and 0045 (placed with the other `task_agent_assignee` indexes), snapshot entry generated by drizzle-kit and moved into the 0045 snapshot, temporary 0046 files and journal entry removed. Migration test asserts the exact statement.

## Verification (Docker)

- `pnpm test`: 167 files, 2508 tests, all pass (run before one test-only typing fix).
- `pnpm typecheck`: clean after that fix; `pnpm vitest run app/api/mcp` re-run after it: 31 pass.
- `pnpm db:generate`: "No schema changes" with the edited 0045 snapshot.
- biome: `lib/agent-sessions.ts` clean.
- Not run: the migration against a real Postgres (the unique-index SQL is a one-word change from what Task 1 verified; the `DESC NULLS LAST` index is drizzle-kit's own output).

## Notes

- `startNamedSession`'s end-and-restart path still uses a plain insert. Two parallel `start_session` calls after a write would collide on the new unique index and one gets the generic error. Rare, safe, left as is.
- The fail-closed refusal also blocks `end_session`/`start_session` when attach failed. They would have returned the "no session" error anyway.
