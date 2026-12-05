### Task 2: Token scope ladder

**Files:**
- Create: `lib/token-scopes.ts`, `lib/token-scopes.test.ts`.
- Modify: `lib/api-token.ts` (re-export `TOKEN_SCOPES`, `TokenScope` from `lib/token-scopes.ts`; `resolveApiToken` uses `parseTokenScope`), `lib/api-token.test.ts`, `lib/services/actor.ts` (`scope: TokenScope`), `lib/agents.ts` (`toScope` → `parseTokenScope`), `app/actions/api-token.ts` and `app/actions/agent.ts` (`z.enum(TOKEN_SCOPES)`).
- Modify: `lib/mcp/server.ts`, `lib/mcp/server.test.ts`.
- Modify UI: `components/profile/api-tokens-card.tsx` (plus its create dialog file), `components/workspace/agent-form-dialog.tsx`, `components/workspace/agents-settings.tsx`.

**Interfaces (Produces):**
```ts
export const TOKEN_SCOPES = ["read", "comment", "tasks", "write"] as const;
export type TokenScope = (typeof TOKEN_SCOPES)[number];
export function parseTokenScope(value: unknown): TokenScope; // not one of the four → "read"
export function scopeAllows(have: TokenScope, need: TokenScope): boolean; // index(have) >= index(need)
export const TOKEN_SCOPE_LABELS: Record<TokenScope, string>; // Ruling 17
export const TOKEN_SCOPE_HELP: Record<TokenScope, string>;   // Ruling 17
export const SCOPE_ERROR = "This token's scope doesn't allow this tool.";
```
- `ToolDef` gains a required `minScope: TokenScope`.
- The gate in `define` replaces `!def.readOnly && actor.scope === "read"` with: `!scopeAllows(actor.scope, def.minScope)` → `errorResult(actor.scope === "read" ? READ_ONLY_ERROR : SCOPE_ERROR)`. It still comes first.
- `SAFE_ERRORS` gains `[SCOPE_ERROR, SCOPE_ERROR]`.
- Every existing tool gets its `minScope` from Ruling 17.
- UI:
  - The scope `Select` lists the four labels, each with its help line as the option description.
  - A token or agent row shows the label.
  - New tokens default to `tasks` in the token dialog. Agents keep the default `write`.

- [ ] **Step 1: Write the failing tests.**
  - `token-scopes.test.ts`:
    - `"scopeAllows follows read < comment < tasks < write"`: all 16 pairs.
    - `"parseTokenScope maps unknown, null and admin to read"`.
  - `api-token.test.ts`:
    - `"an unknown stored scope resolves to read"`
    - `"comment and tasks tokens resolve to their scope"`
    - `"an agent's scope comes from its row"`
  - `server.test.ts`:
    - `"every tool declares minScope, and readOnly tools exactly are read"` (iterate the registered tools).
    - `"a comment token is refused tasks tools before any rate limit"` (`consumeRateLimits` not called).
    - `"a read token still gets This token is read-only."`
    - `"a tasks token is refused create_project with the scope message"`
    - `"a write token runs every tool tier"`
    - `"the scope map matches Ruling 17"` (a literal map of name → scope).
- [ ] **Step 2: Run to see them fail.** Run in Docker: `pnpm vitest run lib/token-scopes.test.ts lib/api-token.test.ts lib/mcp/server.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the lib, then the actor type, then `define` and the annotations, then the actions, then the UI.
- [ ] **Step 4: Run.** Run in Docker: `pnpm vitest run lib app && pnpm typecheck && pnpm lint:tokens && pnpm test`. Expected: PASS.
- [ ] **Step 5: Manual check** (BrowserOS neo, local instance):
  - Create a "Read and comment" token. Over MCP, `add_comment` works and `create_task` returns the scope message.
  - An agent with "Read and edit tasks" can't `create_list`.
  - Dark mode.
- [ ] **Step 6: Commit** `feat(mcp): token scope ladder read, comment, tasks, write`.

**Acceptance:** feature 15 works over MCP and in both dialogs, and old tokens behave as before.

---

