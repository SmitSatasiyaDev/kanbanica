### Task 8: GitHub webhook receiver, effects, system author, prune job

**Files:**
- Create:
  - `lib/git/github-signature.ts` (+ test), `lib/git/github-events.ts` (+ test), `lib/git/webhook-handler.ts` (+ test).
  - `lib/services/git-effects-service.ts` (+ test), `lib/services/system-writer.ts`.
  - `app/api/integrations/github/[repoLinkId]/webhook/route.ts` (+ `route.test.ts`).
  - `lib/worker/handlers/git-delivery-prune.ts` (+ test).
- Modify:
  - `lib/services/task-service.ts`: extract `commitStatusChange` from `setTaskStatus`; add `applySystemStatusChange`.
  - `lib/services/task-link-service.ts`: extract `upsertExternalLinkRow`.
  - `lib/author.ts` (+ test).
  - `app/actions/task.ts` (`getTaskActivity` display), `app/api/me/notifications/route.ts` (+ test), `lib/services/notification-service.ts`.
  - `lib/worker/job-types.ts`, `ensure-queues.ts`, `job-descriptions.ts`, `boss.ts`, `job-types.test.ts`.
  - The activity feed filter (`matchesAuthorFilter`).

**Interfaces (Produces):**
```ts
// lib/git/github-signature.ts
export function verifyGithubSignature(rawBody: Uint8Array, header: string | null, secrets: readonly string[]): boolean; // Ruling 9
// lib/git/github-events.ts
export const STALE_EVENT_MS = 7 * 86_400_000;
export type GithubPullRequestEvent = { kind: "pull_request"; action: "opened" | "reopened" | "edited" | "ready_for_review" | "converted_to_draft" | "closed"; repo: string /* lower */; repoDisplay: string; number: number; title: string /* ≤500 */; body: string /* ≤65536 */; headRef: string; draft: boolean; merged: boolean };
export type GithubBranchEvent = { kind: "branch_created"; repo: string; repoDisplay: string; branch: string };
export type ParsedGithubEvent = { kind: "ping" } | { kind: "ignored"; reason: "event" | "action" | "stale" } | GithubPullRequestEvent | GithubBranchEvent;
export function parseGithubEvent(eventName: string, payload: unknown, receivedAt: Date): ParsedGithubEvent;
export function payloadRepo(payload: unknown): string | null; // lowercased repository.full_name
// lib/services/system-writer.ts
export type SystemWriter = { userId: "system:github"; displayName: "GitHub"; meta: { source: "github"; delivery: string } };
export function githubWriter(deliveryId: string): SystemWriter;
// task-service.ts
export function applySystemStatusChange(input: { taskId: string; workspaceId: string; statusId: string; writer: SystemWriter; extraMeta: Record<string, unknown> }): Promise<{ changed: boolean }>;
// task-link-service.ts
export function upsertExternalLinkRow(input: { taskId: string; workspaceId: string; kind: "pull_request" | "branch"; url: string; externalId: string; title: string | null; state: PrState | null; provider: "github" }, writer: SystemWriter | { userId: string; agentId: string | null; meta: Record<string, unknown> }): Promise<{ created: boolean; changed: boolean; skipped: boolean }>;
// git-effects-service.ts
export function applyGithubEvent(binding: WebhookBinding, event: GithubPullRequestEvent | GithubBranchEvent, deliveryId: string): Promise<{ changedTaskIds: string[] }>; // Ruling 11, refreshes each changed task
// lib/git/webhook-handler.ts
export function handleGithubWebhook(request: Request, repoLinkId: string): Promise<Response>; // Ruling 9 table
// lib/author.ts
export const SYSTEM_ACTORS: Readonly<Record<string, { name: string }>>; export function isSystemActorId(id: string | null | undefined): boolean;
// AuthorType = "human" | "agent" | "system"; authorDisplay(f & { userId?: string | null })
// worker
// JOB_NAMES.GIT_DELIVERY_PRUNE = "git.delivery-prune"; GIT_DELIVERY_PRUNE_CRON = "45 3 * * *"; queue { expireInSeconds: 300, policy: "exclusive", retryLimit: 0 }
export function pruneWebhookDeliveries(now?: Date): Promise<number>; // received_at < now - 8 days, batches of 5000, at most 20
```
- The route: `export const runtime = "nodejs"`. `POST` → `handleGithubWebhook(request, (await params).repoLinkId)`. `GET` → 405.
- Description: `"Deletes GitHub webhook delivery ids older than 8 days. Repeats inside that window are ignored; older events are ignored as stale."`

