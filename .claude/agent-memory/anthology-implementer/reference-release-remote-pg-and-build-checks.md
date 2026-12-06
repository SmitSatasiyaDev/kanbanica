---
name: 'Release checks: pg tests, db:generate and build on the remote host'
description: 'How to run the opt-in pg tests, db:generate and pnpm build for a release in one remote script, and clean up root-owned .next files'
metadata:
  type: reference
  modified: 2026-12-06
---

The remote-run helper runs one node container with no database, so run the suite with it (pipe through grep for Test Files, Tests, error TS, in sync lines). For the pg tests, write two throwaway scripts in the worktree and delete them before committing: a host script (docker network, postgres:16 with tmpfs data and a TCP pg_isready loop, then a node:26 container on that network with DATABASE_URL pointing at the postgres container name, the volume named like the helper volume) and an inner script that runs pnpm db:migrate, one vitest run per *_PG_TEST flag (list with grep over the tree; CI migrations job has the same list) with the json reporter and a node one-liner printing numPassedTests, numPendingTests and numFailedTests, then hashes db/migrations around pnpm db:generate, then pnpm build with the CI placeholder env (DATABASE_URL, APP_SECRET, NEXT_TELEMETRY_DISABLED). Sync them with a direct rsync using the helper flags (exclude node_modules, .next, .git) and run them over ssh in the background; print only result lines through grep, never tail. To wait without polling use timeout 170 tail -f on the output file piped to grep -m1; a read-based busy loop floods output. Cleanup: the build leaves root-owned .next files, so the helper --clean cannot delete the remote copy; remove it with a docker run of node:26 mounting the host kbn-work folder and rm -rf the one subfolder, then drop the volume. Why: the 0.14.0 and 0.15.0 releases both needed this, and tail truncated the pg counts once.
