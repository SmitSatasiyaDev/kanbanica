# Task 1 report: schema, migration 0045, actor session identity, author via, named-agent filter

Status: DONE. Commit 54baaba on branch worktree-agent-a6a1c1d14344f8fb0 (base ec04b8e). Not pushed.

## What changed

- `db/schema/agent.ts`: `agent.workspaceId` nullable; new columns `kind` (default `'agent'`), `parentAgentId`, `tokenId`, `connectionId`, `label`, `lastSeenAt`, `endedAt`, `firstWriteAt`; name unique index now partial (`where kind = 'agent'`); three session partial indexes; new table `taskAgentAssignee` with its four indexes (Ruling 20).
- `db/schema/collaboration.ts`: `activity_log_agent_status_idx` (partial).
- `db/migrations/0045_agents_view_and_sessions.sql`, `meta/0045_snapshot.json`, journal idx 45. Generated with `pnpm db:generate --name agents_view_and_sessions`. 0044 was the real latest number.
- `lib/services/actor.ts`: `ActorSession`, `Actor.session`, `Actor.tokenName`; `actorAgentId` is `session?.id ?? agent?.id`; `actorDisplayName` and `withActorSource` use the session first. Web meta is returned unchanged (same object).
- `lib/author.ts`: `authorDisplay` takes `agentParentId` / `agentParentName` and returns `via` (parent name, `"Deleted agent"` when the id has no row, else null; always null for humans).
- `lib/agent-limits.ts`: all Global Constraints constants, `isWorkLive`, `isSessionIdle`. `isWorkLive` is false when either argument is null; `isSessionIdle` is false for a null `lastSeenAt`.
- `lib/agents.ts`: every select, count, update and delete adds `eq(agent.kind, "agent")` (loadAgent, assertNameFree, listAgents, create-time cap count, updateAgent update, issueAgentToken row lock and owner update, setAgentImage, deleteAgent). Insert sets `kind: "agent"`. New `namedAgentWorkspaceId(row)` asserts the nullable workspace id where `newTokenRow` reads it.
- `lib/api-token.ts`: `tokenName: apiToken.name` added to the existing select (still one query) and set on the Actor.

## Tests (written first, watched fail: 6 files, 29 failures, then green)

- `db/migrations/agents-view-and-sessions-migration.test.ts`: the six brief tests plus journal check and a schema-nullability test.
- `lib/services/actor.test.ts`, `lib/author.test.ts`, `lib/agent-limits.test.ts` (new), `lib/agents.test.ts` (kind filter in every query, counted per function; insert kind), `lib/api-token.test.ts` (tokenName, one select).
- Existing `lib/author.test.ts` expectations gained `via: null`; nothing else in existing tests changed.

## Verification (Docker, node:26-bookworm-slim, pnpm 12.15.0)

- `pnpm test`: 161 files, 2354 tests, all pass.
- `pnpm typecheck`: clean (no output after `tsc --noEmit`).
- `pnpm exec biome check` on touched files: 11 findings, all on lines I did not touch (useImportsFirst in the vi.mock-style tests, `noIncrementDecrement`/`useUnicodeRegex` in api-token.test.ts, `actor.name ?? actor.email` in actor.ts:78). No new findings.
- Containers removed (`kanbanica-test-...` ran with `--rm`; the throwaway Postgres container was removed with `docker rm -f`). `kanbanica_node_modules` volume kept (shared).

## Migration safety on a populated database

