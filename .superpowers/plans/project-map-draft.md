---
name: reference-project-map
description: How the pieces of Kanbanica connect, and the cleanups each kind of change brings. Read before planning or briefing.
metadata:
  type: reference
---

## Overview
Kanbanica is a self-hosted, ClickUp-style project manager: workspaces > projects ("space" in code) > lists > tasks, plus sprints, channels and an MCP server for AI agents. Next.js 16 App Router + TypeScript, Postgres via Drizzle, Better Auth sessions, pg-boss worker, SSE real-time. Shipped as one Docker image (`ghcr.io/stack256org/kanbanica`) running migrate + app + worker.

## Pieces
- `app/(app)/[workspaceId]/` - authenticated pages; `layout.tsx` loads spaces/lists/sprints for `components/workspace/workspace-shell.tsx` (sidebar, dialogs).
- `app/actions/*.ts` - server actions ("use server"); thin wrappers over `lib/services/*` where a service exists (task, comment, attachment, project/list/status).
- `app/api/**/route.ts` - REST route handlers (session first, 401); `app/api/mcp/route.ts` = MCP endpoint (token auth, rate limits, per-request server).
- `lib/mcp/server.ts` - every MCP tool (`define(...)`), `SAFE_ERRORS` message allowlist, write/create rate limits; converters `markdown-to-tiptap.ts`, `tiptap-to-markdown.ts`, `tiptap-validate.ts`.
- `lib/services/` - shared logic taking an `Actor` (`actor.ts`: `webActor`, `READ_ONLY_ERROR`): `task-service`, `comment-service`, `attachment-service`, `project-service` (read lists), `notification-service`, `cursor` (keyset paging).
- `lib/services/resource-context.ts` - resolvers (`resolveSpaceContext`, `resolveListContext`, `resolveStatusContext`, ...) + authorizers (`authorizeSpace/List/Status/...`); `task-context.ts` - `resolveTaskContext`, `allowedWorkspaces`.
- `lib/permissions.ts` - workspace role + project permission (`getSpacePermission`, `canAccessSpace`, `checkSpaceAccess`, `require*Access`).
- `lib/realtime/refresh.ts` - `refreshWorkspace(workspaceId, paths?)`: revalidate + SSE broadcast; call after every mutation.
- `lib/api-token.ts`, `lib/rate-limit-db.ts`, `lib/integration-settings.ts` (`isMcpEnabled`) - MCP auth, shared limits, platform switch.
- `lib/workspace-limits.ts` - `requireTaskCapacity` / `requireMemberCapacity` gates (first statement of the inserting transaction).
- `db/schema/*.ts` - Drizzle tables (one file per domain, exported from `index.ts`); `db/migrations/` - generated SQL (`pnpm db:generate`).
- `components/ui/` - the only allowed primitives (Dialog, Select, Popover, ...), on `floating.tsx` / `overlay.tsx`; `components/<domain>/` - app UI.
- `docs/` - feature specs (`mcp.md`, `mcp-user-guide.md`, `permission-model.md`, `trash.md`, `releasing.md`, ...); `docs/bugs/` - bug/solution pairs.
- `test/authz-mock.ts` - shared Vitest mocks for `@/lib/permissions`, `@/lib/db` (select queue + recorded writes) and `task-context`.
- `scripts/` - worker, dev DB (`pnpm db:local`), admin bootstrap, `sync-readme.mjs`, `lint-tokens.sh`.

## Flows
- Web mutation: component -> `app/actions/x.ts` (session -> `webActor`) -> `lib/services/*` (resolve row -> authorize -> write -> `refreshWorkspace`) -> SSE -> `RealtimeProvider` refresh.
- MCP call: client -> `app/api/mcp/route.ts` (switch, origin, size, token, rate limit) -> `createMcpServer(actor)` -> tool -> same service -> `SAFE_ERRORS`-filtered result.
- Statuses: owned by a list (`list_status.list_id`); new project = project + "List" + 4 default statuses; Sprint board mixes a project's list statuses.
- Release: bump `package.json` + `CHANGELOG.md` `## [X.Y.Z]` + `pnpm docs:sync` -> merge to `main` -> `ci.yml` green -> `release.yml` builds image, tags `vX.Y.Z`, creates the GitHub Release.

## Checks
- Unit tests: Vitest, node env, `**/*.test.ts` next to the code (`app/actions/*-scope.test.ts`, `lib/services/*.test.ts`, `lib/mcp/server.test.ts`); `pnpm test` (one file: `pnpm vitest run <path>`).
- Typecheck: `pnpm typecheck` (`tsc --noEmit`).
- Lint: `pnpm lint` (Biome, advisory in CI, large backlog; check touched files with `pnpm exec biome check <files>`); `pnpm lint:tokens` (retired shadcn tokens, blocking).
- Build: `pnpm build` (needs `DATABASE_URL` + `APP_SECRET` placeholders, see `.github/workflows/ci.yml`).
- CI `.github/workflows/ci.yml`: typecheck, test, build, lint (advisory); separate job applies migrations to a fresh Postgres.
- README sync: `pnpm docs:check`.
- Run all of these in Docker from the worktree root: `node:26-bookworm-slim`, `npm i -g pnpm@12.15.0`, a named volume on `/w/node_modules`.

## Cleanup duties
- New mutation: service in `lib/services/` with an `Actor`, `refreshWorkspace`, thin action wrapper, scope test; never trust client ids.
- New task-creating or seat-adding path: call the capacity gate first in its transaction.
- New MCP tool: `define(...)` with readOnly/idempotent/creates/destructive flags, `SAFE_ERRORS` entries, `server.test.ts` (tool list count, read-only refusal), `docs/mcp.md` + `docs/mcp-user-guide.md`. No bulk tools; delete/archive only when they mirror a web action exactly.
- Schema change: `pnpm db:generate`, commit the migration, add a migration test if it backfills.
- Bug fix: `docs/bugs/{date}-bug-*.md` + `{date}-solution-*.md`.
- New settings page: call its guard from `lib/page-guards.ts`; `generateMetadata` uses `lib/page-metadata.ts`.
- UI change: `components/ui/` primitives only, daisyUI tokens, `rounded-xl` surfaces / `rounded-md` controls; copy says "project".
- Release: version + changelog section + `pnpm docs:sync` in the same commit.
- Containers and worktrees: mount only the worktree; keep agent worktrees under `.claude/` (Vitest excludes it).
