# Solution: one parser for the page and the search

## What changed

- `parseAdminListParams` (`lib/admin-list-params.ts`) reads `page` and `search` for all three routes.
  - A page must be 1 to 7 digits and at most 1,000,000. Anything else (letters, a negative number, `0`, a float, an exponent, a huge number) becomes page 1. The route never answers 400 or 500 for it.
  - The search has its control characters removed (a NUL byte included), is trimmed and is cut to 100 characters. `withoutControlCharacters` is the helper `lib/orbit/user-list-params.ts` already had, now exported.
  - The page size stays fixed at 50. The routes have no size parameter.
- The workspaces and tickets routes now match with `likeContains` (`lib/like.ts`), so `%` and `_` in the search match themselves, as the audit log route already does after its own fix.

## Files touched

- `lib/admin-list-params.ts`, `lib/admin-list-params.test.ts`
- `lib/orbit/user-list-params.ts` (exports `withoutControlCharacters`)
- `app/api/admin/workspaces/route.ts`, `app/api/admin/tickets/route.ts`, `app/api/admin/audit-log/route.ts`
- `app/api/admin/list-routes.test.ts`: each route with a page of letters, a negative number, zero, a float, an exponent and a huge number (all answer 200 with page 1), a NUL byte in the search, and `%` and `_` in the search

## Why it works

Bad input now turns into a safe default before it reaches SQL, so Postgres never sees `NaN` or a NUL byte. One parser serves all three routes, so a fourth list route has one place to get the same rules.
