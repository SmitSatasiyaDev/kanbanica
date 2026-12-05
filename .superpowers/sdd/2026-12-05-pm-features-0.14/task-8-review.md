**Task 8 review: GitHub webhook receiver, effects, system author, prune job (a78c15a)**

**Spec compliance: ✅**

I read the code only. I ran no tests or typecheck, so the report's test counts are unverified. Deviations from the brief are all either allowed by a ruling or documented in the report:
- PF-03 allows `applySystemStatusChange` to duplicate the status-commit lines instead of extracting `commitStatusChange`.
- `allowFrom`, `keepTerminalState`, the extra event fields, `peekRateLimit` and the narrower `upsertExternalLinkRow` signature are additions the rulings required (PF-04, PF-07, PF-08, PF-38).
- `notification-service.ts` is untouched. I checked, and it maps no actor fields.

**Strengths**
- **Signature check.** `lib/git/github-signature.ts` compares two 32-byte buffers with `timingSafeEqual` after a strict `sha256=` plus 64-hex check, over the raw bytes. It evaluates every secret, so the current-versus-previous match is not a timing signal. It runs before any JSON parse, and the only DB reads before it are the platform switch and the binding.
- **Body size.** The handler checks the declared length, then counts bytes while reading and cancels the stream past 2 MiB. The binding is loaded before the body is read, per PF-23.
- **Nothing leaks.**
  - Responses are fixed strings. A 200 never carries counts or task data.
  - Log fields stay `-` until validated, and errors are logged by name only.
  - The secret is never returned. The 503 logs only the binding id.
  - The 404, 415, 413 and 401 order matches Ruling 9 and PF-23. The only existence signals are the 401 and 503 you get for a known binding id. That follows the Ruling 9 table, and the ids are random UUIDs.
- **Claim and release.**
  - One `claimedAt` object goes to both `claimDelivery` and `releaseDelivery`.
  - Release runs on an apply failure and on a `touchBindingDelivery` failure. A release that itself fails is swallowed, and the lease expires.
  - A request that lost its lease cannot free the new holder's claim.
- **Replay.** The delivery-id claim and the body-hash claim are both in place. Ignored events and pings never claim, and stale PR events are ignored before the claim.
- **Idempotency.** Applying the same event twice writes nothing the second time:
  - A link upsert returns `changed: false` when nothing differs.
  - Every move rule excludes the target role or a CLOSED status, so the card is not asked to move again.
  - The flow and pg tests cover this.
- **Isolation.** Every query is scoped to the binding's workspace:
  - `findCards`, the `FOR UPDATE` select and update in `applySystemStatusChange`, and the link lookup, re-read and update all carry `workspaceId`.
  - Both statuses are read from the task's own list, so a cross-list or cross-workspace id matches nothing.
  - `notDeleted()` is on both the task lookup and the status update.
- **Status rules.** `canStartFrom`, `canReviewFrom` and `canFinishFrom` match the Ruling 11 table. The decision is re-made under the row lock (PF-08). The done move also needs a merge into the default branch plus a closing keyword in the body only.
- **Rate limits.**
  - `peekRateLimit` uses the same window math as `consumeRateLimits`. `count < limit` blocks the 1201st failure, which matches the "1200 per minute" ruling.
  - Both IP calls fail open, and the per-binding bucket fails closed (503).
  - The per-binding bucket counts only requests that verified.
  - A 503 for an unreadable secret is not charged to the IP.
- **Author.** `system:github` is the user id in activity and notification rows, with `source` and `delivery` in the meta. Every reader I found is patched. The notification-actors route lists GitHub only when the viewer has a notification from it. System rows show only under "All".
- **Notifications.** There is one `refreshWorkspace` call per changed card, with `{ taskId }`, matching the brief test name and the Task 5 pattern. The plan says once per task, so I did not hold your "once per workspace" wording against it.
- **Prune job.** `received_at` is indexed, and the delete uses batches of 5000, at most 20 per run.

**Critical**

None.

**Important**

1. A late `opened` or `ready_for_review` after a merge or close still moves the card.
   - **Where:** `lib/services/git-effects-service.ts:288-311`, with `keepTerminalState` in `lib/services/task-link-service.ts` (`upsertExternalLinkTx`).
   - **Failure:** Card is in Todo and the PR is opened then merged within a second, with no closing keyword. GitHub delivers the merge first, so the link becomes `merged`. The late `opened` arrives and `keepTerminalState` keeps the link `merged`. But `moveFor` reads only the stale payload (`draft` false, `closed` false), so `canReviewFrom` passes and the card goes Todo → In Review beside a merged PR. The same happens after a close without merge.
   - **Same root cause:** the late event also rewrites the link title to the older title and writes an `external_link_updated` activity row.
   - **Fix:**
     - Have `upsertExternalLinkTx` and `upsertExternalLinkRow` return `stateKept: true` when `keepTerminalState` dropped the incoming state.
     - In that case also drop the title from the patch, so the stale event becomes a full no-op on the link.
     - In `applyGithubEvent`, skip `moveFor` for that card when `stateKept` is true.
     - Add a flow test: merge, then a late `opened`, leaves the status and the title as they were.
   - **Ruling on your concern:** the title overwrite alone is not a defect worth holding the task for. The title is display only, and the next `edited` event heals it. It belongs in this fix because the move bug has the same root cause, and PF-04's intent is that a stale event must not win.

