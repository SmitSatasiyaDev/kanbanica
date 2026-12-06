# Solution: remove the instance-wide outbox card from `/dashboard`

## What changed

The "Recent Email Outbox" card and its `emailOutbox` query are gone from `app/dashboard/page.tsx`. The page now reads only the viewer's own `auditLogs` rows (filtered by `actorId`), and the audit card is a single column. Admins still see the outbox in Orbit → Email (`/orbit/email`), which is behind `requireAdmin()`.

## Files touched

- `app/dashboard/page.tsx`
- `app/dashboard/page.test.ts`: the page never queries the `emailOutbox` table, and its source mentions neither `emailOutbox` nor "Email Outbox"

## Why it works

The page no longer has any query that returns other people's mail. The only reader of the outbox is the admin-only Orbit page. `/dashboard` itself is still a leftover template page that any signed-in user can open, and removing it is a separate decision.
