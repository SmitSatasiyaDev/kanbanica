# Task 7 report: GitHub bindings, webhook secrets, platform switch, card key prefix (backend)

Branch `wt-14-task7`, based on 00ebf83 (Task 1 on `feat/pm-integrations`). No push.

## Result

- Full run in Docker: `pnpm typecheck` clean, `pnpm lint:tokens` clean, `pnpm test` 211 files passed (1 skipped), 3855 tests passed (1 skipped).
- 54 tests are new or changed in the six files this task touches. Each was written first and failed first. Red/green teeth were checked by breaking five guards on purpose (PF-25 source check, PF-09 keep-current, the workspace row lock, the grace-window expiry check, the session check) and watching the matching tests fail; the guards were restored.
- Real Postgres check (throwaway postgres:16 on its own network, all 48 migrations applied, container and network removed, temp test deleted): 25 parallel `connectRepository` calls for distinct repositories gave exactly 20 successes and 5 "at most 20" refusals (PF-36 lock works); 5 parallel connects of one repository gave exactly one; `claimDelivery` was true once for 10 parallel calls on one new delivery, false for a repeat, false for the same body under another delivery id, true for the same delivery id on another binding, true once for 5 parallel takeovers of a 3-minute-old unfinished claim, false for a finished claim; `releaseDelivery` leaves a finished claim and deletes an open one; two parallel `regenerateWebhookSecret` calls left both handed-out secrets valid (current plus previous); `loadBindingForWebhook` returned null for a DELETING workspace; deleting a binding removed its delivery rows.
- Biome on the touched files: no new findings beyond the repo's baseline (`useImportsFirst` after `vi.mock`, `noAwaitInLoops` in tests, pre-existing `useUnicodeRegex` in `app/actions/integrations.ts` and `lib/env.ts`).
- No schema change: `db/schema/git.ts` has a comment-only fix (the webhook URL path, per the Task 1 review). `pnpm db:generate` is unaffected, 0047 is untouched.

## Deviations from the brief (all forced by a ruling)

1. `claimDelivery(bindingId, deliveryId, bodySha256)` takes a third argument. PF-04 made `body_sha256` NOT NULL with a unique index, so the claim needs the hash. The brief's two-argument form cannot be written.
2. `touchBindingDelivery(bindingId, at, deliveryId?)` takes an optional third argument. PF-05: when the id is given the same call also sets `completed_at = at` on that claim. Without it (ping) only `last_delivery_at` is set.
3. `regenerateWebhookSecret` returns `previousActiveUntil: string | null`. PF-09: when the current secret is unreadable it is not kept as previous, so there is no grace time to report.
4. `regenerateWebhookSecret`, `revokePreviousSecret` and `removeRepository` also return `repo: string` (the lowercase `owner/name`). The action layer needs it for the PF-24 audit row and the service is the only place that read the row. The actions do not pass `repo` to the client.
5. `app/setup/setup-wizard.tsx` got `github: { enabled: false }` in `EMPTY_INTEGRATION_SETTINGS`. The summary type gained `github`, so typecheck needs it. One line, outside the brief's file list.

## Exact exports for later tasks

### `lib/git/binding-types.ts` (pure, client-safe, import with `import type` where only types are used)
```ts
export const MAX_REPOSITORIES_PER_WORKSPACE = 20;
export const SECRET_GRACE_MS = 86_400_000;
export type RepoBindingView = {
  id: string; repoFullName: string; autoStatus: boolean; webhookUrl: string;
  lastDeliveryAt: string | null; secretReadable: boolean;
  previousSecretActiveUntil: string | null; createdAt: string;
};
```
`webhookUrl` is `${APP_URL without trailing slash}/api/integrations/github/${id}/webhook`. A view never holds a secret or a ciphertext.

