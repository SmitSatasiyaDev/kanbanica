# Bug: `%` and `_` in the audit log search acted as wildcards

## Symptom

Searching the admin audit log for `_` returned every entry, because the underscore matched any character. A search for `user_c` also matched `user.created`. A search for `%` matched everything.

## Where

`GET /api/admin/audit-log` (`app/api/admin/audit-log/route.ts`), the route behind Orbit → Audit log.

## Root cause

The route built its pattern as `` `%${search}%` `` and passed it to `ilike(auditLogs.action, ...)`. The text went into the pattern as typed, so the characters LIKE treats as wildcards (`%` and `_`) kept that meaning. The value was bound as a parameter, so this was never an injection problem. It was only a wrong match.
