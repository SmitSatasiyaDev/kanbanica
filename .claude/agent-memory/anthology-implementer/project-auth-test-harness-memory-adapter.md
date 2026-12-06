---
name: 'Test real Better Auth hooks with the memory adapter and a fake counter store'
description: 'How lib/auth-sign-in-limit.test.ts and lib/auth-set-user-password.test.ts run the real auth instance without a database'
metadata:
  type: project
  modified: 2026-12-06
---

Tests that need the real Better Auth hooks or admin plugin mock better-auth/adapters/drizzle with memoryAdapter(memDb), mock @/lib/db as an empty object, and use clientIpHeaders(ip) with a fresh address per request. Any test file that imports the real @/lib/auth and signs in by email must also mock @/lib/rate-limit-db with consumeRateLimits and refundRateLimit, because the sign-in limit (lib/sign-in-limit.ts) reserves a slot BEFORE the password check and refunds it unless the result is a 401: two hashed keys, account+IP 10 and account 100 per 15 minutes, fail-open. lib/auth-sign-in-limit.test.ts uses a fake counter store (upsert and refund with no await in the middle) and sets context.rateLimit.enabled = false in beforeAll so Better Auth own per-IP limiter does not answer first in burst tests. The real SQL is checked in lib/rate-limit-db.pg.test.ts (RATE_LIMIT_PG_TEST=1): a multi-row upsert locks rows in VALUES order, so counters are always touched in key order and the refund is one UPDATE per key, or concurrent reserve and refund calls deadlock. Orbit Set password calls auth.api.setUserPassword server-side with next/headers; disabledPaths only blocks the HTTP router. Why: the sign-in and admin paths are decided inside Better Auth hooks that a mock of auth cannot show, and a fake counter store cannot show lock-order deadlocks. How to apply: copy the harness from those test files for any new hook or admin-plugin behavior, and run the pg test for any new multi-row counter SQL.