### `lib/git/card-keys.ts` (pure)
```ts
export const CARD_KEY_PREFIX_PATTERN = /^[A-Z]{2,10}$/u;
export const CARD_KEY_PREFIX_ERROR = "The card key prefix is 2 to 10 letters A to Z, for example KAN.";
export const MAX_CARD_KEYS = 10;
export function normalizeCardKeyPrefix(raw: string): string | null;       // trim, uppercase, test pattern
export function formatCardKey(prefix: string, seqNumber: number): string;  // `${prefix}-${seq}`
export function extractCardKeys(prefix: string, texts: string[], max?: number): number[];
export function extractClosingKeys(prefix: string, text: string): number[];
```
- `extractCardKeys`: `\bPREFIX-(\d{1,9})\b`, case-insensitive, over every text; distinct, first-seen order, leading zeros parsed away, key 0 ignored, at most `max` (default 10). A prefix that is not 2 to 10 letters returns `[]`.
- `extractClosingKeys`: `\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\b[\s:]*PREFIX-(\d{1,9})\b`, same shape, capped at 10. The caller passes the PR body only.
- Each text is cut at 100 000 characters before matching.
- The two patterns deliberately have no `u` flag: with `u` and `i` together U+212A (Kelvin sign) folds to `k`. A test pins that.

### `lib/git/github-repo.ts` (pure)
```ts
export function normalizeRepoFullName(raw: string): string | null;
```
`owner/name`, `https://github.com/owner/name`, with an optional trailing `/` and `.git`. Lowercased. Each part is 1 to 100 of `[A-Za-z0-9_.-]`, never only dots. `http://`, other hosts and three segments give null.

### `lib/services/git-binding-service.ts`
```ts
export type { RepoBindingView };
export { MAX_REPOSITORIES_PER_WORKSPACE, SECRET_GRACE_MS };
export const SECRET_CHANGES_PER_HOUR = 20;
export const CLAIM_LEASE_MS = 120_000;
export function generateWebhookSecret(): string;     // randomBytes(32).toString("base64url"), 43 chars
export function listRepoBindings(actor, workspaceId): Promise<{ ok: true; bindings: RepoBindingView[] } | { error }>;
export function connectRepository(actor, workspaceId, repo): Promise<{ ok: true; binding: RepoBindingView; secret: string } | { error }>;
export function regenerateWebhookSecret(actor, bindingId): Promise<{ ok: true; secret: string; previousActiveUntil: string | null; repo: string } | { error }>;
export function revokePreviousSecret(actor, bindingId): Promise<{ ok: true; repo: string } | { error }>;
export function setAutoStatus(actor, bindingId, on: boolean): Promise<{ ok: true } | { error }>;
export function removeRepository(actor, bindingId): Promise<{ ok: true; repo: string } | { error }>;
export function setCardKeyPrefix(actor, workspaceId, prefix: string | null): Promise<{ ok: true; prefix: string | null } | { error }>;
export type WebhookBinding = { id: string; workspaceId: string; repoFullName: string; autoStatus: boolean; cardKeyPrefix: string | null; secrets: string[] };
export function loadBindingForWebhook(id: string): Promise<WebhookBinding | null | "unreadable">;
export function claimDelivery(bindingId: string, deliveryId: string, bodySha256: string): Promise<boolean>;
export function releaseDelivery(bindingId: string, deliveryId: string): Promise<void>;
export function touchBindingDelivery(bindingId: string, at: Date, deliveryId?: string): Promise<void>;
```