- [ ] **Step 1: Write the failing tests.**
  - `github-signature.test.ts`:
    - `"accepts GitHub's documented example"`: secret `"It's a Secret to Everybody"`, body `"Hello, World!"`, header `sha256=757107ea0eb2509fc211221cce984b8a37570b6d7586c22c46f4379c8b043e17`.
    - `"rejects a wrong secret, a wrong length, a non-hex value and a missing prefix"`
    - `"accepts the previous secret"`
    - `"uses timingSafeEqual"` (spy)
  - `github-events.test.ts`:
    - `"maps the six PR actions and ignores others"`
    - `"a create of a tag is ignored"`
    - `"an event updated 8 days ago is stale"`
    - `"create with pushed_at as epoch seconds"`
    - `"truncates title and body"`
  - `webhook-handler.test.ts`:
    - One test per row of the Ruling 9 table, with the exact status and body.
    - `"a wrong signature is 401 and writes nothing"`
    - `"a second delivery with the same id is a no-op"`
    - `"an event older than 7 days is ignored as stale"`
    - `"a failed apply releases the claim so a redelivery runs"`
    - `"the per-binding limit counts only verified requests"`
    - `"the limiter down is 503 for the binding limit and allowed for the IP limit"`
    - `"never logs the body, the signature or the secret"`
  - `git-effects-service.test.ts`:
    - `"matching reads only the binding's workspace"`
    - `"opened moves todo to the first in_review status and links the PR open"`
    - `"a draft PR links as draft and moves nothing"`
    - `"merged with Fixes KAN-3 moves to done, without a keyword only the state changes"`
    - `"never moves out of done, cancelled or waiting_on_owner"`
    - `"no role on an ACTIVE status is left alone"`
    - `"auto_status off links only"`
    - `"an archived task is linked, not moved"`
    - `"a branch create links the branch and moves todo to in_progress"`
    - `"the 51st link is skipped without error"`
    - `"a link a person added (same external_id) is updated, not duplicated"`
    - `"activity rows carry user system:github and source github with the delivery"`
    - `"watchers get GitHub moved notifications"`
    - `"refreshWorkspace runs once per changed task"`
  - `task-service.test.ts`: `"setTaskStatus web select and write order is unchanged after the extraction"`.
  - `author.test.ts`: `"system:github displays as GitHub with type system"`, `"the people and agents filters exclude system rows"`.
  - notifications `route.test.ts`: `"a system actor reads actorType system and name GitHub"`.
  - `git-delivery-prune.test.ts`: `"deletes rows older than 8 days in batches"`.
  - `job-types.test.ts`: `"git.delivery-prune has a queue, a description, a schedule and a handler"`.
- [ ] **Step 2: Run to see them fail.** Run in Docker: `pnpm vitest run lib/git lib/services/git-effects-service.test.ts lib/author.test.ts lib/worker app/api`. Expected: FAIL.
- [ ] **Step 3: Implement** to Rulings 5 and 9 to 15.
- [ ] **Step 4: Run.** Run in Docker: `pnpm vitest run lib app && pnpm typecheck && pnpm test`. Expected: PASS.
- [ ] **Step 5: Manual check** (local instance, GitHub not needed):
  - Bind `acme/web` and set the prefix `KAN`.
  - Sign a saved `pull_request` payload with `openssl dgst -sha256 -hmac <secret>` and `curl` it to the webhook URL with `X-GitHub-Event: pull_request` and `X-GitHub-Delivery: test-1`.
  - The card shows the PR and moves to In Review live.
  - Repeat it: the answer is `duplicate`.
  - Change one byte: 401.
- [ ] **Step 6: Commit** `feat(github): webhook receiver with signature, replay and isolation checks, and auto-status`.

**Acceptance:** feature 13 works end to end inside one workspace, and every security row of Review Focus 1 and 2 has a passing test.

---

