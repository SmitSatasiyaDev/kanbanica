### Task 2: Connection sessions (route, registry, start/end tools, write mark, comment `via`)

**Files:**
- Create: `lib/agent-sessions.ts`, `lib/agent-sessions.test.ts`
- Modify: `app/api/mcp/route.ts`, `app/api/mcp/route.test.ts`
- Modify: `lib/mcp/server.ts`, `lib/mcp/server.test.ts`
- Modify: `lib/services/comment-service.ts`, `lib/services/comment-service.test.ts`

**Interfaces:**
- Consumes: Task 1 (`agent` session columns, `ActorSession`, `tokenName`, limits); `consumeRateLimits`; `env.APP_SECRET`.
- Produces (`lib/agent-sessions.ts`, server-only):
  ```ts
  export const SESSION_UNAVAILABLE_ERROR = "This connection has no agent session. Use an MCP client that keeps its session (Claude Code does), or an agent token.";
  export const SESSION_NAME_ERROR = "Names are 1 to 60 characters.";
  export const SESSION_LABEL_ERROR = "Keep the label under 200 characters.";
  export function newConnectionId(tokenId: string): string;                         // `${uuid}.${sig}`
  export function verifyConnectionId(value: string | null, tokenId: string): string | null; // the uuid, or null
  export function withConnectionSession(actor: Actor, connectionUuid: string, now?: Date): Promise<Actor>;
  export function startNamedSession(actor: Actor, input: { name?: string; label?: string }, now?: Date): Promise<{ ok: true; sessionId: string; name: string; label: string | null; renamed: boolean } | { error: string }>;
  export function endConnectionSession(actor: Actor, now?: Date): Promise<{ ok: true; ended: boolean }>;
  export function markSessionWrite(actor: Actor, now?: Date): Promise<void>;
  export function defaultSessionName(actor: Actor, connectionUuid: string): string;
  ```
  - `verifyConnectionId`: null for null, values longer than 100 characters, a malformed value or a signature mismatch. Compare signatures with `timingSafeEqual`.
  - `withConnectionSession`:
    1. No `actor.tokenId` → actor unchanged.
    2. One select of `agent` where `kind = 'session'`, `tokenId`, `connectionId` and `endedAt IS NULL`, ordered by `createdAt desc`, limit 1.
    3. Found but `isSessionIdle` → set `endedAt = now` (`updatedAt` too), clear `workingSince` / `note` on its `task_agent_assignee` rows, and treat it as not found.
    4. Found → fire-and-forget touch of `lastSeenAt` where `last_seen_at < now - SESSION_TOUCH_THROTTLE_MS`.
    5. Not found → `consumeRateLimits([{ key: \`mcp:session:${actor.userId}\`, limit: SESSIONS_PER_USER_PER_HOUR, windowMs: 3_600_000 }])`. If refused or the limiter throws: return the actor unchanged (log one line). Otherwise insert `{ id, kind: "session", workspaceId: actor.workspaceId, ownerUserId: actor.userId, name: defaultSessionName(...), image: null, scope: actor.scope, parentAgentId: actor.agent?.id ?? null, tokenId, connectionId, lastSeenAt: now }`.
    6. Return `{ ...actor, session: { id, name, label, parentAgentId, hasWritten: firstWriteAt !== null } }`. `actor.workspaceId` is unchanged.
  - `defaultSessionName`: `` `${actor.agent?.name ?? actor.tokenName ?? "MCP session"} · ${uuid.slice(0, 4)}` ``, trimmed to 60.
  - `startNamedSession`:
    - No `actor.session` → `SESSION_UNAVAILABLE_ERROR`.
    - Name trimmed 1 to 60 when given, else `SESSION_NAME_ERROR`. Label trimmed, up to 200, else `SESSION_LABEL_ERROR`. An empty label clears it.
    - `!hasWritten` → update the name and label in place, `renamed: true`.
    - Otherwise, in one transaction: end the current row and insert a new session row on the same `tokenId` / `connectionId` with the given name (or a new default name) and label, `renamed: false`.
  - `endConnectionSession`: no session → `{ ok: true, ended: false }`. Otherwise set `endedAt`, clear the working state on its assignee rows, and refresh `/${ws}/agents` for each workspace whose rows changed.
  - `markSessionWrite`: no-op when there is no session or `hasWritten`. Otherwise `update(agent).set({ firstWriteAt: now, updatedAt: now }).where(and(eq(agent.id, id), isNull(agent.firstWriteAt)))`, awaited.
