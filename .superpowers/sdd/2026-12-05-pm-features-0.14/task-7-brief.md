### Task 7: GitHub bindings, secrets, switch, card key prefix (backend)

**Files:**
- Create: `lib/git/github-repo.ts`, `lib/git/card-keys.ts` (+ tests), `lib/services/git-binding-service.ts` (+ test), `app/actions/git-integration.ts`, `app/actions/git-integration-scope.test.ts`.
- Modify: `lib/env.ts` (`GITHUB_WEBHOOKS_ENABLED: z.preprocess((v) => v === "true" || v === "1", z.boolean())`), `lib/integration-settings.ts` (`isGithubWebhooksEnabled`, summary `github: { enabled }`) + test, `app/actions/integrations.ts` (`github?: { enabled?: unknown }`, audit `github (webhooks on|off)`) + test.

**Interfaces (Produces):**
```ts
// lib/git/github-repo.ts
export function normalizeRepoFullName(raw: string): string | null; // owner/name or https://github.com/owner/name(.git)?; lowercased
// lib/git/card-keys.ts
export const CARD_KEY_PREFIX_PATTERN = /^[A-Z]{2,10}$/;
export const CARD_KEY_PREFIX_ERROR = "The card key prefix is 2 to 10 letters A to Z, for example KAN.";
export function normalizeCardKeyPrefix(raw: string): string | null; // trim, uppercase, test pattern
export function formatCardKey(prefix: string, seqNumber: number): string;
export function extractCardKeys(prefix: string, texts: string[], max?: number): number[];  // Ruling 8, distinct, max 10
export function extractClosingKeys(prefix: string, text: string): number[];
// lib/services/git-binding-service.ts
export const MAX_REPOSITORIES_PER_WORKSPACE = 20; export const SECRET_GRACE_MS = 86_400_000;
export type RepoBindingView = { id: string; repoFullName: string; autoStatus: boolean; webhookUrl: string; lastDeliveryAt: string | null; secretReadable: boolean; previousSecretActiveUntil: string | null; createdAt: string };
export function generateWebhookSecret(): string;
export function listRepoBindings(actor: Actor, workspaceId: string): Promise<{ ok: true; bindings: RepoBindingView[] } | TaskServiceError>;
export function connectRepository(actor: Actor, workspaceId: string, repo: string): Promise<{ ok: true; binding: RepoBindingView; secret: string } | TaskServiceError>;
export function regenerateWebhookSecret(actor: Actor, bindingId: string): Promise<{ ok: true; secret: string; previousActiveUntil: string } | TaskServiceError>;
export function revokePreviousSecret(actor: Actor, bindingId: string): Promise<{ ok: true } | TaskServiceError>;
export function setAutoStatus(actor: Actor, bindingId: string, on: boolean): Promise<{ ok: true } | TaskServiceError>;
export function removeRepository(actor: Actor, bindingId: string): Promise<{ ok: true } | TaskServiceError>;
export function setCardKeyPrefix(actor: Actor, workspaceId: string, prefix: string | null): Promise<{ ok: true; prefix: string | null } | TaskServiceError>;
export type WebhookBinding = { id: string; workspaceId: string; repoFullName: string; autoStatus: boolean; cardKeyPrefix: string | null; secrets: string[] };
export function loadBindingForWebhook(id: string): Promise<WebhookBinding | null | "unreadable">; // joins workspace (status ACTIVE) for the prefix
export function claimDelivery(bindingId: string, deliveryId: string): Promise<boolean>;
export function releaseDelivery(bindingId: string, deliveryId: string): Promise<void>;
export function touchBindingDelivery(bindingId: string, at: Date): Promise<void>;
// app/actions/git-integration.ts: one action per service write plus listRepoBindingsAction; "Unauthorized" without a session
```
- Every service write:
  - Needs `actorWorkspaceRole` OWNER/ADMIN, else `"Forbidden"`.
  - Resolves the binding's workspace from its row; another workspace's id gives `"Repository not found"`.
  - Calls `refreshWorkspace(ws, [`/${ws}/settings/integrations`])`. `setCardKeyPrefix` calls `refreshWorkspace(ws)` (the layout).
- Connect and regenerate need `isGithubWebhooksEnabled()`, and consume `github-secret:<userId>` before generating.

- [ ] **Step 1: Write the failing tests.**
  - `card-keys.test.ts`:
    - `"matches KAN-12 in feature/kan-12-login, a title and a body"`
    - `"does not match XKAN-12, KAN-12a or KAN-"`
    - `"drops leading zeros and duplicates and caps at 10"`
    - `"closing keywords: Fixes KAN-3, closes: kan-4, resolved KAN-5"`
    - `"a prefix needs 2 to 10 letters"`
  - `github-repo.test.ts`:
    - `"accepts owner/name and repo URLs with .git"`
    - `"rejects spaces, three segments and 101-character parts"`
  - `git-binding-service.test.ts`:
    - `"connect stores only ciphertext and returns the secret once"` (row value differs from the secret; `decryptSecret` gives it back)
    - `"a duplicate repository and the 21st are refused"`
    - `"regenerate keeps the old secret for 24 hours and revoke ends it"`
    - `"loadBindingForWebhook returns both secrets inside the grace window and only the current one after it"`
    - `"an undecryptable secret reads unreadable"`
    - `"members and agents are Forbidden"`
    - `"switch off refuses connect and regenerate but allows remove"`
    - `"the secret is never logged"` (console spy)
    - `"claimDelivery is true once per binding and delivery"`
  - `integration-settings.test.ts`: `"github switch: DB true/false wins, null falls back to GITHUB_WEBHOOKS_ENABLED, then off"`.
  - `integrations` action test: `"github.enabled must be boolean"`.
  - `git-integration-scope.test.ts`: `"each action is Unauthorized without a session"`.
- [ ] **Step 2: Run to see them fail.** Run in Docker: `pnpm vitest run lib/git lib/services/git-binding-service.test.ts lib/integration-settings.test.ts app/actions`. Expected: FAIL.
- [ ] **Step 3: Implement** to Rulings 6, 7, 8 and 13.
- [ ] **Step 4: Run.** Run in Docker: `pnpm vitest run lib app && pnpm typecheck && pnpm test`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(github): repository bindings, webhook secrets and card key prefix`.

**Acceptance:** admins can bind repositories, see a secret once, rotate it with grace and set a prefix. The switch resolves DB → `.env` → off.

---