Behavior Task 8 and the UI tasks rely on:
- Every function except the four webhook ones refuses `actor.source !== "web"` with `"Forbidden"` before any read (PF-25). A web actor needs `actorWorkspaceRole` OWNER or ADMIN, else `"Forbidden"`. Binding-id calls take the workspace from the binding row. A caller with no role in that workspace, or an unknown id, gets `"Repository not found"`. `listRepoBindings` is Owner/Admin only too.
- `connectRepository` order: role, switch (`isGithubWebhooksEnabled`, else `"GitHub webhooks are turned off for this instance."`), `normalizeRepoFullName` (else `"Enter the repository as owner/name, for example acme/web."`), `github-secret:<userId>` (20 per hour, fail closed, `"Too many secret changes. Try again later."`), then one transaction that locks the workspace row `FOR UPDATE` (PF-36), refuses a duplicate (`"That repository is already connected to this workspace."`) or the 21st (`"A workspace can connect at most 20 repositories."`), and inserts. `auto_status` is true. The secret is stored as `encryptSecret(secret)` only.
- `regenerateWebhookSecret`: role, switch, rate limit, then a transaction that locks the binding row. The current ciphertext becomes previous with `previous_secret_expires_at = now + 24 h`, unless the current secret cannot be decrypted, in which case previous is cleared (PF-09). Regenerating again replaces previous.
- `revokePreviousSecret`, `setAutoStatus` and `removeRepository` work while the switch is off. Remove cascades the delivery log.
- `setCardKeyPrefix`: `null` or a blank string clears it; otherwise `normalizeCardKeyPrefix`, else `CARD_KEY_PREFIX_ERROR`. Not gated by the switch. It calls `refreshWorkspace(workspaceId)` (the layout); the binding writes call `refreshWorkspace(ws, ["/<ws>/settings/integrations"])`.
- `loadBindingForWebhook`: joins the workspace and keeps only `status = 'ACTIVE'`. `secrets` is the current secret first, then the previous one while its grace period lasts. It returns `"unreadable"` only when the CURRENT secret fails to decrypt; a failing previous secret is dropped silently (PF-09). It logs nothing. Task 8 must log `[github] secret unreadable binding=<id>` itself (Ruling 14).
- `listRepoBindings` / `RepoBindingView.secretReadable` reflects the current secret only. `previousSecretActiveUntil` is null once the grace time has passed.
- `claimDelivery(bindingId, deliveryId, bodySha256)` returns true when the caller should apply the event:
  1. `insert ... on conflict do nothing returning`: a new row is true; a repeat of the delivery id, or of the same body under another delivery id, conflicts and is false.
  2. On conflict, one update takes over the SAME delivery id when `completed_at is null` and `received_at < now - 2 min` (`CLAIM_LEASE_MS`), setting `received_at = now`. Anything else is false.
- `releaseDelivery` deletes only an unfinished claim of that binding (never a completed one).
- `touchBindingDelivery(bindingId, at, deliveryId?)` sets `last_delivery_at`; with a delivery id it also sets that claim's `completed_at`, in one transaction. Call it with the id after a successful apply, without it for a `ping`. It does not call `refreshWorkspace`: `last_delivery_at` is telemetry like `api_token.last_used_at` (PF-32; Task 13 adds the HMAC route exception to the CLAUDE.md block).

### `lib/integration-settings.ts`
```ts
export function resolveGithubWebhooks(dbValue: boolean | null | undefined, envValue: boolean | undefined): boolean; // dbValue ?? envValue ?? false
export function isGithubWebhooksEnabled(): Promise<boolean>;     // DB column -> GITHUB_WEBHOOKS_ENABLED -> off
// getIntegrationSettingsSummary().github = { enabled: boolean }   // the effective value
```
`lib/env.ts`: `GITHUB_WEBHOOKS_ENABLED: z.preprocess((v) => v === "true" || v === "1", z.boolean())`.

### `app/actions/integrations.ts`
`saveIntegrationSettingsAction({ github: { enabled } })`: a non-boolean gives `{ error: "Invalid GitHub webhooks setting." }`; a boolean writes `integration_settings.github_webhooks_enabled` and audits the section `github (webhooks on|off)`. Admin only, as the other sections.

