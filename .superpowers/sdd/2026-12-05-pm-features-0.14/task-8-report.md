# Task 8 report: GitHub webhook receiver, git effects, system author, prune job

Branch `wt-14-task8`, based on e05208e, then merged `feat/pm-integrations` at 37ceade (Task 7 fix round: `claimDelivery` and `releaseDelivery` take `claimedAt`). No push.

## Result

- Remote Docker run (host cleaned after): `pnpm typecheck` clean, `pnpm lint:tokens` clean, `pnpm test` 239 files passed (6 skipped), 4406 tests passed (14 skipped).
- New or changed tests: github-signature 7, github-events 19, webhook-handler 43, route 4, git-effects-service 43, git-effects-flow 5, task-service-system 15, task-link-service +12 (`upsertExternalLinkRow`), task-service +1 (order pin), author +6, author-readers 6, rate-limit-db +4, notifications route +2, notification-actors route 3 (new), git-delivery-prune 5, job-types +1. Opt-in `git-effects-service.pg.test.ts` (6, real Postgres).
- Red/green teeth: I broke four guards on purpose and watched the matching tests fail, then restored them: the `FOR UPDATE` lock in `applySystemStatusChange`, the `keepTerminalState` guard, the workspace filter of the card lookup, the per-IP charge on a bad signature. (The unit tests for the signature, events, handler, effects and prune were written before their modules existed.)
- Biome: new files formatted with `biome format --write`; the remaining findings are the repo baseline (`useImportsFirst` after `vi.mock`, `noAwaitInLoops` in intentionally serial writes, `useNamedCaptureGroup` against the ES2017 target). My hunks in existing files are format-clean.

## Real-stack check (throwaway postgres:16 + `next build` + `node server.mjs`, on a Docker network; everything removed afterwards)

`node server.mjs` was used on purpose: `next dev` sets no client-IP header, so the per-IP bucket could not be seen. Seed: two workspaces with prefix `KAN`, each with a binding for `acme/web`, cards KAN-3, KAN-4 (Todo) and KAN-5 (Done) and a watcher. Signed with the binding's secret (never printed).

| Request | Answer | Effect |
|---|---|---|
| ping | 200 `{ok:true}` | `last_delivery_at` set |
| PR opened, KAN-3 in title, head `kan-3-login` | 200 | card to In Review; PR link (open) and branch link; 3 activity rows (user `system:github`, `source: github`, `delivery: rs-1`); one notification `GitHub changed status of "..." to "In Review"` |
| same body, fresh delivery id | 200 `{ok:true,duplicate:true}` | nothing written |
| same delivery id again | 200 duplicate | nothing written |
| bad signature, twice | 401 `Invalid signature` | nothing written; `github-webhook:ip:<ip>` counter = 2 |
| PR merged, body `Fixes KAN-3`, base = default branch | 200 | card to Done, PR link `merged`; notification `GitHub completed "..."` |
| late `opened` after `merged` (new body) | 200 | status stays Done, link stays `merged` (title updated) |
| `create` branch `kan-4-work` | 200 | KAN-4 to In Progress, branch link |
| `create` of a tag | 202 `ignored: action` | none |
| payload for another repository | 422 | none |
| PR `updated_at` 34 days old | 202 `ignored: stale` | none |
| GET | 405, `Allow: POST` | |

Workspace 2's KAN-3 and KAN-4 stayed in Todo (isolation). The binding bucket counted only the 10 verified requests. The log has one line per request, with `delivery=- event=-` on the 401s. The opt-in pg test also ran on the same database: applying the same event twice (two delivery ids) wrote 3 activity rows once, notified once and refreshed once; a merge then a late `opened` kept Done and `merged`; a branch create racing a PR event ended in In Review; a card a person had closed stayed closed; the prune deleted a 9-day-old row and kept a 7-day-old and a new one.

## Exact exports

