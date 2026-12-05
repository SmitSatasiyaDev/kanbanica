# Task 1 report: schema, migration 0044, Actor, author helpers, activity-log lift

Status: DONE. Commit 6d56ce0 on branch `worktree-agent-ac398f5a71ac9ecb3` (base 1f550ec). Not pushed.

## Built
- `db/schema/agent.ts`: `agent` (unique index `agent_workspace_name_unique` on `workspace_id, lower(name)`) and `agentSpaceGrant`; exported from `db/schema/index.ts`.
- `apiToken.agentId` (FK cascade + `api_token_agent_id_idx`); plain nullable no-FK columns `comment.agentId`, `activityLog.agentId`, `notification.actorAgentId`, `task.reporterAgentId`.
- Migration `db/migrations/0044_agents_as_authors.sql`, snapshot, journal idx 44. Generated with `pnpm db:generate --name agents_as_authors` (latest before was 0043). SQL is CREATE TABLE / ALTER TABLE ADD COLUMN / ADD CONSTRAINT / CREATE INDEX only.
- `lib/services/actor.ts`: `ActorAgent`, `Actor.agent?`, `actorAgentId`, agent-aware `actorDisplayName` and `withActorSource`.
- `lib/activity-log.ts`: `AGENT_META_KEY`; both writers lift a non-empty string `meta.agentId` into the `agentId` column and strip it from meta. Rows without it are inserted with the same keys and the same meta object as before (no `agentId` key at all).
- `lib/author.ts`: all exports from the brief.

## TDD evidence
- RED (before any production code): 4 files failed, 13 tests failed, 10 passed (type-only/no-op cases). Failures were `actorAgentId is not a function`, missing `./author` exports, missing journal entry, `agentId` not lifted.
- GREEN: `pnpm vitest run db/migrations lib/services/actor.test.ts lib/activity-log.test.ts lib/author.test.ts` -> 18 files, 93 tests passed.
- `pnpm typecheck`: clean.
- `pnpm test` (full, run twice, the last after final edits): 153 files, 2119 tests passed. No existing test changed.
- Docker containers used (`kbn-t1-*`) all ran with `--rm`; none remain.

## Files changed
Modified: `db/schema/{index,api-token,collaboration,notification,task}.ts`, `db/migrations/meta/_journal.json`, `lib/activity-log.ts`, `lib/services/actor.ts`.
Created: `db/schema/agent.ts`, `db/migrations/0044_agents_as_authors.sql`, `db/migrations/meta/0044_snapshot.json`, `db/migrations/agents-as-authors-migration.test.ts`, `lib/activity-log.test.ts`, `lib/author.test.ts`, `lib/services/actor.test.ts`.

## Interfaces for later tasks
As specified in the brief, verbatim:
- Tables `agent`, `agentSpaceGrant`; columns `apiToken.agentId`, `comment.agentId`, `activityLog.agentId`, `notification.actorAgentId`, `task.reporterAgentId`.
- `ActorAgent`, `Actor.agent?`, `actorAgentId`, `actorDisplayName`, `withActorSource` from `@/lib/services/actor`.
- `AGENT_META_KEY` from `@/lib/activity-log`.
- `AuthorType`, `DELETED_AGENT_LABEL`, `DELETED_USER_LABEL`, `AgentFields`, `normalizeAgentFields`, `authorTypeOf`, `AuthorDisplay`, `authorDisplay`, `AuthorFilter`, `matchesAuthorFilter` from `@/lib/author`.

## Concerns / notes
- `activity-log.test.ts` places the `vi.mock` before the import of the module under test. Biome flags this (`useImportsFirst`); vitest hoists the mock so it is correct. I left it. The same pattern exists elsewhere in the repo's tests.
- Biome flags `lib/services/actor.ts` line 58 (`actor.name ?? actor.email ?? "Someone"` — "unnecessary nullish coalescing"). That line is pre-existing logic I kept unchanged; not a new finding.
- A non-string or empty-string `meta.agentId` is left in meta (not lifted), so a stray empty id never lands in the column.
- Not saved to project-map: this task adds `db/schema/agent.ts` and `lib/author.ts`; suggested map lines for the lead: `db/schema/agent.ts — agent + agent_space_grant tables`, `lib/author.ts — pure author display/filter helpers (human vs agent)`.