### `app/actions/git-integration.ts` ("use server"; every action returns `{ error: "Unauthorized" }` without a session, `{ error: "Invalid request" }` on malformed ids or types)
```ts
listRepoBindingsAction(workspaceId): { ok: true; bindings: RepoBindingView[] } | { error }
connectRepositoryAction(workspaceId, repo): { ok: true; binding: RepoBindingView; secret: string } | { error }
regenerateWebhookSecretAction(bindingId): { ok: true; secret: string; previousActiveUntil: string | null } | { error }
revokePreviousSecretAction(bindingId): { ok: true } | { error }
setAutoStatusAction(bindingId, on: boolean): { ok: true } | { error }
removeRepositoryAction(bindingId): { ok: true } | { error }
setCardKeyPrefixAction(workspaceId, prefix: string | null): { ok: true; prefix: string | null } | { error }
```
Audit (PF-24, only on success, never the secret): `github.binding.connected`, `github.binding.secret_regenerated`, `github.binding.previous_secret_revoked`, `github.binding.removed`, each with `actorId`, `actorEmail`, `entityType: "git_repository_link"`, `entityId: <bindingId>`, `metadata: { repo }`.

## Files

- Created: `lib/git/binding-types.ts`, `lib/git/card-keys.ts` (+ test), `lib/git/github-repo.ts` (+ test), `lib/services/git-binding-service.ts` (+ test), `app/actions/git-integration.ts`, `app/actions/git-integration-scope.test.ts`, `app/actions/integrations.test.ts`.
- Modified: `lib/env.ts`, `lib/integration-settings.ts` (+ test), `app/actions/integrations.ts`, `app/setup/setup-wizard.tsx` (one line), `db/schema/git.ts` (comment only), `.env.example`, `DEPLOYMENT.md` (env table row, PF-33).

## Notes for other tasks

- Task 8: use `claimDelivery(id, deliveryId, sha256Hex(rawBody))`, then `touchBindingDelivery(id, new Date(), deliveryId)` after the apply, and `releaseDelivery` on a throw. The 7-day stale rule in step 13 and the per-IP and per-binding limits are yours. The `unreadable` log line is yours too.
- Task 11 (Integrations page): import `RepoBindingView` and `MAX_REPOSITORIES_PER_WORKSPACE` from `lib/git/binding-types.ts` with `import type` / plain import (no db). Show the secret from the connect/regenerate result once. PF-36: add "Repository renamed? Remove and connect it again" to the page.
- Task 12 (Orbit page): save with `saveIntegrationSettingsAction({ github: { enabled } })`, read the effective value from `getIntegrationSettingsSummary().github.enabled`.
- Task 13: PF-32 (HMAC route exception, telemetry note), PF-33 rest (SETUP.md, CLAUDE.md), PF-36 Troubleshooting line for the rename case. `DEPLOYMENT.md` already carries the `GITHUB_WEBHOOKS_ENABLED` row, including the public `APP_URL` and 2 MiB proxy note.

## Concerns

- `lib/services/git-binding-service.test.ts` uses its own in-file db fake (the shared `test/authz-mock.ts` `.returning()` always resolves empty, which hides the claim outcomes). The real-SQL behavior was checked once on Postgres as described above; no gated pg test is committed.
- Takeover of an unfinished claim matches the delivery id only (GitHub keeps the id on a redelivery). A replay of the same body under a fresh id while the original claim is still unfinished and stale answers `duplicate`.

## Worth remembering (project map lines for the lead)

- `lib/git/` (pure): `card-keys.ts` (`formatCardKey`, `extractCardKeys`, `extractClosingKeys`, prefix pattern), `github-repo.ts` (`normalizeRepoFullName`), `binding-types.ts` (`RepoBindingView`, limits).
- `lib/services/git-binding-service.ts`: GitHub repository bindings per workspace (Owner/Admin web actors only, encrypted per-binding webhook secret shown once, 24-hour rotation grace, 20 per workspace under the workspace row lock), card key prefix, and the receiver's delivery log (`loadBindingForWebhook`, `claimDelivery`, `releaseDelivery`, `touchBindingDelivery`). Web actions in `app/actions/git-integration.ts` (audit `github.binding.*`).
- `lib/integration-settings.ts` `isGithubWebhooksEnabled()`: `integration_settings.github_webhooks_enabled` (nullable) -> `GITHUB_WEBHOOKS_ENABLED` -> off.
- Cleanup duty: any new write that returns a binding secret must stay web-only and call `audit()` in the action layer; never log or return a ciphertext.

