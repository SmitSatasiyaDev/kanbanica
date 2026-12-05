### Task 2: Agent management + agent tokens

**Files:**
- Create: `lib/agents.ts`, `lib/agents.test.ts`
- Modify: `lib/api-token.ts`, `lib/api-token.test.ts`
- Create: `app/actions/agent.ts`, `app/actions/agent.test.ts`
- Create: `app/api/workspaces/[workspaceId]/agents/[agentId]/avatar/route.ts`, `.../avatar/route.test.ts`
- Modify: `app/actions/workspace.ts` (`removeMember`), `app/actions/workspace-remove-member.test.ts`

**Interfaces:**
- Consumes: Task 1 tables; `ActorAgent`; `generateToken`, `hashToken`, `TOKEN_PREFIX`, `TokenScope`, `TokenExpiryDays`, `tokenEligibleWorkspaces` from `lib/api-token.ts`.
- Produces (`lib/agents.ts`, server-only):
  ```ts
  export const MAX_AGENTS_PER_WORKSPACE = 25;
  export const AGENT_NAME_MAX_LENGTH = 60;
  export const AGENT_GRANT_LEVELS = ["view", "edit", "full_access"] as const;
  export type AgentGrant = { spaceId: string; level: SpaceLevel };
  export type AgentErrorCode = "NOT_FOUND" | "NAME_TAKEN" | "LIMIT_REACHED" | "INVALID_GRANT" | "OWNER_NOT_ELIGIBLE";
  export class AgentError extends Error { readonly code: AgentErrorCode }
  export interface AgentSummary {
    id: string; name: string; image: string | null; scope: TokenScope;
    ownerUserId: string; ownerName: string | null; grants: AgentGrant[];
    token: { id: string; tokenPrefix: string; expiresAt: Date | null; lastUsedAt: Date | null; createdAt: Date } | null; // active (not revoked) token, expired included
    createdAt: Date;
  }
  export function listAgents(workspaceId: string): Promise<AgentSummary[]>; // name order
  export function createAgent(i: { workspaceId: string; ownerUserId: string; name: string; scope: TokenScope; grants: AgentGrant[]; expiresInDays: TokenExpiryDays }): Promise<{ agentId: string; token: string; tokenPrefix: string }>;
  export function updateAgent(i: { workspaceId: string; agentId: string; name?: string; scope?: TokenScope; grants?: AgentGrant[] }): Promise<void>; // grants replace the whole set
  export function issueAgentToken(i: { workspaceId: string; agentId: string; ownerUserId: string; expiresInDays: TokenExpiryDays }): Promise<{ token: string; tokenPrefix: string }>;
  export function revokeAgentToken(workspaceId: string, agentId: string): Promise<void>;
  export function getAgentImage(workspaceId: string, agentId: string): Promise<string | null>; // throws NOT_FOUND
  export function setAgentImage(workspaceId: string, agentId: string, key: string | null): Promise<void>;
  export function deleteAgent(workspaceId: string, agentId: string): Promise<void>;
  ```
  Rules: every function first loads the agent by `id AND workspace_id` (else `NOT_FOUND`). Name is trimmed; uniqueness checked case-insensitively in the workspace (excluding itself on update), and a Postgres `23505` on `agent_workspace_name_unique` also maps to `NAME_TAKEN`. Grants: no duplicate `spaceId`; one `select space.id where workspace_id = ? and id in (...)` must return every id, else `INVALID_GRANT`. Owner must be in `tokenEligibleWorkspaces(ownerUserId)` for this workspace (`create`, `issue`), else `OWNER_NOT_ELIGIBLE`. `createAgent`: count check (`LIMIT_REACHED` at 25), then one transaction: insert agent, grants, token row (`userId` = owner, `agentId`, `workspaceId` = agent workspace, `scope` = agent scope, `name` = agent name, hash only). `issueAgentToken`: one transaction: set `revokedAt`/`updatedAt` on the agent's non-revoked tokens, insert the new token, set `agent.ownerUserId` + `updatedAt`. `updateAgent` never touches tokens; grants = delete all + insert. `deleteAgent` = delete the agent row (FK cascade removes grants and tokens).
