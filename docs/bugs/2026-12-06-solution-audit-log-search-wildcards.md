# Solution: escape the search text before it becomes a pattern

## What changed

A new helper, `lib/like.ts`, exports `escapeLike` and `likeContains`. `escapeLike` puts a backslash before `\`, `%` and `_`, which is PostgreSQL's default LIKE escape. `likeContains(text)` returns `%<escaped text>%`. The audit log route now calls `ilike(auditLogs.action, likeContains(search))`.

## Files touched

- `lib/like.ts`
- `app/api/admin/audit-log/route.ts`
- `app/api/admin/audit-log/route.test.ts`: a non-admin gets 403. The test renders the condition the route builds with `PgDialect` and matches its pattern against sample actions with a small LIKE matcher. `%` matches only actions with a percent sign, `_` only those with an underscore, `user_c` does not match `user.created`, a backslash matches only itself, and plain `orbit.` still matches as a substring.

## Why it works

After the escape, the text can only match itself. Four of the six tests fail against the old line.

Five other files keep a private copy of the same one-line escape (`epic-service.ts`, `tag-service.ts`, `project-service.ts`, `task-dependency.ts` and `space-activity.ts`). They were left alone; new code should use `lib/like.ts`.
