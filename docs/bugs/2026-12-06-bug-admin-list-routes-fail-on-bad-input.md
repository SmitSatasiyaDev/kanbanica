# Bug: the admin list routes answered 500 for a bad page or a NUL byte in the search

## Symptom

- `GET /api/admin/workspaces?page=abc`, `/api/admin/tickets?page=abc` and `/api/admin/audit-log?page=abc` answered 500.
- The same three routes answered 500 for a search that contained a NUL byte (`?search=%00`).
- On the workspaces and tickets routes, `%` and `_` in the search text acted as wildcards, so a search for `_` matched every row.

## Where

The `GET` handlers in `app/api/admin/workspaces/route.ts`, `app/api/admin/tickets/route.ts` and `app/api/admin/audit-log/route.ts`. These were the only admin routes with a page or a search.

## Root cause

- The page came from `Math.max(1, Number.parseInt(value, 10))`. `Number.parseInt("abc")` is `NaN`, and `Math.max(1, NaN)` is `NaN`, so the offset became `NaN` and Postgres rejected the query.
- The search text went to Postgres as it was. Postgres refuses a NUL byte in text, so the query failed.
- The workspaces and tickets routes built `%${search}%` without escaping, so `%` and `_` in what the admin typed were treated as pattern characters. The audit-log wildcard pair covers the same problem on that route.