- Produces (`lib/api-token.ts` changes):
  - `resolveApiToken` adds `agentId: apiToken.agentId`, `agentName: agent.name`, `agentImage: agent.image`, `agentWorkspaceId: agent.workspaceId`, `agentScope: agent.scope` via `.leftJoin(agent, eq(apiToken.agentId, agent.id))` on the existing select. After the revoked/expired/ban checks: when `agentId` is set and `agentName` is null -> `null`; when set, one select of `agentSpaceGrant` (`spaceId`, `level`) builds `grants`; the Actor gets `scope` from `agentScope`, `workspaceId` = `agentWorkspaceId`, `agent: { id, name, image, workspaceId, grants }`. Personal tokens: no extra query, Actor unchanged.
  - `createApiToken` active count, `listApiTokens` and `revokeApiToken` add `isNull(apiToken.agentId)`.
- Produces (`app/actions/agent.ts`, `"use server"`, every export async):
  ```ts
  listWorkspaceAgents(workspaceId: string): Promise<{ agents: AgentSummary[] } | { error: string }>
  createWorkspaceAgent(input: unknown): Promise<{ agentId: string; token: string; prefix: string } | { error: string }>
  updateWorkspaceAgent(input: unknown): Promise<{ ok: true } | { error: string }>
  regenerateAgentToken(input: unknown): Promise<{ token: string; prefix: string } | { error: string }>
  revokeWorkspaceAgentToken(input: unknown): Promise<{ ok: true } | { error: string }>
  deleteWorkspaceAgent(input: unknown): Promise<{ ok: true } | { error: string }>
  ```
  Order in each: session (`"Unauthorized"`) -> `isMcpEnabled()` (`"API access is turned off for this platform."`) -> zod -> `getWorkspaceMembership(session.user.id, workspaceId)` role OWNER/ADMIN (`"Only workspace Owners and Admins can manage agents."`) -> lib call -> `audit({...})` -> `refreshWorkspace(workspaceId, [\`/${workspaceId}/settings/agents\`])`. Zod: `workspaceId`/`agentId` `z.string().min(1).max(100)`, `name` `z.string().trim().min(1).max(60)`, `scope` `z.enum(["read","write"])`, `grants` `z.array(z.object({ spaceId: z.string().min(1).max(100), level: z.enum(AGENT_GRANT_LEVELS) })).max(500)`, `expiresInDays` `z.union([z.literal(30), z.literal(90), z.literal(365)]).nullable()`. Create and regenerate pass `ownerUserId: session.user.id`. Delete: `getAgentImage`, then `storage.delete(image)` in try/catch (non-fatal), then `deleteAgent`. Audit actions `agent.created`, `agent.updated`, `agent.token_issued`, `agent.token_revoked`, `agent.deleted`, `entityType: "agent"`, metadata `{ workspaceId, name, scope, grantCount }` (never token or hash). Messages: invalid `"Please check the agent details and try again."`; `NOT_FOUND` `"Agent not found."`; `NAME_TAKEN` `"An agent with this name already exists in this workspace."`; `LIMIT_REACHED` `"This workspace already has 25 agents. Delete one first."`; `INVALID_GRANT` `"Pick projects from this workspace."`; `OWNER_NOT_ELIGIBLE` `"You need to be an active member of this workspace, not a guest."`; other errors `"Something went wrong. Please try again."` (logged).
- Produces (avatar route): `POST` (form field `image`) and `DELETE`. Order: session (401 `{error:"Unauthorized"}`) -> `isMcpEnabled()` (404 `{error:"Not found"}`) -> OWNER/ADMIN of `workspaceId` (403 `{error:"Forbidden"}`) -> `getAgentImage` (`NOT_FOUND` -> 404) -> `rateLimit(\`agent-avatar:${userId}\`, 20, 60_000)` (429 + `Retry-After`) -> type/size checks with the same messages as `app/api/user/avatar/route.ts` -> delete old key (non-fatal) -> Sharp resize -> `storage.upload("avatars/agents/{agentId}/{randomUUID()}.webp", ...)` -> `setAgentImage` -> `refreshWorkspace` -> `{ image: key }`. DELETE: delete stored file (non-fatal), `setAgentImage(..., null)`, `{ image: null }`.
- Produces (`removeMember`): inside the existing transaction, after the channel-member delete: `tx.update(apiToken).set({ revokedAt: now, updatedAt: now }).where(and(eq(apiToken.userId, removedUserId), eq(apiToken.workspaceId, data.workspaceId), isNotNull(apiToken.agentId), isNull(apiToken.revokedAt)))`.

