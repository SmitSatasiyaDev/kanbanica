---
name: 'Verify a migration on a real 0N-1 database; new-column indexes cannot lead the file'
description: 'How to check a hand-ordered migration against a seeded previous-version database, and why a task index cannot be literally first'
metadata:
  type: project
  modified: 2026-12-05
---

To verify migration 00NN: in a throwaway postgres:16 container on its own docker network, run a tsx script that copies db/migrations to a temp dir with the last journal entry and SQL removed, migrates to N-1 with the drizzle postgres-js migrator, seeds rows, then migrates again with the real folder and asserts the data change and every new CHECK/unique index (error codes 23514/23505). The pm card model migration 0046 was checked this way. Why: mocked tests never run SQL, so CHECK, COLLATE and partial index mistakes only show on a real database. How to apply: delete the script and the container afterwards. Ordering gotcha: a plan that says a CREATE INDEX on task must come before every ALTER TABLE task cannot hold when the index is on a column the same migration adds; the ADD COLUMN statements must come first, the index second, ADD CONSTRAINT checks after, and the migration test should assert exactly that.
