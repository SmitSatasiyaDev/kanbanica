# Task 4 report: tag and link services, web link actions, links in task detail data

Branch `wt-pm-task4`, from `e4955e0` (`feat/pm-card-model` with Tasks 1, 2, 3 and 5).

Status: DONE_WITH_CONCERNS (concerns at the end; none block Tasks 6 to 8).

## What was implemented

- `lib/services/tag-service.ts` with `listTags`, `resolveTagIds`, `setTaskTags` and the three error constants, as in the brief. Names are trimmed, 1 to 50 characters (counted as code points), matched case-insensitively in one select (`lower(name) in (...)`). A named agent (`actor.agent`) can attach existing tags but not create them; a personal-token session can. `remove` never creates and ignores unknown names. Insert uses `onConflictDoNothing().returning()` and delete uses `.returning()`, so only real changes are logged (`tag_added` / `tag_removed` through `withActorSource`) and refreshed.
- `lib/task-dependency-cycle.ts` (F19): `wouldCreateCycle` moved verbatim out of `app/actions/task-dependency.ts`; the action imports it (nothing else changed there) and `task-dependency-scope.test.ts` passes unchanged. `task-link-service.ts` re-exports it, so the brief's interface holds.
- `lib/services/task-link-service.ts`: `linkTasks`, `unlinkTasks`, `addExternalLink`, `updateExternalLink`, `removeExternalLink`, `loadTaskLinks`, `loadLinkSummaries`, the types, and `EXTERNAL_LINK_REF_ERROR`.
- `app/actions/task-link.ts`: the five web actions, each `Unauthorized` without a session, each building `webActor(session)`.
- `loadTaskDetail` (final block only, plus one import line): calls `loadTaskLinks(actor, ctx, { blockedBy, blocks })` after the agent assignees and returns `links` and `externalLinks`.
- Lead rulings from the Task 1 review: external id lowercasing, migration test by suffix, tie-break collation (see Rulings below).

## Rulings and preflight findings applied

| Item | What was done |
|---|---|
| F11 | `loadLinkSummaries(taskIds, accessibleSpaceIds)` joins the other end's `task` row with `notDeleted()` and counts only tasks in the viewer's accessible projects. A hidden original gives `isDuplicate: true, duplicateOfNumber: null`. Two tests added. |
| F16 | `links.blockedBy` / `links.blocks` are built from the rows `loadTaskDetail` already loads. See Deviation 1 for the one extra select. The exception to the Global Constraint is stated in the code comment and pinned by the loadTaskDetail tests. |
| F17 | A link write calls `refreshWorkspace` once per task (`refreshTasks`), each with its own `{ taskId }` and its own paths. I did not strip paths already used by the first call: an empty `paths` array makes `refreshWorkspace` revalidate the whole workspace layout, which is far more expensive than one repeated `revalidatePath`. |
| F18 | `linkTasks` and `unlinkTasks` use `normalizeRelatedPair` for `relates_to`. |
| F19 | `wouldCreateCycle` lives in `lib/task-dependency-cycle.ts`. Task 4 was built on a base that already has Task 3. |
| Ruling: external_id case | `parseExternalUrl` lowercases the owner/repo or group/project path and the sha in `externalId` (GitHub and GitLab). A branch name keeps its case. `url` and `label` keep the typed case. Tests added. |
| Ruling 20 | The 0046 migration test finds its entry by the `_pm_card_model` suffix and no longer asserts index 46 or the exact tag; it asserts the tag number equals the journal idx. |
| `firstByRank` | See "Tie-break" below. |

### Tie-break (`firstByRank` against the SQL)

They did not agree in general. `firstByRank` compares ids with `<` on strings, which is code-unit order. The SQL used `ORDER BY ... id` under the database's default collation. With an `en_US` style collation, ids such as `a-b` and `ab`, or `B` and `a`, order differently from code units. cuid2 ids (lowercase letters and digits) agree in both, but status ids are not guaranteed to be cuid2 (CLAUDE.md says UUIDs, which contain hyphens). I made the SQL exact: `lib/status-landing.ts` now orders by `id COLLATE "C"` in both helpers, and `lib/status-templates.test.ts` pins the JS side with ids that differ between collations (`B`/`a`, `9`/`a`, `a-b`/`ab`). `lib/status-landing.test.ts` asserts the rendered `"list_status"."id" collate "C"`. No schema change.

## TDD evidence

