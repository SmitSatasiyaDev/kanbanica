# Task 2 report: agent management + agent tokens

Status: DONE. Commit bbbf81e on branch `worktree-agent-a5cc51e92dda1d6e1` (base 6d56ce0). Not pushed.

## Built
- `lib/agents.ts`: all exports per the brief (`MAX_AGENTS_PER_WORKSPACE`, `AGENT_NAME_MAX_LENGTH`, `AGENT_GRANT_LEVELS`, `AgentGrant`, `AgentErrorCode`, `AgentError`, `AgentSummary`, `listAgents`, `createAgent`, `updateAgent`, `issueAgentToken`, `revokeAgentToken`, `getAgentImage`, `setAgentImage`, `deleteAgent`). `AgentError` takes an optional `{ cause }` second argument (extra, lint rule `useErrorCause`).
- `lib/api-token.ts`: `resolveApiToken` left-joins `agent`, builds `actor.agent` with grants (one extra select, agent tokens only), reads scope and workspace live from the agent row, returns null when the agent row is gone. `createApiToken` count, `listApiTokens` and `revokeApiToken` ownership select add `isNull(apiToken.agentId)`.
- `app/actions/agent.ts`: six actions, order session -> MCP switch -> zod -> Owner/Admin -> lib -> audit -> `refreshWorkspace(ws, ["/ws/settings/agents"])`. Messages exactly as in the brief.
- `app/api/workspaces/[workspaceId]/agents/[agentId]/avatar/route.ts`: POST and DELETE in the brief's order.
- `app/actions/workspace.ts` `removeMember`: inside the existing transaction, after the channel-member block, revokes the removed user's agent tokens for the workspace (`userId`, `workspaceId`, `isNotNull(agentId)`, `isNull(revokedAt)`).

## Check order inside lib (my choice, brief left it open)
`createAgent`: owner eligibility -> agent count (25) -> name taken (lower-cased compare) -> grants -> one transaction (agent, grants if any, token). `updateAgent`: load -> name check (excluding itself) -> grants check -> transaction. `issueAgentToken`: load -> owner eligibility -> transaction (revoke active, insert, set owner).

## TDD evidence
- RED (tests first, no production code): `pnpm vitest run lib/agents.test.ts lib/api-token.test.ts app/actions/agent.test.ts "app/api/workspaces" app/actions/workspace-remove-member.test.ts` -> 5 files failed, 11 tests failed, 33 passed. `lib/agents`, `app/actions/agent` and the avatar route failed to load (module missing); `lib/api-token.test.ts` failed on agent resolution and the three `isNull(apiToken.agentId)` cases; `workspace-remove-member.test.ts` failed on the new `api_token` update.
- GREEN: same command plus `lib/use-server-boundary.test.ts` -> 6 files, 158 tests passed.
- `pnpm typecheck`: clean.
- Full `pnpm test` (after the final edit): 156 files, 2241 tests passed.
- `biome check` on touched files: no new findings except `useImportsFirst` on the test files (tests place `vi.mock` before imports, as the rest of the repo does). Every other remaining finding is on a line I did not touch (`workspace.ts`, `api-token.test.ts`, import ordering in `workspace-remove-member.test.ts`).
- Docker containers (`kbn-t2-*`) all ran with `--rm`; none remain.

## Files changed
Created: `lib/agents.ts`, `lib/agents.test.ts`, `app/actions/agent.ts`, `app/actions/agent.test.ts`, `app/api/workspaces/[workspaceId]/agents/[agentId]/avatar/route.ts`, `.../route.test.ts`.
Modified: `lib/api-token.ts`, `lib/api-token.test.ts`, `app/actions/workspace.ts`, `app/actions/workspace-remove-member.test.ts` (existing write-order expectations now include the `api_token` update; two assertions changed because the revoke is unconditional once the user id is known, plus one new test).

## Interfaces for later tasks
As in the brief, verbatim. One detail: `resolveApiToken` returns an Actor with no `agent` key at all for personal tokens (not `agent: undefined`).

## Concerns / notes
- Audit metadata: the brief's `{ workspaceId, name, scope, grantCount }` is complete only for create. Update records the fields that were sent; regenerate, revoke and delete record `{ workspaceId }` only, because the lib interface returns no agent name and I did not add a lookup. `entityId` is the agent id. Say if you want the name there (needs `deleteAgent`/`revokeAgentToken` to return it, or an extra select in the action).
- Token `name` copies the agent name at creation or re-issue; `updateAgent` does not touch tokens (per the brief), so a rename leaves the active token's stored name stale. Nothing displays it for agent tokens.
- `lib/agents.ts` has no `import "server-only"`: the repo does not use that package (not aliased in vitest). It is server-only by importing `lib/db`.
- The avatar route calls `refreshWorkspace(workspaceId)` with no paths (agent avatars show across the app); the actions pass the agents settings path as the brief says.
- Count and name checks are not locked: two concurrent creates at 24 agents can both pass the cap check. The name unique index catches name races; the cap can be exceeded by a race. Acceptable at this scale, noted only.
- Process slip: I patched `workspace-remove-member.test.ts` mock setup once with a Python one-liner instead of Edit. Result is identical to what Edit would have produced; no script left in the tree.
- (Superseded by the fix round below: audit metadata is now complete, and the cap race is closed.)
- Project map: `.claude/memory/reference-project-map.md` does not exist in the worktree (`cat: ... No such file or directory`). Suggested lines for the lead: `lib/agents.ts — agent CRUD, grants, token issue/revoke`, `app/actions/agent.ts — Owner/Admin server actions for agents`, `app/api/workspaces/[workspaceId]/agents/[agentId]/avatar/route.ts — agent avatar upload/delete`.

