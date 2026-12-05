Part 2 is Ready to release only after the DEPLOYMENT.md section lands. Nothing Critical, one Important, and a handful of Minors. I read files only and ran no host commands. The merged tree is at 0524516.

## Strengths
- **Migration 0047** is additive only and is the only new migration (`git diff 8b47350 -- db/` shows just it, its snapshot and the journal).
  - It has no backfill and no `NOT NULL` additions on existing tables.
  - The snapshot chain is intact: 0047 `prevId` equals 0046 `id`, and the snapshot diff adds the expected objects only. The journal `when` is monotonic.
  - It starts with `SET LOCAL lock_timeout = '5s'`.
  - The `workspace`, `integration_settings` and new-table DDL comes after the long `task` scans, so the later locks are short.
  - The partial index `task_epic_id_idx` supports the `ON DELETE SET NULL` probe on hard delete and the FK validation.
- **Webhook receiver** follows Ruling 9 plus PF-07, PF-23 and PF-42.
  - It loads the binding before it reads the body, and counts the body in bytes up to 2 MiB.
  - The HMAC is over the raw bytes, compared with `timingSafeEqual`, and every secret is checked each time so timing does not reveal which one matched.
  - The per-IP bucket is peeked first and charged only on failures. The per-binding bucket counts only verified requests and fails closed.
  - Logs carry only validated values, and errors are logged by `error.name`.
  - Claim and release use the same `claimedAt` (`received_at` as the lease), and the claim covers both the delivery id and the body hash in one `ON CONFLICT DO NOTHING`.
  - The payload repo must equal the binding repo, and the binding row scopes the workspace. Binding ids are `randomUUID()`, so they match the route's ID pattern.
- **Integration switch** resolves DB, then `.env`, then off (`lib/integration-settings.ts:223-243`), and the summary returns an effective boolean only.
  - Webhook secrets use `encryptSecret`, return once, and are audited by repo name only.
  - `.env.example` and compose `env_file` carry the new variable.
- **`epic_id` leaks:** `getTaskDetail` strips the raw `epicId` (`app/actions/task.ts:193-204`). The List page strips it too. I found no other full-row `task` select reaching a client; `duplicateTask` and `duplicateList` select full rows but use them internally only.
- **Token scopes** fail closed: `parseTokenScope` maps any unknown stored value to `read`, and the scope column is plain text, so old `write` tokens keep working.
- **CI:** all seven pg tests have a step (activity-redaction, card-template, custom-field, epic, git-binding, git-effects, plus the existing waiting-queue).
  - Each step sets flag and `DATABASE_URL`, uses the default and JSON reporters, and fails on any skipped or failed test.
  - Only throwaway Postgres credentials and counts are printed.
- **Worker:** the prune job is batched (5000 per batch, 20 batches, index on `received_at`), has a queue, a schedule and a description, and a failed run is retried the next day. Trash auto-purge is unchanged since 0.13.0.

## Critical
None.

## Important
1. **`DEPLOYMENT.md` § 8 has no "Upgrading to 0.14.0 (migration 0047)" section.** The draft is only in `task-13-report.md` under "for the lead". The branch changes `DEPLOYMENT.md` by one line, the env table row at line 139. Insertion point is after line 650 (before `## 9.` at line 651). Task 14 is also still open: `CHANGELOG.md` (`[Unreleased]` at line 31), `package.json` still 0.13.0, the README block, and `CLAUDE.md` (no diff).
   - Fix: paste the draft and the T13 CHANGELOG block.
   - One edit to the draft's lock bullet: say the `ACCESS EXCLUSIVE` lock on `task` taken at `0047:2` is held through three passes over `task` (index build at `:3`, FK check at `:4`, CHECK scan at `:5`) plus the rest of the file, so the pause grows with the row count. The draft says only "short". Keep the sentence that after 0047, migrations get the 5 s limit.

## Minor
1. `lib/services/card-template-service.pg.test.ts:25`: the gate is only `CARD_TEMPLATE_PG_TEST === "1"`. With the flag set and no `DATABASE_URL`, `lib/env.ts` falls back to the dev database and the test writes `ctpg-` rows there. Add `&& Boolean(process.env.DATABASE_URL)`, as the other six tests do.
2. `lib/services/git-binding-service.pg.test.ts:57-62`: `backdate(bindingId, …)` ignores `bindingId`, so the update matches on delivery id only. It is harmless today (only `d-lease` and `d-done` are backdated, and each is claimed on one binding), but `d-race` is claimed on two bindings. Add `eq(gitWebhookDelivery.repoLinkId, bindingId)` to the `where`.
3. `lib/epics-ui.ts:21`: `epicChipLabel` is exported but used only by `lib/epics-ui.test.ts`. Remove it and its test block.
4. `lib/services/epic-service.ts:157-171`: `redactEpicActivity` strips titles and numbers but keeps the raw epic ids in `meta.from` and `meta.to` for epics the viewer cannot open.
   - This is the same precedent as `link_*` `targetTaskId`, and the ids are opaque cuids. The UI never links them.
   - Fix: for a hidden side, set `redacted[side] = true`. `describeEvent` (`lib/activity-descriptions.ts:197-217`) only tests truthiness, so the wording is unchanged.
