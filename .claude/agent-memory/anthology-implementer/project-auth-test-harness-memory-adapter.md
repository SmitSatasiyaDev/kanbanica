---
name: 'Test real Better Auth hooks with the memory adapter and a fake counter store'
description: 'How lib/auth-sign-in-limit.test.ts and lib/auth-set-user-password.test.ts run the real auth instance without a database'
metadata:
  type: project
  modified: 2026-12-06
---

Tests that need the real Better Auth hooks or admin plugin mock better-auth/adapters/drizzle with memoryAdapter(memDb), mock @/lib/db as an empty object, and use clientIpHeaders(ip) with a fresh address per request so the per-IP limiter stays out of the way. Any test file that imports the real @/lib/auth and signs in by email must also mock @/lib/rate-limit-db (peekRateLimit and consumeRateLimits), because the per-account sign-in limit (lib/sign-in-limit.ts, 10 failures per 15 minutes, 401 only, hashed email key, fails open) reads it. Orbit Set password calls auth.api.setUserPassword server-side with next/headers; disabledPaths only blocks the HTTP router, so the call works while /api/auth/admin/set-user-password answers 404. Why: the sign-in and admin paths are decided inside Better Auth hooks that a mock of auth cannot show. How to apply: copy the harness from those two test files for any new hook or admin-plugin behavior.