---

# Fix round (review of Task 2)

Commit 9c5630d `fix(agents): complete audit metadata and lock agent cap and token issue`, on top of bbbf81e. Not pushed. Files: `lib/agents.ts`, `lib/agents.test.ts`, `app/actions/agent.ts`, `app/actions/agent.test.ts`, the avatar `route.ts` and `route.test.ts`. No migration change; `test/authz-mock.ts` untouched (the lock tests add a `.for` shim to the select chain inside `lib/agents.test.ts`).

RED first: tests edited before production code; `pnpm vitest run lib/agents.test.ts app/actions/agent.test.ts "app/api/workspaces"` -> 25 failed, 93 passed.

## 1. Audit metadata
- Change: new exported type `AgentAuditInfo { name, scope, grantCount }`. `deleteAgent` and `revokeAgentToken` return it. `issueAgentToken` returns `{ token, tokenPrefix, name, scope, grantCount }`. `updateAgent` returns `{ previousName, name, scope, grantCount }` (state after the update; `grantCount` is `grants.length` when grants were sent, else a count query). Info is read before the change, so a deleted agent keeps its details. Actions put `{ workspaceId, ...info }` in the metadata of `agent.token_issued`, `agent.token_revoked`, `agent.deleted`, and `{ workspaceId, previousName, ...info }` for `agent.updated`. The token and its prefix are destructured out before `...info`, so they cannot reach the metadata. Descriptions now name the agent.
- Tests: `lib/agents.test.ts` "revokes the active token and makes the issuer the owner" (result has name/scope/grantCount), "revokes the agent's active tokens", "deleteAgent deletes only the agent row" (returns info), "replaces grants and leaves tokens alone" and "reports the old and new name on a rename" (previousName, name, scope, grantCount). `app/actions/agent.test.ts`: metadata `toMatchObject` for token_issued, token_revoked, deleted and updated (`previousName`); token_issued metadata keys must not match `/token|hash/`; the create test's key check is unchanged.

## 2. Agent cap inside the transaction
- Change: `createAgent` no longer counts before the transaction. In the transaction it first runs `select ... from workspace where id = ? for update`, then counts agents with `tx` and throws `LIMIT_REACHED` at 25, then inserts. Name check and grant check stay before the transaction (the unique index still backs up the name).
- Tests: "locks the workspace row and counts inside the transaction, before any write" (one `update` lock, taken with zero writes done, `eq(workspace.id, "ws-1")` built); "refuses the 26th agent" and "allows the 25th agent" now drive the in-transaction count; the refusal leaves `dbState.writes` empty.

## 3. Lock the agent row on token issue
- Change: `issueAgentToken` loads info (NOT_FOUND, eligibility as before), then the transaction starts with `select * from agent where id = ? and workspace_id = ? for update`. A missing row there throws `NOT_FOUND` (agent deleted while waiting). The new token row is built from the locked row, so a rename or scope change that raced ahead is not stale.
- Tests: "locks the agent row before it revokes or inserts anything" (lock count 1, strength `update`, zero writes at lock time, `eq(agent.id, "ag1")` built); "answers NOT_FOUND when the agent is deleted while waiting for the lock". A real two-connection race is not covered by the mocked db; the guarantee rests on Postgres row-lock semantics.

## 4. Avatar route order
- Change: POST now runs Sharp, uploads the new key, calls `setAgentImage`, then deletes the old key (non-fatal), then `refreshWorkspace`. A Sharp failure returns 400 `{ error: "Could not read that image" }` (before, it was an unhandled 500). DELETE now clears the DB field first and deletes the file after (same principle, same non-fatal delete).
- Tests (`route.test.ts`): "keeps the old file and the database untouched when the image cannot be processed" (real Sharp, corrupt bytes: 400, no `remove`, no `upload`, no `setAgentImage`, no refresh); "deletes the old avatar only after the new one is stored and saved" (order upload, db, remove-old); "keeps the old file when the upload fails"; "still succeeds when deleting the old avatar fails"; DELETE "clears the image in the database before deleting the stored file".
- Note: if `upload` succeeds and `setAgentImage` then fails, the new file is orphaned. I did not add cleanup (outside the four items).

## Verification (Docker, `kbn-t2-*`, all `--rm`, none remain)
- Affected: `pnpm vitest run lib/agents.test.ts lib/api-token.test.ts app/actions/agent.test.ts "app/api/workspaces" app/actions/workspace-remove-member.test.ts lib/use-server-boundary.test.ts` -> 6 files, 166 tests passed.
- `pnpm typecheck`: clean.
- Full `pnpm test` (run after the last edit, which includes biome formatting of the new files): 156 files, 2249 tests passed.
- `biome check --write` on the new files, then check: only `useImportsFirst` on the tests remains (repo test style); every finding in `workspace.ts` and `api-token.test.ts` is on lines I did not touch.