**Minor**

2. `lib/services/git-effects-service.ts:317-329`: `refreshWorkspace` is awaited after the writes are committed.
   - **Failure:** If it throws on card 3 of 5, the remaining cards are not refreshed and the route answers 500 and releases the claim. The redelivery finds nothing changed, so it never refreshes. Open boards stay stale.
   - **Fix:** wrap each call in try/catch and log the error name only. The web path calls it fire-and-forget.

3. `lib/services/task-service.ts` (`applySystemStatusChange`): the activity row and the notification are written after commit.
   - **Failure:** If `writeActivityLog` throws, the route answers 500 and releases. The redelivery then sees the card already moved, so the `status_changed` row and the notification are never written.
   - **Note:** `setTaskStatus` has the same property. The fix is to write the row inside the transaction, or to catch and log it and not fail the delivery.

4. `lib/status-landing.ts` `doneStatusId` falls back to the first CLOSED status when a list has no `done` role. The webhook's merge move uses it, so a merge with a closing keyword would cancel the card if that CLOSED status has role `cancelled`. Ruling 11 says "else first CLOSED", so this follows the plan. Cheap guard in `moveFor`: refuse a target whose role is `cancelled`.

5. `lib/git/webhook-handler.ts:109-130`: step 2 (bad id) charges the IP before step 3 (peek) can return 429. With the bucket already full, every bad-id request still does an upsert. This is harmless and follows the Ruling 9 order. Swapping steps 2 and 3 would avoid it.

6. Formatting and import order (Biome is advisory):
   - `lib/worker/job-types.ts:37` has `JobName =(typeof …`.
   - The `system-writer` import in `task-service.ts` and `task-link-service.ts` sits after `task-context`, where Biome sorts it before.
   - The new files are format-clean per the report.

**⚠️ Cannot verify from diff**
- **Tests and build:** I did not run tests, typecheck or lint. The report's 4406 passing tests and the real-stack run are the implementer's claim.
- **Live refresh:** the report itself says the SSE broadcast was not observed in a browser.
- **Create-event replay (PF-06):** `create` events are never stale. A captured signed `create` body can replay after the 8-day prune. Its effects are idempotent, but it would re-link and could move a Todo card to In Progress again. This follows PF-06, so I am only noting it.
- **IP bucket and GitHub egress IPs (PF-07):** an attacker can point a GitHub-side webhook at random ids on your host. The 404s would charge GitHub's shared egress IPs, and about 1200 per minute would block them. The attacker would need a very high delivery rate across many hook IPs. I did not size how feasible that is.
- **Drive-by PRs:** on a public connected repo, any outside contributor's PR that names `KAN-n` links the card and moves it to In Review. It also notifies watchers. A merge to done still needs a maintainer. This follows the E13 and Ruling 11 design. You may want an `author_association` gate later.
- **Out-of-order closed and reopened:** a late `closed` after a newer `reopened` still sets the link to `closed`. Fixing that needs an event-time column, so PF-04 accepted the gap.

**Verdict: Needs fixes.** Finding 1 should be fixed before merge. Findings 2 to 6 are optional polish, and 2 and 4 are cheap.

Files reviewed (worktree and diff):
- `~/Desktop/Projects/kanbanica/.claude/worktrees/agent-ad920bd95edd50c4c/lib/git/webhook-handler.ts`
- `~/Desktop/Projects/kanbanica/.claude/worktrees/agent-ad920bd95edd50c4c/lib/git/github-signature.ts`
- `~/Desktop/Projects/kanbanica/.claude/worktrees/agent-ad920bd95edd50c4c/lib/git/github-events.ts`
- `~/Desktop/Projects/kanbanica/.claude/worktrees/agent-ad920bd95edd50c4c/lib/services/git-effects-service.ts`
- `~/Desktop/Projects/kanbanica/.claude/worktrees/agent-ad920bd95edd50c4c/lib/services/task-link-service.ts`
- `~/Desktop/Projects/kanbanica/.claude/worktrees/agent-ad920bd95edd50c4c/lib/services/task-service.ts`
- `~/Desktop/Projects/kanbanica/.claude/worktrees/agent-ad920bd95edd50c4c/lib/services/git-binding-service.ts`
- `~/Desktop/Projects/kanbanica/.claude/worktrees/agent-ad920bd95edd50c4c/lib/rate-limit-db.ts`

**Changes:** none (read-only review).
**Skills used:** none matched.
**Memory:** nothing durable to save, and no background commands are running.