## Fix round 1

Merged `e32ba98` (fast-forward, 0.14.0 tip). The signatures below REPLACE the ones in "Exact exports" above.

### Interface change (Task 8 must use it)
```ts
export function claimDelivery(bindingId: string, deliveryId: string, bodySha256: string, claimedAt: Date): Promise<boolean>;
export function releaseDelivery(bindingId: string, deliveryId: string, claimedAt: Date): Promise<void>;
```
- Task 8 flow: `const claimedAt = new Date(); if (!(await claimDelivery(id, deliveryId, sha, claimedAt))) { duplicate }`, then on a throw `releaseDelivery(id, deliveryId, claimedAt)`.
- `claimedAt` becomes the claim's `received_at` (the lease). The stale-lease cutoff is `claimedAt - 2 min`.
- `releaseDelivery` now also requires `received_at = claimedAt` (plus the existing binding, delivery id and `completed_at is null`). A takeover rewrites `received_at`, so a slow request that fails late cannot free the claim of the request that took over. Both arguments are required, so a caller cannot forget it.

### Changes
1. `lib/services/git-binding-service.pg.test.ts`: opt-in real-Postgres test, gated on `GIT_BINDING_PG_TEST=1` and `Boolean(process.env.DATABASE_URL)` (the same shape as `custom-field-service.pg.test.ts`). Four tests: 25 parallel connects give 20 bindings and 5 parallel connects of one repository give one; claims (10 parallel claims of one delivery give one winner, a repeat is false, the same body under a fresh delivery id is false, the same delivery id on another binding is true, a claim 90 s old is not taken over, a claim past the 2-minute lease is taken over by exactly one of 5 parallel claims, a completed delivery is a duplicate even when backdated and is not released); `releaseDelivery` with a stale holder after a takeover frees nothing, and the new holder's own release frees the claim; two parallel regenerates keep both handed-out secrets, plus the prefix, a DELETING workspace and the cascade on remove. It writes only under the `gbpg-` workspace ids and deletes only those.
2. `releaseDelivery` lease match, with a unit test (the SQL renders `received_at = $` with the caller's time) and the pg test above. Mutation check: with the `received_at` condition removed the pg test "releaseDelivery frees only the lease the caller holds" fails.
3. `normalizeRepoFullName` refuses an owner that contains a dot, so `github.com/acme` and `www.github.com/acme` are refused (the existing invalid-repo error) while `acme/web.js` still passes. Test added.
4. `touchBindingDelivery` is pinned by a test to write only `last_delivery_at` (`set` equals `{ lastDeliveryAt }`): no `updated_at`, no `refreshWorkspace`.

### Note for Task 13 (CLAUDE.md line)
`git_repository_link.last_delivery_at` is telemetry: `touchBindingDelivery` writes it without `updated_at` and without `refreshWorkspace`, like `api_token.last_used_at`, so an ignored or repeated webhook does not broadcast to the workspace. (The HMAC webhook route as a named exception to "API routes check session first" is the other PF-32 item.)

### Verification
- Real Postgres 16 (throwaway network, all migrations applied, containers and network removed, remote copy cleaned): `git-binding-service.pg.test.ts` 4 passed. After the last format-only edits I did not re-run it; typecheck and the unit suite cover those lines.
- Merged tip: `pnpm typecheck` clean, `pnpm lint:tokens` clean, `pnpm test` 227 files passed (3 skipped), 4206 tests passed (6 skipped). Biome format clean on the touched files.