- Produces (`app/api/mcp/route.ts`):
  - After the body is parsed: `initialize` (any JSON-RPC message in the body with `method === "initialize"`) → `connectionId = newConnectionId(actor.tokenId)`, with no DB write.
  - Otherwise, when the body holds a `tools/call` and `verifyConnectionId(request.headers.get("mcp-session-id"), actor.tokenId)` returns a uuid → `actor = await withConnectionSession(actor, uuid)`.
  - After `transport.handleRequest`, for `initialize`, return a new `Response` with the same body and status, with the headers copied plus `Mcp-Session-Id: <connectionId>`.
  - `DELETE`: switch (404) → origin (403) → token (401) → verified header → `endConnectionSession(await withConnectionSession(actor, uuid))` → `204`. A missing or invalid header also gives `204`. `GET` stays `405`.
- Produces (`lib/mcp/server.ts`):
  - In `define`, for non-read-only tools, after the read-only check and the write rate limit and before `def.run`: `await markSessionWrite(actor)`.
  - The log line adds `session=${actor.session?.id ?? "-"}` after `agent=`.
  - New tool `start_session` `{ name?: z.string().max(60), label?: z.string().max(200) }`, write. Description: "Name this connection's agent session, and optionally say what it is working on (label). Your comments, changes and tasks show under this name with an Agent badge. Calling it after the session has already written something starts a fresh session with the new name. Use one session per piece of work." Returns `{ sessionId, name, label, renamed }`.
  - New tool `end_session` (no params), write, idempotent. Description: "End this connection's agent session when its work is done. It stops showing as working. A later call starts a new session automatically." Returns `{ ended }`.
  - `commentAuthor` for agent comments adds `via` (`authorDisplay(...).via`) and `session: boolean` (`agentKind === "session"`).
  - `SAFE_ERRORS` gains the three session messages. Tool count: 28.
- Produces (`lib/services/comment-service.ts`): `CommentWithReplies` gains `agentKind: string | null`, `agentParentId: string | null` and `agentParentName: string | null`, via `const parentAgent = alias(agent, "parent_agent")` and `.leftJoin(parentAgent, eq(agent.parentAgentId, parentAgent.id))` on both comment queries. No new select.

- [ ] **Step 1: Write the failing tests.**
  - `agent-sessions.test.ts`:
    - `"newConnectionId round-trips through verifyConnectionId for the same token"`.
    - `"verifyConnectionId rejects another token's id and a bad signature"`.
    - `"rejects values over 100 characters"`.
    - `"withConnectionSession reuses the active session and throttles the touch"`.
    - `"creates a session named after the token"` (`"Claude Code laptop · 3fa2"`) / `"after the named agent"` (parent set, scope copied, `workspaceId` copied from the actor, can be null).
    - `"ends an idle session, clears its working rows and creates a new one"`.
    - `"over the hourly limit the actor is returned unchanged"`, `"with the limiter down the actor is returned unchanged"`.
    - `"startNamedSession renames in place before any write"`.
    - `"after a write it ends the old session and starts a new one on the same connection"`.
    - `"refuses without a session"`, `"refuses a 61-character name and a 201-character label"`.
    - `"endConnectionSession clears working state and refreshes the agents page"`.
    - `"markSessionWrite runs once and never for sessions that already wrote"`.
  - `route.test.ts` (real `WebStandardStreamableHTTPServerTransport`, mocked token and services):
    - `"initialize returns a signed Mcp-Session-Id and writes nothing"`.
    - `"tools/list with the session header succeeds on the stateless transport"`.
    - `"a tools/call with a valid header runs with the connection session"`.
    - `"a forged session header runs without a session"`.
    - `"DELETE ends the connection session and returns 204"`, `"DELETE without a token returns 401"`.
  - `server.test.ts`:
    - `"tool count is 28"`.
    - `"a write tool marks the session before running"` (`markSessionWrite` called before the service mock; read tools never call it).
    - `"a session on an agent token keeps the agent's grant cap"` (the service receives `actor.agent.grants` unchanged).
    - `"start_session and end_session return their results"`.
    - `"get_task marks session comments with session and via"`.
  - `comment-service.test.ts`: `"session comments carry kind and the parent agent's name"`, `"web comments have null agent fields"`.
- [ ] **Step 2: Run to see them fail.** Run in Docker: `pnpm vitest run lib/agent-sessions.test.ts app/api/mcp lib/mcp/server.test.ts lib/services/comment-service.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** to the interfaces above.
- [ ] **Step 4: Run.** Run in Docker: `pnpm vitest run lib app/api/mcp && pnpm typecheck && pnpm test`. Expected: PASS.
- [ ] **Step 5: Manual check:** connect Claude Code to a local instance with a personal token, post a comment, then call `start_session` with a name and post another. Expected: the first shows "<token name> · xxxx" with the Agent badge and "for <you>"; the second shows the new name. Quitting Claude Code sends a DELETE, if the client does, and the session ends.
- [ ] **Step 6: Commit** `feat(agents): self-registered agent sessions per MCP connection`.

**Acceptance:** every MCP connection from a session-keeping client writes under its own disposable agent identity with no human step. Forged headers do nothing. Access is unchanged.

---