RED runs (before the production code):
- Small items: `pnpm vitest run lib/task-links.test.ts lib/status-landing.test.ts lib/status-templates.test.ts db/migrations/pm-card-model-migration.test.ts` gave 5 failed (3 external id tests, 2 status-landing collation tests), 60 passed. The status-templates tie test passes both before and after: it pins existing JS behavior, it is not a red-green test.
- `lib/task-dependency-cycle.test.ts`, `lib/services/tag-service.test.ts`, `lib/services/task-link-service.test.ts`, `app/actions/task-link-scope.test.ts`: each failed to load first because the module did not exist.
- `lib/services/task-service.test.ts`: after adding the new tests and updating the two fixtures, the run failed on the existing getTask / sentinel tests until the link selects existed (the new `loadTaskDetail links` tests failed too).

GREEN, then a mutation check: replacing `normalizeRelatedPair` in `linkCard` with an unsorted pair made 2 tests fail ("relates_to is stored normalized..." and "linking twice changes nothing"); restored and green again.

## Verification (fresh output, final state)

Run in Docker (`node:26-bookworm-slim`, worktree mounted, long-lived container `kanbanica-test-agent-ab5464f0c3871f7f3`, removed at the end):
- `pnpm typecheck`: exit 0.
- `pnpm lint:tokens`: `lint:tokens: clean`.
- `pnpm test`: `Test Files 191 passed (191)`, `Tests 3226 passed (3226)`.
- `pnpm db:generate`: `No schema changes, nothing to migrate`.
- `pnpm exec biome check` on the new files: only repo-style findings remain (`useImportType` on inline `type` imports, `useImportsFirst` in tests that import after `vi.mock`, and `noAwaitInLoops` in the moved `wouldCreateCycle`, which is moved verbatim). Existing findings in `lib/task-links.ts` (`useNamedCaptureGroup`) are Task 1's, unchanged in kind. New files were formatted with `biome format --write`.

## Exact interfaces for later tasks

`@/lib/services/tag-service`
```ts
export const TAGS_NOT_FOUND_ERROR: string;   // "One or more tags don't exist. Use list_tags, or pass createMissing: true."
export const AGENT_TAG_CREATE_ERROR: string; // "Agents can't create tags. Use list_tags to find existing ones."
export const TAG_NAME_ERROR: string;         // "Tag names are 1 to 50 characters."
export type TagView = { id: string; name: string; color: string };
export function listTags(actor, opts: { workspaceId; query?; limit?; cursor? }):
  Promise<{ ok: true; items: TagView[]; nextCursor: string | null } | { error }>;
export function resolveTagIds(actor, workspaceId, names: string[], opts: { createMissing: boolean }):
  Promise<{ ok: true; ids: string[] } | { error }>;     // caller has authorized the workspace; no access check inside
export function setTaskTags(actor, taskId, input: { add?; remove?; createMissing? }):
  Promise<{ ok: true; tags: TagView[]; changed: boolean } | { error }>;
```
`@/lib/services/task-link-service`
```ts
export { wouldCreateCycle };                 // from lib/task-dependency-cycle.ts
export const EXTERNAL_LINK_REF_ERROR: string; // "Give exactly one of linkId or url." (new; Task 6 must add it to SAFE_ERRORS)
export type TaskLinkRef, TaskLinksView, ExternalLinkView   // as in the brief
export type LinkSummary = { pullRequests: number; prState: PrState | null; linkedTasks: number;
  isDuplicate: boolean; duplicateOfNumber: number | null };          // isDuplicate is new (F11)
export type LoadedBlocker = { taskId; seqNumber; title; statusName; statusColor; statusType };
export function linkTasks / unlinkTasks(actor, { taskId, targetTaskId, type }): Promise<{ ok: true; changed: boolean } | { error }>;
export function addExternalLink(actor, taskId, { url, kind?, title?, state? }): Promise<{ ok: true; created: boolean; link: ExternalLinkView } | { error }>;
export function updateExternalLink(actor, linkId, { title?, state? }): Promise<{ ok: true; link: ExternalLinkView } | { error }>;
export function removeExternalLink(actor, taskId, { linkId? , url? }): Promise<{ ok: true; changed: boolean } | { error }>;
export function loadTaskLinks(actor, ctx, loaded?: { blockedBy: LoadedBlocker[]; blocks: LoadedBlocker[] }):
  Promise<{ links: TaskLinksView; externalLinks: ExternalLinkView[] }>;
export function loadLinkSummaries(taskIds: string[], accessibleSpaceIds: readonly string[]): Promise<Map<string, LinkSummary>>;
```
`loadTaskDetail` / `getTask` results gain `links: TaskLinksView` and `externalLinks: ExternalLinkView[]`.

