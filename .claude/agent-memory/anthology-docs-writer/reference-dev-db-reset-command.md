---
name: 'Dev database reset command is pnpm db:reset'
description: 'Docs for edited-in-place migrations tell people to run pnpm db:reset, not pnpm db:local'
metadata:
  type: reference
  modified: 2026-12-05
---

package.json: db:reset runs db/reset.ts (drops the public and drizzle schemas, then migrates), db:local only starts the bundled dev database. The 0045 and 0046 upgrade notes in CHANGELOG.md and docs/ use pnpm db:reset. Why: a lead brief once said "pnpm db:local reset"; the code wins. How to apply: when a migration was edited after a pre-release draft ran, document pnpm db:reset and warn that it deletes local data.