```ts
// lib/git/github-signature.ts
export function verifyGithubSignature(rawBody: Uint8Array, header: string | null, secrets: readonly string[]): boolean;
// lib/git/github-events.ts
export const STALE_EVENT_MS = 7 * 86_400_000;
export const PULL_REQUEST_ACTIONS; export type PullRequestAction;
export type GithubPullRequestEvent = { kind: "pull_request"; action: PullRequestAction; repo; repoDisplay; number; title /* <=500 */; body /* <=65536 */; headRef; draft; merged;
  closed: boolean; baseRef: string | null; defaultBranch: string | null; forkHead: boolean };   // the last four are additions (PF-38, state of an edited closed PR)
export type GithubBranchEvent = { kind: "branch_created"; repo; repoDisplay; branch };
export type ParsedGithubEvent = { kind: "ping" } | { kind: "ignored"; reason: "event" | "action" | "stale" } | GithubPullRequestEvent | GithubBranchEvent;
export function parseGithubEvent(eventName: string, payload: unknown, receivedAt: Date): ParsedGithubEvent;
export function payloadRepo(payload: unknown): string | null;
// lib/git/webhook-handler.ts
export function handleGithubWebhook(request: Request, repoLinkId: string): Promise<Response>;
// lib/services/system-writer.ts
export type SystemWriter = { userId: "system:github"; displayName: "GitHub"; meta: { source: "github"; delivery: string } };
export function githubWriter(deliveryId: string): SystemWriter;
// lib/services/task-service.ts
export type SystemStatusRule = (current: { type: StatusType; role: StatusRole | null }) => boolean;
export function applySystemStatusChange(input: { taskId; workspaceId; statusId; writer: SystemWriter; extraMeta: Record<string, unknown>; allowFrom: SystemStatusRule }): Promise<{ changed: boolean }>;
// lib/services/task-link-service.ts
export function upsertExternalLinkRow(input: { taskId; workspaceId; kind: "pull_request" | "branch"; url; externalId; title: string | null; state: PrState | null; provider: "github"; keepTerminalState?: boolean }, writer: SystemWriter): Promise<{ created: boolean; changed: boolean; skipped: boolean }>;
// lib/services/git-effects-service.ts
export function applyGithubEvent(binding: WebhookBinding, event: GithubPullRequestEvent | GithubBranchEvent, deliveryId: string): Promise<{ changedTaskIds: string[] }>;
export const canStartFrom, canReviewFrom, canFinishFrom: SystemStatusRule;
// lib/rate-limit-db.ts
export function peekRateLimit(key: string, limit: number, windowMs: number, now?: number): Promise<RateLimitDecision>; // reads, never adds
// lib/author.ts
export type AuthorType = "human" | "agent" | "system";
export const SYSTEM_ACTORS: Readonly<Record<string, { name: string }>>;
export function isSystemActorId(id): boolean; export function systemActorName(id): string | null;
export function authorTypeOf(agentId, userId?): AuthorType;
authorDisplay({ ..., userId?: string | null });  // a system id gives { type: "system", name: "GitHub", image: null, onBehalfOf: null, via: null }
export type AuthorFilter = "all" | "human" | "agent";   // system rows only under "all"
export function matchesAuthorFilter(agentId, filter, userId?): boolean;
// lib/worker
JOB_NAMES.GIT_DELIVERY_PRUNE = "git.delivery-prune"; GIT_DELIVERY_PRUNE_CRON = "45 3 * * *"; queue { expireInSeconds: 300, policy: "exclusive", retryLimit: 0 }
// lib/worker/handlers/git-delivery-prune.ts
export function pruneWebhookDeliveries(now?: Date): Promise<number>; export function handleGitDeliveryPrune(jobs): Promise<void>;
```
Route: `app/api/integrations/github/[repoLinkId]/webhook/route.ts`, `runtime = "nodejs"`, `POST` and `GET` (405, `Allow: POST`) only.

## What the rulings changed or decided

