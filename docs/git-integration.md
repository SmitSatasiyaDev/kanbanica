# GitHub integration (card keys, webhooks and auto-status)

Status: built for release 0.14.0. GitHub is the only provider.

A workspace Owner or Admin connects a GitHub repository. After that, a pull request or a branch that names a card key (`KAN-123`) shows up as a link on the card, and the card can move to In Progress, In Review or Done on its own. GitHub calls a public endpoint of this app with a signed webhook. Nothing polls GitHub, and the app never calls GitHub's API.

The webhook receiver is `app/api/integrations/github/[repoLinkId]/webhook/route.ts`. The checks and answers are in `lib/git/webhook-handler.ts`, the payload rules in `lib/git/github-events.ts`, and what an event does to cards in `lib/services/git-effects-service.ts`. Repository bindings, secrets and the delivery log are in `lib/services/git-binding-service.ts`.

## Contents

1. [Set it up](#1-set-it-up)
2. [Card keys and closing keywords](#2-card-keys-and-closing-keywords)
3. [What an event does](#3-what-an-event-does)
4. [Security](#4-security)
5. [Response codes](#5-response-codes)
6. [Troubleshooting](#6-troubleshooting)
7. [Data model and jobs](#7-data-model-and-jobs)
8. [Limits](#8-limits)
9. [Tests](#9-tests)

---

## 1. Set it up

There are three steps: the platform switch, a card key prefix and a repository binding. Then GitHub gets the webhook.

### 1.1 The platform switch

A platform admin turns the integration on for the whole instance.

- In Orbit → Settings → GitHub webhooks (`/orbit/settings/github`), or
- with `GITHUB_WEBHOOKS_ENABLED=true` (or `1`) in `.env`. This variable only applies while the switch has never been saved in Orbit.

The column is `integration_settings.github_webhooks_enabled`, a nullable boolean. `null` means "never set", so `.env` decides, and with no `.env` value the switch is off. A saved `true` or `false` wins over `.env`. The order is the same as the other settings in [`integrations.md`](./integrations.md): database, then `.env`, then off. It is read on every request, so a change applies at once. No restart.

While the switch is off:

- The webhook route answers 404.
- Workspace Settings → Integrations is hidden: its nav item is gone and the page is not found.
- Saved repositories and their secrets are kept.
- Connecting a repository and regenerating a secret are refused with "GitHub webhooks are turned off for this instance."

Removing a repository, stopping the old secret and the auto-status switch work in the service layer while the switch is off, but the only page that offers them is hidden. To manage or remove repositories, turn GitHub webhooks back on in Orbit.

GitHub has to reach the app, so `APP_URL` must be a public address, and a reverse proxy must pass POST bodies up to 2 MiB. See `DEPLOYMENT.md`.

### 1.2 The card key prefix

Open Workspace Settings → General and fill in "Card key prefix" in the "Card keys" card. It is 2 to 10 letters A to Z. Lower case is accepted and stored in capitals. An empty value clears it. A bad value reads "The card key prefix is 2 to 10 letters A to Z, for example KAN."

The prefix works without GitHub: the task page shows the key (`KAN-123`) with a "Copy key" button, and MCP `get_task` returns it as `key`. With GitHub, the prefix is what the receiver looks for. Without a prefix, the receiver ignores every event, and the Integrations page shows a warning with a link to General.

Changing the prefix changes nothing that is stored. Keys with the old prefix just stop matching.

### 1.3 Connect a repository

Open Workspace Settings → Integrations (an Owner or Admin sees it while the switch is on).

1. Choose "Connect repository". Enter `owner/name`, for example `acme/web`, or a `https://github.com/owner/name` address (`.git` and a trailing slash are accepted). The repository is stored in lower case. Each part is 1 to 100 characters of letters, digits, dot, dash or underscore. A bad value reads "Enter the repository as owner/name, for example acme/web."
2. The app generates the webhook secret and shows it once, together with the Payload URL: `<APP_URL>/api/integrations/github/<bindingId>/webhook`. The secret is never shown again. "I've copied it" is the only way to close the dialog.
3. In GitHub, open the repository's Settings → Webhooks → Add webhook. Paste the Payload URL and the secret, choose the content type `application/json`, and select the events "Pull requests" and "Branch or tag creation". Save.
4. GitHub sends a `ping`. The app answers 200, and the repository row shows "Last delivery" with the time.

Each repository row has:

- "Move cards automatically": the per-repository auto-status switch. It is on by default. With it off, links are still added and nothing moves.
- A copyable Payload URL.
- "Regenerate secret". The old secret keeps working for 24 hours, so GitHub can be switched over without dropping events. The row says "The old secret keeps working until `<time>`." "Stop accepting the old secret" ends that grace period at once.
- "Remove". The confirmation uses the standard destructive layout: Cancel and a filled red button. Removing deletes the binding and its delivery log. "Its webhook will stop working. Links already on cards stay."

The page always shows "N of 20 repositories connected". A renamed repository sends deliveries whose name no longer matches, which answer 422. Remove it and connect it again.

One repository can be bound by several workspaces. Each binding has its own secret, its own Payload URL and its own webhook in GitHub.

---

## 2. Card keys and closing keywords

The key of a card is `<prefix>-<number>`, where the number is the card's workspace number (the `#123` the app shows). With the prefix `KAN`, card #123 is `KAN-123`.

What the receiver reads:

| Event | Text searched for keys |
|---|---|
| `pull_request` | the head branch name, the title and the body |
| `create` (a new branch) | the branch name |

Matching rules (`lib/git/card-keys.ts`):

- The pattern is `\bPREFIX-(\d{1,9})\b`, case-insensitive, so `kan-12-login` and `Kan-12` both match.
- Leading zeros are dropped (`KAN-007` is card 7). Number 0 is ignored.
- Keys are distinct, in the order they first appear. At most 10 per event. Later ones are ignored.
- Each text is cut at 100,000 characters before matching, and a pull request body at 65,536.
- Only cards in the binding's own workspace are found. A card in the Trash is not found. An archived card is found.

A merged pull request only finishes a card when the key follows a closing keyword in the body:

`\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\b[\s:]*PREFIX-(\d{1,9})\b`

That is `close`, `closes`, `closed`, `fix`, `fixes`, `fixed`, `resolve`, `resolves` or `resolved`, then optional spaces or a colon, then the key. Only the body counts: a keyword in the title does nothing. Each key needs its own keyword, so "Fixes KAN-1, KAN-2" closes KAN-1 only.

---

## 3. What an event does

Handled events: `pull_request` with the actions `opened`, `reopened`, `edited`, `ready_for_review`, `converted_to_draft` and `closed`, and `create` with `ref_type: "branch"`. Everything else is ignored (answered 202). A `ping` is answered 200.

### 3.1 Links

For each card whose key is found, the receiver adds or updates links. This happens whether or not auto-status is on, and also for archived cards.

| Link | Kind | URL and id | State |
|---|---|---|---|
| Pull request | `pull_request` | `https://github.com/<owner>/<repo>/pull/<n>`, id `<owner/repo lower case>#<n>` | `merged` when closed and merged, `closed` when closed unmerged, else `draft` when the pull request is a draft, else `open` |
| Head branch of a pull request | `branch` | `https://github.com/<owner>/<repo>/tree/<branch>`, id `<owner/repo>:<branch>` | none |
| Branch from a `create` event | `branch` | the same | none |

- The title is the first 200 characters of the pull request title.
- A pull request from a fork gets no branch link.
- A branch name with whitespace or control characters is skipped. Each path segment of the branch URL is encoded.
- An existing link (matched by provider and id, else by URL) is updated when the title or state differs. Otherwise nothing is written.
- A task at its limit of 50 external links gets no new link, and no error.
- A late event cannot take a merged or closed pull request back to open or draft. Only a `reopened` action can. Such a stale event is a full no-op: the link keeps its state and title, no activity row is written, and the card does not move.

### 3.2 Auto-status

A card moves only when all of these hold: the binding's auto-status is on, the card is not archived and is not in an archived list or project (a web edit is refused there too), it is in a list and has a status, and the target status exists in the card's own list. Statuses are found by role (`docs/task-model.md`), never by name.

| Trigger | Moves to | Only from |
|---|---|---|
| A branch is created (`create`) | the first status with role `in_progress` | role `backlog`, `todo` or `on_hold`, or an OPEN status with no role |
| A pull request is `opened`, `reopened` or `ready_for_review`, and is not a draft and not closed | the first status with role `in_review` | role `backlog`, `todo`, `on_hold`, `in_progress` or `blocked`, or an OPEN status with no role |
| A pull request is merged (`closed` with `merged`) into the repository's default branch, and the card's key follows a closing keyword in the body | the first status with role `done`, else the first CLOSED status whose role is not `cancelled` | any status that is not CLOSED and does not have the role `waiting_on_owner` |
| `edited`, `converted_to_draft`, or closed without a merge | no move | |

The move rules in more words:

- A card never leaves a CLOSED status or `waiting_on_owner`.
- An OPEN status with no role counts as "not started". An ACTIVE status with no role (a custom "QA") is never moved, except by a merge that finishes the card.
- A merge never moves a card to a status with the role `cancelled`. With no `done` status it picks the first CLOSED status that is not Cancelled, even when a Cancelled one comes earlier on the board. A list whose only CLOSED status is Cancelled gets no move.
- A card in an archived list or project keeps its status, gets no status notification, and still gets its links.
- A merge into any branch other than the repository's default branch moves nothing, as GitHub itself closes issues only for the default branch.
- The decision is made again under a row lock on the task, so a person who moved the card a moment earlier is not overridden, and two events for one card at once do not fight.
- Applying the same event twice changes nothing the second time.

### 3.3 Activity and notifications

- A link change writes `external_link_added` or `external_link_updated`. A move writes `status_changed`, with `source: "github"`, the `delivery` id, a `trigger` (`branch_created`, `pull_request_opened`, `pull_request_reopened`, `pull_request_ready_for_review` or `pull_request_merged`) and a `ref` (`owner/repo#12` or `owner/repo:branch`) in its meta.
- The author of these rows is the system writer `system:github`, shown as "GitHub" with no avatar. It is a plain text id, not a user and not an agent. The task activity feed shows these rows under "All" only, not under People or Agents. The Inbox User filter lists GitHub when you have a notification from it.
- Watchers of a moved card get a notification: `GitHub changed status of "<title>" to "<status>"`, or `GitHub completed "<title>"` when the new status is CLOSED. Links notify nobody.
- Each card that changed is refreshed once (`refreshWorkspace`), so open boards update live. This runs in the route handler, in the app process, which is why the work is not done in a background job.

---

## 4. Security

The webhook is a public endpoint with no session. This is the one named exception to "All API routes check session first". The request proves itself with a signature.

### 4.1 Signature

- GitHub sends `X-Hub-Signature-256: sha256=<64 hex digits>`. It is the HMAC-SHA256 of the raw request body, keyed by the webhook secret.
- The receiver computes the HMAC over the raw bytes as received, never over re-serialized JSON, and compares the two 32-byte values with `timingSafeEqual` after a length and hex check.
- It tries the current secret and, during a rotation grace period, the previous one. Every secret is checked, so which one matched is not a timing signal.
- `X-GitHub-Event` and `X-GitHub-Delivery` are not signed, so they are only checked for shape (`^[a-z_]{1,50}$` and `^[0-9A-Za-z-]{1,100}$`).

### 4.2 Secrets

- One secret per repository binding, generated by the app (`randomBytes(32)`, base64url, 43 characters). A single secret for the whole instance would let any workspace admin forge events for other workspaces' repositories.
- Stored with `encryptSecret()` (AES-256-GCM, key from `APP_SECRET`, see [`integrations.md`](./integrations.md#5-secrets-and-app_secret)) in `git_repository_link.webhook_secret_encrypted`. Shown once, at connect or regenerate. Never returned again, never logged, never in a URL.
- Rotation: "Regenerate secret" moves the current ciphertext to `previous_secret_encrypted` with `previous_secret_expires_at` 24 hours ahead, and the new secret becomes current. Regenerating again replaces the previous secret. "Stop accepting the old secret" clears it at once. When the current secret cannot be decrypted, it is not kept as the previous one.
- Only workspace Owners and Admins can connect, regenerate, revoke or remove, and only through the web (an MCP token or an agent is refused with "Forbidden"). Secret changes are limited to 20 per hour per user and fail closed: "Too many secret changes. Try again later."
- Audit entries: `github.binding.connected`, `github.binding.secret_regenerated`, `github.binding.previous_secret_revoked` and `github.binding.removed`, with the repository in the metadata and never the secret. Turning the platform switch on or off is audited as `github (webhooks on|off)` under `integration_settings.updated`.

### 4.3 Rotating `APP_SECRET`

`APP_SECRET` keys the encryption of every saved secret, the webhook secrets included. After a rotation the current secret of each binding cannot be decrypted. The binding reads as unreadable: the row shows "Secret unreadable: regenerate it.", and the receiver answers 503 and logs `[github] secret unreadable binding=<id>`.

Unlike the four secrets in `integrations.md`, webhook secrets do not break any page, and there is no SQL to run. Open Settings → Integrations, choose "Regenerate secret" on each repository, and paste the new secret into the repository's webhook in GitHub.

### 4.4 Replay and duplicates

- Every accepted delivery claims a row in `git_webhook_delivery`, keyed by `(repo_link_id, delivery_id)`. A delivery id seen again on the same binding is answered `{"ok": true, "duplicate": true}` and applied once. The key is per binding, so a delivery id on another binding means nothing here.
- The delivery id is not signed, so the body's SHA-256 is stored too (unique per binding). The same body under a fresh delivery id is also a duplicate.
- A claim stays open until the event is applied. If the app stops in between, the next delivery with the same id takes the claim over after 2 minutes. GitHub's "Redeliver" keeps the delivery id, so a redelivery after a failure runs again. When applying fails, the claim is given back at once and the answer is 500.
- A `pull_request` event whose own `updated_at` is more than 7 days old is ignored as `stale`. A missing or unreadable `updated_at` counts as stale. `create` events carry no event time, so they are never stale. The body-hash claim and the idempotent effects cover them.
- Delivery rows are deleted after 8 days by the job `git.delivery-prune`. 8 is more than 7, so a replay after the purge is always stale.

### 4.5 Rate limits

All limits use the shared `consumeRateLimits` (`lib/rate-limit-db.ts`), so they hold across processes.

| Key | Limit | What it counts | When the limiter is down |
|---|---|---|---|
| `github-webhook:ip:<ip>` | 1200 per minute | Failed requests only. The bucket is read first and charged in the failure branches, so GitHub's own good deliveries never use it up. Skipped when the client IP header is missing. | Fails open |
| `github-webhook:binding:<id>` | 600 per minute | Requests whose signature verified, so a forger cannot spend a real binding's budget | Fails closed (503) |
| `github-secret:<userId>` | 20 per hour | Connect and regenerate | Fails closed |

The client IP comes from the header named by `clientIpHeaderName()`. See `DEPLOYMENT.md` for the proxy setup.

### 4.6 Logging

One line per webhook: `[github] binding=<id> delivery=<id> event=<name> result=<status> ms=<n>`. A value that has not passed its check is logged as `-`, so a bad id from the internet is never written to the log. Errors are logged by name only (`error=<name>`). The body, the signature header, a secret and a ciphertext are never logged, and a test spies on `console` to hold that.

### 4.7 Isolation

- A binding belongs to one workspace. Matching, links, status moves, activity, notifications and refreshes use only that workspace's id. A key for a card in another workspace finds nothing.
- The payload's `repository.full_name`, lower-cased, must equal the binding's repository, or the answer is 422.
- System writes go through a narrow writer (`lib/services/system-writer.ts`) with two functions behind it, `applySystemStatusChange` and `upsertExternalLinkRow`. There is no system `Actor`, so none of the permission wrappers learned a "superuser" case. Authorization is the binding itself: an Owner or Admin connected the repository, and the secret proves the sender.
- Answers never contain card data or counts. A person who holds the secret, or who can configure the webhook in GitHub, is not necessarily a member of the workspace.

### 4.8 What a repository can do

Anyone who can open a pull request in a connected repository can name a card key in it. That attaches a link to the card and can move it to In Review. This is the same trust the webhook secret already puts in the repository. On a public repository, outside contributors can do it too, so connect public repositories with auto-status off if that matters. Moving a card to Done needs a merge into the default branch with a closing keyword, which needs write access to the repository.

---

## 5. Response codes

`handleGithubWebhook` runs these checks in order and answers with the first that fails. Bodies are JSON. GitHub shows the status and body under Recent Deliveries.

| # | Check | Status and body |
|---|---|---|
| 1 | The platform switch is on | 404 `{"error":"Not found"}` |
| 2 | The sender's IP failure bucket is not spent | 429 `{"error":"Too many requests"}` with `Retry-After` |
| 3 | The binding id has the shape of an id (`^[0-9a-f-]{36}$`) | 404 `{"error":"Not found"}`, charged to the IP bucket |
| 4 | The declared `content-length` is at most 2 MiB | 413 `{"error":"Request too large"}`, charged |
| 5 | `content-type` starts with `application/json` | 415 `{"error":"Use content type application/json"}`, charged |
| 6 | The binding exists and its workspace is active | 404 `{"error":"Not found"}`, charged |
| 7 | The binding's secret can be decrypted | 503 `{"error":"Service unavailable"}`, not charged |
| 4b | The body, counted as it is read, is at most 2 MiB and readable | 413 `{"error":"Request too large"}` or 400 `{"error":"Invalid delivery"}`, charged |
| 8 | The signature header is `sha256=` plus 64 hex digits and matches a secret | 401 `{"error":"Invalid signature"}`, charged |
| 9 | The binding's own budget (600 per minute) has room | 429 with `Retry-After`. 503 when the limiter is down |
| 10 | `X-GitHub-Event` and `X-GitHub-Delivery` have the expected shape | 400 `{"error":"Invalid delivery"}` |
| 11 | The body is JSON | 400 `{"error":"Invalid JSON"}` |
| 12 | `repository.full_name` matches the binding's repository | 422 `{"error":"Repository does not match this webhook"}` |
| 13 | The event is one the receiver acts on | `ping`: 200 `{"ok":true}`. Ignored: 202 `{"ok":true,"ignored":"event"}`, `"action"` or `"stale"` |
| 14 | The delivery is not a duplicate | 200 `{"ok":true,"duplicate":true}` |
| 15 | The event is applied | 500 `{"error":"Internal error"}`, and the claim is given back |
| 16 | Done | 200 `{"ok":true}` |

A GET to the route answers 405 `{"error":"Method not allowed"}` with `Allow: POST`. A 429 for a bad binding id logs `binding=-`, because the id was never validated.

---

## 6. Troubleshooting

Start in GitHub: repository Settings → Webhooks → your webhook → Recent Deliveries. Each delivery shows the status and the response body.

| GitHub shows | Cause | Fix |
|---|---|---|
| Failed to connect, or a timeout | GitHub can't reach `APP_URL` (private address, wrong proxy), or the proxy blocks POST | Make `APP_URL` public. Check the proxy passes POST bodies up to 2 MiB. |
| 404 | The switch is off, the Payload URL has a wrong binding id, the repository was removed, or the workspace is being deleted | Turn GitHub webhooks on in Orbit (this also brings back the workspace Integrations page, which is not found while the switch is off). Copy the Payload URL from the repository row again. |
| 401 `Invalid signature` | The secret in GitHub is not the app's current one, or the old one has ended | Regenerate the secret and paste the new one into GitHub. After a rotation, the old secret works for 24 hours at most. |
| 415 | The webhook's content type is `application/x-www-form-urlencoded` | Change it to `application/json`. |
| 413 | The body is larger than 2 MiB | Nothing to do on the app side. A very large pull request body is cut at 65,536 characters, but the whole body must still be under 2 MiB. |
| 422 | The webhook belongs to another repository, or the repository was renamed | Remove the repository in Integrations and connect it again. |
| 429 | Too many requests from this IP or for this binding | Wait for `Retry-After` and redeliver. |
| 503 | The secret can't be decrypted (`APP_SECRET` changed), or the limiter is down | Regenerate the secret. See 4.3. |
| 500 | The event failed while being applied | Click Redeliver in GitHub. Every effect is safe to repeat. Check the app log for `[github] apply failed`. |
| 202 `ignored: event` or `action` | An event or action the receiver doesn't use (`push`, `issues`, a tag, an `assigned` action) | Expected. Select only "Pull requests" and "Branch or tag creation". |
| 202 `ignored: stale` | The pull request's `updated_at` is more than 7 days old | Expected for an old redelivery. |
| 200 `duplicate` | The same delivery or body was already applied | Expected. |
| 200 `ok`, but nothing changed on the card | See below | |

When a delivery is accepted and the card does not change:

- The workspace has no card key prefix. Every event is ignored until one is set (Settings → General). The Integrations page warns about it.
- The key is not in the branch name, title or body, or its number is not a card of this workspace (a trashed card is not found).
- Auto-status is off for the repository ("Move cards automatically"). Links are still added.
- The card is archived or is in an archived list or project, has no list or no status, or its list has no status with the target role. Give a status the role (list status settings).
- The card's current status doesn't allow the move (section 3.2): it is CLOSED, `waiting_on_owner`, or an unlabeled ACTIVE status.
- The pull request is a draft, or was closed without a merge.
- A merge moved nothing because the key doesn't follow a closing keyword in the body, the merge was not into the default branch, or the list's only CLOSED status has the role `cancelled`.
- The event arrived after the pull request was merged or closed (a late `opened`). It is a no-op by design.

The Integrations page shows "Last delivery" for each repository. "No deliveries yet" after a ping means GitHub never reached the app. A secret that shows "Secret unreadable: regenerate it." needs Regenerate secret.

---

## 7. Data model and jobs

The 0.14.0 migration (`pm_integrations`) adds these two tables. `docs/task-model.md` § Migrations lists the whole file:

| Table | Purpose |
|---|---|
| `git_repository_link` | One row per bound repository: `workspace_id`, `provider` (`github`), `repo_full_name` (lower case), `webhook_secret_encrypted`, `previous_secret_encrypted`, `previous_secret_expires_at`, `auto_status`, `created_by`, `last_delivery_at`. Unique on (`workspace_id`, `provider`, `repo_full_name`). |
| `git_webhook_delivery` | The delivery log: `repo_link_id`, `delivery_id`, `body_sha256`, `received_at`, `completed_at`. Primary key (`repo_link_id`, `delivery_id`), unique (`repo_link_id`, `body_sha256`). Rows cascade with the binding. |

- `git_webhook_delivery` is a log keyed by `received_at`, so it has no `created_at` or `updated_at`. `completed_at` is null until the event has been applied.
- `workspace.card_key_prefix` holds the prefix. `integration_settings.github_webhooks_enabled` holds the switch.
- `created_by` on `git_repository_link` is a plain text user id with no foreign key, so it is safe when the user is deleted.
- `last_delivery_at` is telemetry, like `api_token.last_used_at`: writing it sets no `updated_at` and calls no `refreshWorkspace`.
- The job `git.delivery-prune` runs daily at 03:45 and deletes delivery rows older than 8 days, 5,000 at a time and at most 20 batches per run.
- `createdAt` and `updatedAt` exist on `git_repository_link` and are set by hand on each write.

---

## 8. Limits

| Limit | Value |
|---|---|
| Repositories per workspace | 20 |
| One binding per workspace, provider and repository | 1 |
| Card keys read per event | 10 |
| Request body | 2 MiB |
| Pull request title kept on a link | 200 characters |
| Pull request title and body read | 500 and 65,536 characters |
| External links per task | 50 |
| Old secret grace period | 24 hours |
| Delivery claim lease | 2 minutes |
| Event age before a pull request event is stale | 7 days |
| Delivery log retention | 8 days |

---

## 9. Tests

| Area | Test files |
|---|---|
| Migration | `db/migrations/pm-integrations-migration.test.ts` |
| Signature and payload parsing | `lib/git/github-signature.test.ts`, `lib/git/github-events.test.ts` |
| Card keys and repository names | `lib/git/card-keys.test.ts`, `lib/git/github-repo.test.ts` |
| Request checks and answers | `lib/git/webhook-handler.test.ts`, `app/api/integrations/github/[repoLinkId]/webhook/route.test.ts` |
| Bindings, secrets, claims | `lib/services/git-binding-service.test.ts`, `app/actions/git-integration-scope.test.ts`, `app/actions/integrations.test.ts` |
| Effects and auto-status | `lib/services/git-effects-service.test.ts`, `lib/services/git-effects-flow.test.ts`, `lib/services/task-service-system.test.ts`, `lib/services/task-link-service.test.ts` |
| System author | `lib/author.test.ts`, `lib/author-readers.test.ts`, `app/api/me/notification-actors/route.test.ts` |
| Rate limits | `lib/rate-limit-db.test.ts` |
| Delivery prune | `lib/worker/handlers/git-delivery-prune.test.ts`, `lib/worker/job-types.test.ts` |
| Switch | `lib/integration-settings.test.ts` |
| Real Postgres (opt-in) | `lib/services/git-binding-service.pg.test.ts` (`GIT_BINDING_PG_TEST=1`), `lib/services/git-effects-service.pg.test.ts` (`GIT_EFFECTS_PG_TEST=1`) |

The two Postgres tests need `DATABASE_URL` set to a migrated scratch database. They run in the "Migrations apply cleanly" CI job.