- [ ] **Step 1: Write the failing tests.**
  - `lib/agents.test.ts` (db mock in the `lib/api-token.test.ts` chain style; `tokenEligibleWorkspaces` mocked): `"createAgent stores only the token hash and returns the plain token once"` (inserted token row has `tokenHash === sha256(token)`, `agentId`, `userId: "owner1"`, `workspaceId: "ws-1"`, no plain token field); `"refuses the 26th agent"` (`LIMIT_REACHED`); `"refuses a name that differs only in case"` (`NAME_TAKEN`); `"maps a unique violation on the name index to NAME_TAKEN"`; `"refuses a grant for a project in another workspace"` and `"refuses duplicate project grants"` (`INVALID_GRANT`); `"refuses an owner who is a guest in the workspace"` (`OWNER_NOT_ELIGIBLE`); `"issueAgentToken revokes the active token and makes the issuer the owner"`; `"updateAgent replaces grants and leaves tokens alone"`; `"every function answers NOT_FOUND for an agent of another workspace"`; `"allows an empty grant set"`.
  - `lib/api-token.test.ts` additions: `"resolves an agent token to an Actor carrying the agent and its grants"` (`toEqual({ userId: "owner1", ..., source: "mcp", workspaceId: "ws-1", scope: "write", agent: { id: "ag1", name: "Release Bot", image: null, workspaceId: "ws-1", grants: { "s1": "edit" } } })`); `"reads the agent scope live"` (agent `read`, token row `write` -> `scope: "read"`); `"rejects an agent token whose agent row is gone"`; `"rejects an agent token whose owner is banned"`; `"personal token functions exclude agent tokens"` (passthrough `vi.mock("drizzle-orm")` spy as in `lib/services/status-service.test.ts`; `isNull` called with `apiToken.agentId` in `createApiToken`, `listApiTokens`, `revokeApiToken`); `"personal tokens make no grant query"` (select called once).
  - `app/actions/agent.test.ts` (style of `app/actions/api-token.test.ts`): MEMBER -> owner/admin message, lib not called; MCP off -> disabled message; invalid input -> invalid message; create passes `ownerUserId: "u1"` and returns `{ agentId, token, prefix }`; audit `agent.created` metadata has no key containing `token` or `hash`; each `AgentError` code -> its message; `refreshWorkspace` called with `["/ws-1/settings/agents"]`; delete calls `storage.delete` before `deleteAgent` and still deletes when storage throws.
  - avatar `route.test.ts`: 401 without session; 404 when MCP off; 403 for MEMBER; 404 for an agent of another workspace; stored key matches `/^avatars\/agents\/ag1\/[0-9a-f-]{36}\.webp$/`.
  - `workspace-remove-member.test.ts`: `"revokes the removed user's agent tokens for this workspace in the same transaction"` (a recorded update on `apiToken` with `revokedAt` set, inside the transaction).
- [ ] **Step 2: Run to see them fail.** Run in Docker: `pnpm vitest run lib/agents.test.ts lib/api-token.test.ts app/actions/agent.test.ts "app/api/workspaces" app/actions/workspace-remove-member.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** `lib/agents.ts`, the `lib/api-token.ts` changes, `app/actions/agent.ts`, the avatar route and the `removeMember` update to the interfaces above.
- [ ] **Step 4: Run.** Run in Docker: the Step 2 command, then `pnpm vitest run lib/use-server-boundary.test.ts && pnpm typecheck && pnpm test`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(agents): agent management, agent tokens and avatars`.

**Acceptance:** an admin can create, edit, re-issue, revoke and delete an agent through the actions; agent tokens resolve to an agent Actor; personal-token behavior is unchanged; removing the owner revokes their agent tokens.

---