Web actions (`app/actions/task-link.ts`): `addTaskLinkAction(taskId, targetTaskId, kind)`, `removeTaskLinkAction(taskId, targetTaskId, kind)` (kind: `relates_to | duplicate_of` only), `addExternalLinkAction(taskId, input)` returns `{ ok: true; link }`, `updateExternalLinkAction(linkId, patch)`, `removeExternalLinkAction(taskId, linkId)`. A kind or state outside the allowed lists returns `{ error: "Invalid link." }`.

Select order (queue-fed tests):
- `linkTasks` blocked_by / blocks: existing dependency, then (via `wouldCreateCycle`) its own selects, then the insert. No target-number select.
- `linkTasks` relates_to / duplicate_of: rows touching either end, insert, then the target's task number (one select, only after a change). A duplicate_of unique violation adds one re-read select.
- `unlinkTasks` card kinds: delete, then the target's task number (only when changed and the target is visible).
- `addExternalLink`: lookup by url or provider key, then (new links only) a count, then the insert.
- `loadTaskLinks`: project lookup for the loaded blockers (skipped when there are none), task_link rows, external links.
- `loadLinkSummaries`: PR counts, links as source, links as target.

## Deviations and decisions

1. **`loadTaskLinks` costs one select more than "pure in memory".** The blocker rows `loadTaskDetail` loads carry `task.spaceId`, which is null for subtasks and may be stale (the comment on `effectiveTaskSpaceId` says why). Filtering on it would show a subtask blocker as hidden, or name a task that now lives in a private project. So the project of each loaded blocker is looked up in one select by id (`effectiveTaskSpaceId`, `notDeleted()`), skipped when there are no blockers. Net effect against the brief: two blocker selects replaced by at most one. The `loadTaskDetail` tests pin the order.
2. **`loadTaskLinks` has an optional third argument** (`loaded`). Without it, it reads the blockers itself, so a caller using the brief's `(actor, ctx)` signature still gets a complete result.
3. **`loadLinkSummaries(taskIds, accessibleSpaceIds)`** takes the viewer's accessible ids (F11) and returns `isDuplicate` in addition to the brief's fields, so "Duplicate" can show without a number. `linkedTasks` counts every visible task_link row touching the card in either direction, `duplicate_of` rows included (the brief says "task_link counts per task in either direction"), so a card that is a duplicate also counts that link. A trashed original removes the link from the summary (the other end is joined with `notDeleted()`).
4. **`addExternalLink` also matches on the provider key**, not only the url: the lookup is `task_id = ? and (url = ? or external_id = ?)`, preferring the exact url. This is what makes the lowercase `external_id` ruling prevent duplicates on one task (`.../Acme/Web/pull/12` and `.../acme/web/pull/12` are one link; the stored url is the first spelling). One select either way.
5. **`duplicate_of` insert has no `ON CONFLICT`** so the partial unique index raises 23505 (found through `.cause`); a re-read tells a retry of the same link (`changed: false`) from another target (`DUPLICATE_ALREADY_ERROR`). `relates_to` and dependencies use `onConflictDoNothing`.
6. **Link cap is checked on both ends** (the new row touches both tasks), counting rows in either column in one select that also serves the duplicate checks.
7. **`unlinkTasks` for a target the actor can't see** still deletes the row for `relates_to`, `duplicate_of` and `blocked_by`, and logs without the target's title or number. For `blocks`, an invisible or unresolvable target reads `Target task not found` (Edit on the target can't be shown). Refresh then covers only the visible task(s).
8. **New IDs:** `task_link` and `task_external_link` rows use `crypto.randomUUID()` (Global Constraints); dependency rows keep `createId()` as the action does.
9. **`EXTERNAL_LINK_REF_ERROR`** ("Give exactly one of linkId or url.") is a new fixed string for `removeExternalLink`; Task 6 should put it in `SAFE_ERRORS` (or validate with zod so the service never sees it).
10. **`removeExternalLink` by url** canonicalizes through `parseExternalUrl`, so any spelling of a PR url removes the one stored link; an unparseable url is `EXTERNAL_URL_ERROR`.
11. **Fixtures updated in `task-service.test.ts`:** two queue-fed tests (getTask by number, "makes no agent query") gain empty rows for the two new selects. Sentinel rows placed after the agent assignees must now sit behind two (or three) more rows.

## Self-review

- Every test named in the brief exists under the brief's name (tags: 8, links: 17, scope: 2, task-service: 1), plus the F11 tests, the ruling tests and the extra edge cases listed above.
- Web behavior and select order for existing inputs: only `loadTaskDetail` changed (the stated F16 exception); `task-dependency-scope.test.ts` passes unchanged.
- No new migration, no schema change; `pnpm db:generate` reports none.
- Process slip: I ran one `python3` one-off to rewrite two strings in `lib/status-landing.test.ts` before re-reading the shell rule; the result equals an Edit. After that every file change used Edit/Write (the only other writer was `biome format --write` on my new files).

## Follow-up (coordinator rulings, second commit)

- No chains in either direction: `DUPLICATE_HAS_DUPLICATES_ERROR` ("This task has duplicates of its own, so it can't be marked as a duplicate.", in `lib/task-links.ts`; Task 6 adds it to SAFE_ERRORS) when the task being marked already has duplicates pointing at it. Tests added.
- Caps under concurrency: `linkCard` and `addExternalLink` now run lookup, count and insert in one transaction that first takes `pg_advisory_xact_lock(hashtext(taskId))` for each task involved (both ends of a link, sorted by id so two requests can't deadlock). Links and external links use the same lock. Activity rows and refresh run after the commit. A duplicate_of unique violation now rolls back the transaction and the winner is read outside it. Tests record the order begin, lock, select, insert. Dependencies take no lock (no cap).
- `EXTERNAL_LINK_REF_ERROR` kept for Task 6.
- The two "concerns" below about chains and caps are resolved by this.

## Follow-up 2 (review round 2)

- `removeExternalLink` by url matches `url = parsed.url OR external_id = parsed.externalId` (when there is a key), so a case variant removes the stored link. Test added.
- Archived projects: `loadTaskLinks` adds `ctx.spaceId` to the visible set; `loadLinkSummaries(taskIds, accessibleSpaceIds, viewedSpaceId?)` takes the project the page shows as an optional third argument (Task 7 passes the list's project).
- 0046 gains the partial unique index `task_external_link_task_external_id_unique` on `(task_id, external_id) WHERE external_id IS NOT NULL` (schema, SQL, snapshot, migration test). `pnpm db:generate` reports no changes. The `addExternalLink` lookup is ordered by `created_at, id`, and an insert refused by any unique index (ON CONFLICT DO NOTHING) re-reads the row by the same url-or-key condition and returns it with `created: false`. This replaces mapping 23505, because DO NOTHING never raises it.
- Title cap 200 (after trim, code points) in `addExternalLink` and `updateExternalLink`. The web actions refuse a non-string `url` or `title` (or a null patch) with `Invalid link.`.
- Tags: all `add` and `remove` names are validated before any tag is created; the final tag select is ordered by `name, id`; with "Bug" and "bug" both present the exact-case match wins, else the oldest (`created_at, id`); `findOrCreateTagsByNames` inserts with `onConflictDoNothing` and re-selects, with the same exact-then-oldest rule (new `lib/tags.test.ts`).

New error texts for SAFE_ERRORS (Task 6):

- `DUPLICATE_HAS_DUPLICATES_ERROR`: "This task has duplicates of its own, so it can't be marked as a duplicate." (`lib/task-links.ts`)
- `EXTERNAL_TITLE_ERROR`: "title must be at most 200 characters." (`lib/task-links.ts`)
- `EXTERNAL_LINK_REF_ERROR`: "Give exactly one of linkId or url." (`lib/services/task-link-service.ts`)
- Web only (not reaching MCP): "Invalid link." (`app/actions/task-link.ts`)

## Concerns for the lead

- A task that already has duplicates can still be marked a duplicate itself (C duplicates A, then A duplicates B gives a chain C to A to B). The brief and Ruling 6 only forbid linking to a task that is itself a duplicate, so I kept to that. If chains must be impossible, add a check on the source side; it needs its own error text.
- The external link cap (50) is checked by a count before the insert, not under a lock, so two simultaneous adds at 49 can exceed it by one. Same as the tag and 100-link caps. No task-row lock is taken because the brief doesn't ask for one.
- Task 6 should expose `isDuplicate` only if the MCP output wants it; `get_task` reads `links` from `loadTaskDetail`.

## Worth remembering (project map)

No project map file in this worktree. Suggested map line: "Card links: `lib/services/task-link-service.ts` (dependencies, relates_to, duplicate_of, external links, `loadTaskLinks` used by `loadTaskDetail`, `loadLinkSummaries` for cards), tags: `lib/services/tag-service.ts`, cycle check: `lib/task-dependency-cycle.ts`, web actions: `app/actions/task-link.ts`."