- **Handler order (Ruling 9 with PF-07, PF-23, PF-42).** 1 switch, 2 id shape, 3 IP bucket read, 4a declared length, 5 content type, 6/7 binding (null 404, unreadable 503 with `[github] secret unreadable binding=<id>` on `console.error`), then the body is read and counted (4b), 8 signature, 9 per-binding limit (fails closed), 10 headers, 11 JSON, 12 repository, 13 parse, 14 claim, 15 apply then `touchBindingDelivery(id, now, deliveryId)`, 16 done. The per-IP bucket (`github-webhook:ip:<ip>`, 1200/min) is read with `peekRateLimit` and charged by `consumeRateLimits` only in the failure branches (bad id, 413, 415, unknown binding, bad signature, unreadable body); both calls fail open; no IP header (next dev, tests) skips it. The 503 for an unreadable secret is not charged (not the sender's fault). The per-binding bucket (`github-webhook:binding:<id>`, 600/min) counts only requests that verified.
- **Claim and release (Task 7 fix round).** `claimedAt = new Date()` is passed to `claimDelivery(id, delivery, sha256Hex(raw), claimedAt)` and the same object to `releaseDelivery(id, delivery, claimedAt)` (test: same object). A failed `touchBindingDelivery` after a successful apply also releases. A release that fails is swallowed (the lease expires and the next delivery takes it over).
- **Idempotent apply (lead note).** Applying an event twice gives the same result with no duplicate activity, notification or refresh: a link is an upsert that reports `changed: false` when nothing differs, and a move is guarded by the role rule, so a card already in review or done is not asked to move. Tested at three levels: `git-effects-flow.test.ts` (real writers over a scripted db: second pass writes nothing), `task-service-system.test.ts` (already in the target status and rule refusals), and the opt-in real-Postgres test. `touchBindingDelivery` does not check `received_at`, so a late success of a request that lost the lease can mark the new holder's claim completed; that is harmless here because the second applier's effects are no-ops, and I did not change Task 7's function.
- **PF-03.** `setTaskStatus` is untouched (waiting_on_you block and `endWorkOnClose` stay). I did not extract `commitStatusChange`: `applySystemStatusChange` duplicates the ~25 lines of log, watchers and notification (no waiting block, no claim hook for a system writer). The pin test `setTaskStatus web select and write order is unchanged after the extraction` characterizes the 0.13.0 order (new status, update, old name, activity, watchers, notify). It passed before and after, because nothing in that path changed.
- **PF-04.** Replay by body hash is Task 7's claim; I pass the hash. Ordering: `upsertExternalLinkRow` takes `keepTerminalState`; the effects pass `action !== "reopened"`. A merged or closed link is never taken back to open or draft except by `reopened`. The title of a link may still be updated by a late event.
- **PF-06.** `create` events are never stale; `pull_request` uses `updated_at` (missing or unreadable counts as stale).
- **PF-08 and PF-26.** `applySystemStatusChange` locks the task row `FOR UPDATE` with `id`, `workspace_id` and `deleted_at is null`, re-checks the archived flag, the list, both statuses (both read from the task's own list) and the `allowFrom` rule, updates with the same workspace and trash guards, and logs and notifies after commit. `upsertExternalLinkRow` and its shared transaction helper add `workspace_id` to the lookup, the re-read and the update. This also now applies to `addExternalLink` (the helper is shared): its selects and writes are unchanged in order, one extra equality in two where clauses.
- **PF-14 and notification actors.** `authorDisplay` takes `userId`; `actorAuthor`, `notificationAuthor`, the task feed row, `getTaskActivity` (name `GitHub`), the project activity and Workspace Overview selects (`actorUserId`) and the notifications route (`actorType: "system"`, `actorName: "GitHub"`, `actorImage: null`) all pass or name it. A source-level test (`lib/author-readers.test.ts`) pins the readers. **Decision for `/api/me/notification-actors`:** GitHub appears as a fixed entry (`{ id: "system:github", name: "GitHub", image: null }`) when the viewer has a notification from it, so the Inbox User filter can select it; the filter already matches on the actor id. MCP `list_notifications` returns no actor fields and `get_task` comments are never system, so those two readers need nothing. The People and Agents filter shows system rows only under All (`matchesAuthorFilter` gets the user id).
- **PF-38.** The Done move needs `base.ref === repository.default_branch` (null on either side: no move) and a closing keyword in the PR body for that key; branch URLs encode each path segment with `encodeURIComponent` and keep `external_id` raw (`acme/web:feat/x#1`); a fork PR (head repo differs or is gone) gets no branch link. PR events also link the head branch (state null).
- **PF-42.** Log fields are `-` until validated (binding after the id check, event and delivery after step 10); an error is logged as `error=<name>` only (spy test with a message holding the secret and the body).
- **Prune.** Tuple `IN` delete, batches of 5000, at most 20 batches (tested on real Postgres).

## Deviations from the brief

1. `upsertExternalLinkRow(input, writer)` takes only a `SystemWriter`; the brief's second writer variant (`{ userId, agentId, meta }`) is not needed because `addExternalLink` needs the link view and error text. Both call one shared in-transaction helper (`upsertExternalLinkTx`), so there is one upsert implementation. Extra input field `keepTerminalState`.
2. `applySystemStatusChange` takes an extra `allowFrom` rule (PF-08).
3. Event type gains `closed`, `baseRef`, `defaultBranch`, `forkHead` (PF-38 and the state of an `edited` event on a closed PR).
4. `lib/rate-limit-db.ts` gains `peekRateLimit` (PF-07 needs a read that does not charge); not in the brief's file list.
5. No `commitStatusChange` extraction (PF-03 allows the duplicate).
6. Brief tests named for `task-service.test.ts` live partly in `task-service-system.test.ts`.

## For Task 13 (CLAUDE.md block and docs)

- **HMAC route is a named exception to "All API routes check session first":** `app/api/integrations/github/[repoLinkId]/webhook` authenticates by HMAC-SHA256 of the raw body under the binding's own secret (`X-Hub-Signature-256`), no session. State the order of checks (Ruling 9), the 2 MiB cap, that the per-IP bucket counts failures only, and that answers never carry task data.
- **`git_repository_link.last_delivery_at` is telemetry** like `api_token.last_used_at`: `touchBindingDelivery` writes it without `updated_at` and without `refreshWorkspace`. The webhook effects themselves do call `refreshWorkspace` once per changed task, in the route process.
- **System author:** `system:github` is a plain-text author id in `activity_log.user_id` and `notification.actor_id` (no FK, no user row); `lib/author.ts` `SYSTEM_ACTORS` names it, readers pass the user id to `authorDisplay`, activity meta carries `source: "github"` and `delivery`. Rows from GitHub never read "Deleted User". Inbox User filter lists GitHub when the viewer has a notification from it.
- **PF-30:** `git_webhook_delivery` is exempt from `created_at`/`updated_at` ("a delivery log keyed by received_at").
- Rename case (PF-36): the 422 `Repository does not match this webhook` is what a renamed repository produces.
- Webhook notification titles: `GitHub changed status of "<title>" to "<status>"`, `GitHub completed "<title>"`.

## Files

- Created: `lib/git/github-signature.ts`, `github-events.ts`, `webhook-handler.ts` (+ tests), `lib/services/system-writer.ts`, `git-effects-service.ts` (+ unit, flow and opt-in pg tests), `task-service-system.test.ts`, `app/api/integrations/github/[repoLinkId]/webhook/route.ts` (+ test), `lib/worker/handlers/git-delivery-prune.ts` (+ test), `app/api/me/notification-actors/route.test.ts`, `lib/author-readers.test.ts`.
- Modified: `lib/author.ts` (+ test), `lib/rate-limit-db.ts` (+ test), `lib/services/task-service.ts` (+ test), `lib/services/task-link-service.ts` (+ test), `lib/worker/{job-types,ensure-queues,job-descriptions,boss}.ts` and `job-types.test.ts`, `app/actions/{task,space-activity,workspace-overview}.ts`, `app/api/me/notifications/route.ts` (+ test), `app/api/me/notification-actors/route.ts`, `components/common/author-name.tsx`, `components/notifications/notification-author.tsx`, `components/task/task-activity-feed.tsx`, `components/workspace-overview/recent-activity-feed.tsx`.
- No schema change; 0047 untouched.

## Concerns

- The 7-day stale rule uses `updated_at`, which GitHub bumps on any change to the PR; a legitimate event is never stale, and a replay needs a fresh body anyway.
- (Fixed in Fix round 1: a late `opened` after `merged` is now a full no-op on the link and on the card.)
- Under `next dev` the per-IP limit is off by design (no client-IP header); only `node server.mjs` sets it.
- `refreshWorkspace` in the route runs in the request context of the route handler (verified on the built app: `revalidatePath` did not throw; the SSE broadcast was not observed in a browser).

## Worth remembering (project map lines for the lead)

- `lib/git/`: add `github-signature.ts` (`verifyGithubSignature`), `github-events.ts` (`parseGithubEvent`, `payloadRepo`, `STALE_EVENT_MS`), `webhook-handler.ts` (`handleGithubWebhook`, the Ruling 9 order).
- `app/api/integrations/github/[repoLinkId]/webhook/route.ts`: public GitHub webhook, HMAC auth, no session.
- `lib/services/git-effects-service.ts`: what a verified event does to cards (links, role-based moves, `canStartFrom` / `canReviewFrom` / `canFinishFrom`); `lib/services/system-writer.ts`: the system writer; `applySystemStatusChange` (task-service) and `upsertExternalLinkRow` (task-link-service) are the only system writes.
- `lib/worker/handlers/git-delivery-prune.ts`: daily delivery-id prune (`git.delivery-prune`).
- Cleanup duty: any new system writer id goes in `SYSTEM_ACTORS` (`lib/author.ts`) and every reader of activity or notification rows must pass the user id to `authorDisplay`.

## Fix round 1

Merged `feat/pm-integrations` (a6bf82e, with Task 9) first; the merge was clean.

1. **Stale event is a full no-op.** `upsertExternalLinkTx` returns `{ link: existing, created: false, event: null, stateKept: true }` when `keepTerminalState` drops an incoming `open` or `draft` on a merged or closed link. Nothing is written: the title stays, no `external_link_updated` row. `upsertExternalLinkRow` now returns `{ created, changed, skipped, stateKept }` (`stateKept` is false on every other path). `applyGithubEvent` skips `moveFor` for a card whose PR link reported `stateKept`. Tests: link service (stateKept, no update, no activity row), unit (no move, no refresh), flow (merge, then a late `opened` with a different title: status, link state and title unchanged, no activity row, no notification, no refresh; and a card a person put back in todo is not pulled to in review).
2. **Refresh failures.** Each post-commit `refreshWorkspace` in `applyGithubEvent` is in its own try/catch and logs `[github] refresh failed: <error name>`. One failure no longer fails the delivery or skips the next card. Test: first refresh rejects, both cards still reported and refreshed, the message text is not logged.
3. **System status follow-up.** In `applySystemStatusChange` the activity row, the watcher read and the notification are in one try/catch after the commit; a failure logs `[github] status change follow-up failed: <error name>` and the call still returns `{ changed: true }`. Tests: activity log rejects; notification throws.
4. **No cancelled target on merge.** New `doneStatus(db, listId)` in `lib/status-landing.ts` returns `{ id, role }` for the same pick as `doneStatusId` (which now calls it, same single select, same order). The merge move target is null when that role is `cancelled`, so a list whose only CLOSED status is Cancelled gets no move. Tests: `doneStatus` in `status-landing.test.ts`; unit test for a cancelled-only list.
5. **IP peek before the id check.** In `lib/git/webhook-handler.ts` the per-IP failure-bucket read (429) now runs before the binding-id shape check, so a spent bucket costs a bad id no limiter write. For Task 13 docs: the Ruling 9 order is now 1 platform switch, 2 IP bucket peek (429), 3 id shape (404, charged as a failure), 4 declared length, then unchanged. A 429 for a bad id logs `binding=-` (the id was not validated). Every other step keeps its order. Test: a bad id from an IP with a spent bucket is 429, nothing is consumed.
6. **Biome.** `lib/worker/job-types.ts` formatting fixed; the `system-writer` import now sorts before `task-context` in `task-service.ts` and `task-link-service.ts` (and `task-link-service` after `task-context` in `task-service.ts`). Biome still reports older import-order and lint findings in `task-service.ts` and the test files that are not part of these hunks.

### Verification (remote host, Docker)

- `pnpm typecheck`: clean. `pnpm lint:tokens`: clean.
- `pnpm test`: 240 files passed, 6 skipped; 4579 tests passed, 14 skipped.
- Effects pg test (`GIT_EFFECTS_PG_TEST=1`, throwaway Postgres 16 with migrations): 6 of 6 passed.
- Remote copy, volume, Postgres container and network removed.