5. `lib/git/github-events.ts:7-10` and `lib/worker/handlers/git-delivery-prune.ts:6-8` say a replay after the purge is "always stale". That is false for a branch `create` event (PF-06: it has no event time). The effect is idempotent and a replay needs a captured signed body, so the risk is small. Fix: reword both comments to "pull request events", and `lib/worker/job-descriptions.ts:38-39` to "older pull request events are ignored as stale".
6. `app/actions/epic.ts:20-22`: the search `query` has no length cap (server actions allow about 1 MB), and it goes into `ilike '%…%'`. Fix: `query.slice(0, 200)`.
7. `.claude/agent-memory/*` still has 11 changed files in the diff against v0.13.0 (docs-writer, implementer, ui-designer). No home paths or secrets, but the ledger said to drop them from feature commits. Fix: revert those paths on the branch or commit them separately.

Notes beyond the findings:
- Webhook IP failure bucket: GitHub's egress IPs are shared, so a flood of failed deliveries from one egress IP would lock out its good deliveries. This was ruled as PF-07 and needs more than 1200 failures a minute, so I left it.
- The CI pg steps need no `APP_SECRET`, because `lib/env.ts` defaults it outside production.

## Final-wave triage (my part)
| Ledger line | Item | Status |
|---|---|---|
| T4 (25) | CI step for the custom-field pg test | Already done: `.github/workflows/ci.yml` custom-field step; all seven pg steps present |
| T6 (34) | Add `DATABASE_URL` to the card-template pg gate | Still needed: Minor 1 |
| T6 (34) | `saveCardTemplate` input guards | In `lib/services`, part 1 |
| T5 (39) | Hidden-epic title search oracle | Already done: `lib/activity-redaction.ts:59-72` and the callers |
| T5 (39) | Stale epic pointer race | Accept: the fix would add a lock on the hot update path for a rare, retryable miss; a stale pointer reads as no epic |
| T7 (40) | `backdate()` scoped by binding | Still needed: Minor 2 |
| T7 (40) | Re-run the git-binding pg test on the final tip | CI runs it (`ci.yml` git-binding step); I could not run it on the host |
| T7 (40) | `touchBindingDelivery` idempotent | No change needed: it only marks done after a successful apply, effects are idempotent, and `releaseDelivery` needs `completed_at IS NULL` (`git-binding-service.ts:541-557`) |
| T8 (48) | Split try in `applySystemStatusChange`, log prefix, upsert notes | In `lib/services`, part 1 |
| T12 (69, 70), T10 (72) UI items, T11 (86) UI items | UI | Part 3 |
| T10 (72) | Remove unused `epicChipLabel` | Still needed: Minor 3 |
| T10 (72) | Map lines | Lead step |
| T11 (86) | Biome import order in `card-template-ui.ts` | Looks consistent with Biome's ordering; unverified, I did not run biome |
| T11 (86) | Drop `.claude/agent-memory` from feature commits | Still needed: Minor 7 |
| Merge review (52) | Viewed `spaceId` in the shared `accessibleSpaceIds` closure | Already done: `app/actions/space-activity.ts:121-139`, `app/actions/task.ts:1118-1125` |
| Merge review (52, 54) | `marked_duplicate` in the JSDoc of `redactHiddenActivityTargets`; CI steps for the pg tests | Already done: `lib/activity-redaction.ts` JSDoc and FAMILIES; `ci.yml` |
| T10 review (63) | Other web actions returning a full task row must strip `epicId` | Already done: only `getTaskDetail` returned one; the rest select explicit columns |
| T1 review (14) | Webhook URL comment in `db/schema/git.ts` | Already done: it matches the route path |

## Declined to judge
- I did not run the migration on a populated 0.13.0 database, `db:generate`, biome, or any test. The partial-index use for the FK and `SET NULL` probes rests on PostgreSQL predicate-implication rules, not a plan I saw.
- I did not review `lib/services/*` and `lib/mcp/*` (part 1), so the `applyGithubEvent` effects, the access rules in the binding service, and the `saveCardTemplate` guards are unjudged beyond the parts I read for the claim, release and lease logic. I did not review the UI or docs content (part 3).
- Released 0.13.0 code, outside this diff: `sweepDeletedCommentAttachments` always takes the first 500 rows by id. If 500 or more rows fail to delete permanently, they would block later rows. This is theoretical, and a missing file counts as removed.

**Verdict: With fixes.** Land Important 1 and Minors 1 to 7, and Part 2 is Ready to release.

## Summary
Skills used: none matched.
Changes: none to the repo; I updated one reviewer note (`project-activity-meta-readers-unfiltered.md`).
Verification: read only; no commands that run code.
Open questions: none.
Worth remembering: `.claude/agent-memory/anthology-reviewer/project-activity-meta-readers-unfiltered.md` was updated (all four families fixed, CI now runs the redaction pg test, `from` and `to` ids kept).
Background tasks: none started, none remain.

Report files in the worktree (`~/Desktop/Projects/kanbanica/.claude/worktrees/agent-aace53dd4df6c53ff`) are the paths cited above; the draft DEPLOYMENT.md section is in `~/Desktop/Projects/kanbanica/.superpowers/sdd/2026-12-05-pm-features-0.14/task-13-report.md`.