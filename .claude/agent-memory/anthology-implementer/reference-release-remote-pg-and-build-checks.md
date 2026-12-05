---
name: 'Release checks: pg tests, db:generate and build on the remote host'
description: 'How to run the opt-in pg tests, db:generate and pnpm build for a release, and clean up root-owned .next files'
metadata:
  type: reference
  modified: 2026-12-06
---

The remote-run helper runs one node container with no database. For pg tests after it has synced the worktree, ssh to the host and run a script in the synced folder: create a docker network, start postgres:16 on it (tmpfs data), then run the node:26 container on that network with DATABASE_URL pointing at the postgres container name. Inside: pnpm db:migrate, one vitest run per *_PG_TEST flag (list them with grep over the tree and the ci.yml migrations job) with the json reporter to confirm no skips, hash db/migrations before and after pnpm db:generate, then pnpm build with the CI placeholder env (DATABASE_URL, APP_SECRET, NEXT_TELEMETRY_DISABLED). ECONNREFUSED auth lines during the build are expected noise. Pipe output through grep for result lines, never tail: the build prints hundreds of route lines that push the pg counts out of a tail. Cleanup: the build leaves root-owned .next files, so the helper --clean cannot delete the remote copy; remove it with a docker run of node:26 mounting the host kbn-work folder and rm -rf the one subfolder. Why: the 0.14.0 release hit both the truncated counts and the failed cleanup.