Ran on a throwaway `postgres:16` container (16.16, same major as docker-compose.yml): applied 0000-0044 via psql, then populated 300 workspaces x 25 agents = 7,500 agents (names repeat across workspaces), 7,500 agent tokens, 1,000,000 `activity_log` rows, then applied 0045 in a single transaction (`psql -1`, like drizzle's migrator).

Evidence:
- Whole file applied with `ON_ERROR_STOP`, no error. Slowest statement: 243 ms (`activity_log_agent_status_idx` over 1M rows). The other 20 statements took under 60 ms each.
- `agent` `relfilenode` was 18778 before and after: no table rewrite, so `ADD COLUMN kind ... DEFAULT 'agent' NOT NULL` is metadata-only (PG 11+ fast default) and `DROP NOT NULL` is metadata-only.
- Existing rows untouched: md5 over id, workspace_id, owner_user_id, name, scope was identical before and after; all 7,500 rows have `kind = 'agent'` and every new column null.
- The partial unique index rebuild cannot fail on existing data: every existing row is `kind = 'agent'`, and the new key (`workspace_id, lower(name)`) is the same as the old one, which already held. It built without a duplicate error on 7,500 rows.
- After the migration: sessions with null `workspace_id` insert; two sessions and a named agent can share a name in one workspace; a second named agent `BOT 1` in the same workspace is rejected with `violates unique constraint "agent_workspace_name_unique"` (the constraint name `isNameConflict` in `lib/agents.ts` matches on is unchanged).
- Resulting indexes read back from `pg_indexes` match Ruling 20 exactly (partial predicates included).

Caveats to know:
- Between `DROP INDEX agent_workspace_name_unique` and the re-create, uniqueness is unenforced, but both run in the same transaction, so no writer sees the gap. The agent table is small (capped at 25 per workspace), so the rebuild lock is brief.
- The plain (non-CONCURRENTLY) `CREATE INDEX` on `activity_log` blocks writes to that table while it builds: about 0.25 s at 1M rows on this machine. A deployment with tens of millions of activity rows would see proportionally longer. Drizzle migrations run in a transaction, so `CONCURRENTLY` is not an option without changing the runner. The index is partial and nearly empty at 0.10.0 (agent_id is new), so it adds almost no size.
- The verification script was a throwaway file and was deleted before commit.

## Review fix: lock order and lock_timeout in 0045

Done as a follow-up commit (`fix(migrations): build the activity_log index before taking agent locks`).

- `0045_agents_view_and_sessions.sql` now starts with `SET LOCAL lock_timeout = '5s';` and then `CREATE INDEX "activity_log_agent_status_idx"`; the rest follows unchanged. The snapshot is unchanged (SQL statement order is not part of it).
- Migration test: new case asserts statement 0 is the `SET LOCAL`, the activity_log index is statement 1, and it comes before every `DROP INDEX`, `CREATE TABLE` and `ALTER TABLE "agent"` statement. The existing additive/count tests were unaffected. 9 tests pass.
- The real migrator accepts it: `pnpm exec tsx scripts/migrate.ts` (the production runner, `drizzle-orm/postgres-js/migrator`) applied all 46 migrations to an empty Postgres 16 and recorded 46 rows in `drizzle.__drizzle_migrations`; the breakpoint markers split it into ordinary statements.
- Lock order, on the populated DB (7,500 agents, 1M activity rows): inside a transaction after only the first two statements, `pg_locks` shows a single relation lock among activity_log/agent/task/workspace: `activity_log ShareLock`. No lock on agent, task or workspace is held during the build. The full file then applied with `psql -1` and left 7,500 agents, all `kind = 'agent'`.
- `SET LOCAL` ends with the transaction: a new connection afterward reports `lock_timeout = 0`. Note it applies to every statement after it in that transaction. The migrator runs all pending migrations in one transaction, so a deploy that applies several migrations at once gets the 5 s wait limit on the later ones too; 0045 is the newest, so today it is last.
- `lock_timeout` limits lock waits only, not how long the index build runs.

## Concerns / notes for the lead

- The migration test pins the SQL text of the Drizzle-generated partial-index predicates (for example `WHERE "agent"."kind" = 'session'`). A drizzle-kit upgrade that renders them differently would fail the test; the fix would be to update the regex.
- `resolveApiToken` joins `agent` by id with no `kind` filter. That is fine because tokens only point at named agents, and a missing row already rejects the token. I left it, as the brief lists only `tokenName` for that file.
- Per your instruction the commit has no Co-Authored-By or "Generated with" line.
- 0.10.0 fix waves landing in parallel may touch `lib/agents.ts`, `lib/author.ts` and `lib/services/actor.ts`; expect small merge conflicts there. The migration number is the other risk (Ruling 23): rerun `pnpm db:generate --name agents_view_and_sessions` if another migration lands first.
