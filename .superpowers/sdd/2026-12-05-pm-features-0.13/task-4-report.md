# Task 4 report: description sections and updateTaskDescription

Branch `wt-13-task4`, from `feat/pm-agent-workflow`. No migration, no schema change.

## Exports for Task 6 (MCP wiring)

`lib/description-sections.ts` (pure, client-safe):
- Types: `DocNode`, `Doc`, `SectionOutcome = "replaced" | "appended" | "created"`.
- Constants: `MAX_DESCRIPTION_JSON_LENGTH = 1_000_000`, `MAX_SECTION_HEADING_LENGTH = 200`, `DESCRIPTION_TOO_LONG_ERROR`, `DESCRIPTION_UNREADABLE_ERROR`, `SECTION_HEADING_ERROR` (exact copy from the plan).
- Functions: `normalizeHeading`, `headingKey`, `headingText`, `asDoc`, `appendBlocks`, `editSection`.

`lib/services/task-description-service.ts`:
```ts
export type DescriptionEdit =
  | { kind: "append"; blocks: DocNode[] }
  | { kind: "section"; heading: string; blocks: DocNode[]; mode: "replace" | "append" };
export function updateTaskDescription(actor, taskId, edit):
  Promise<{ ok: true; changed: boolean; outcome: SectionOutcome } | { error: string }>;
```
Errors the tool must add to `SAFE_ERRORS`: `DESCRIPTION_TOO_LONG_ERROR`, `DESCRIPTION_UNREADABLE_ERROR`, `SECTION_HEADING_ERROR`, plus `"Task not found"` and `READ_ONLY_ERROR` (already known).
The service does not validate block shape: the MCP layer must run `validateTiptapDoc(..., { mode: "description" })` on the blocks first.

## Behavior notes
- Order: read-only, `resolveTaskContext`, `actorRequireEditAccess`, heading check, one transaction (select `description` and `title` FOR UPDATE with `notDeleted()`, merge, snapshot upsert, update), then attachment deletes (storage first), activity, mentions, `refreshWorkspace`.
- The heading check also refuses a normalized heading over 200 characters (the plan's error text promises 1 to 200). Task 6's zod schema can cap it too.
- A JSON-equal result is checked before the size cap, so a no-op on an already oversized document is not refused.
- The stored column holds an object (MCP) or a JSON string (web editor). `asDoc` reads both; the service always writes an object.
- Candidate inline attachments are looked up inside the transaction (only when a removed block holds inline ids the new document no longer links). Rows must be this task's, `is_inline`, and have no `comment_id`.
- Created section: appended at the end of the document, with no lone-empty-paragraph replacement (only whole-document append does that).
- Activity meta heading is the normalized heading as the caller gave it, not the document's own capitalization.

## Verification (Docker)
- Red: the three test files failed before the code existed (two with missing modules, one with 3 text failures).
- Mutation checks: dropping `.for("update")` and the "kept ids" filter made 3 service tests fail; both restored.
- `pnpm vitest run lib/description-sections.test.ts lib/services/task-description-service.test.ts lib/activity-descriptions.test.ts`: 62 passed.
- `pnpm typecheck`: clean. `pnpm lint:tokens`: clean.
- `pnpm test`: 196 files, 3364 tests passed.
- Biome: new non-test files clean. The new service test file keeps the repo's `vi.mock` then `import` layout, so it reports `useImportsFirst` as `task-service-write.test.ts` does.

## Fix round 1
1. Pinned "no-op wins over the size cap": a stored description over 1,000,000 characters plus `append` of `[]` returns `{ ok: true, changed: false, outcome: "appended" }` and writes nothing.
2. A section edit with no blocks to add on a section that does not exist is a no-op: `editSection` returns the document as it was (outcome `created`), so the service returns `{ ok: true, changed: false, outcome: "created" }` with no write, no activity row and no refresh. This also covers `append` with no blocks, and content that is only the repeated heading. Non-empty blocks on a missing section still add the H2 at the end.
3. `editSection` now also returns `heading`: the matched document heading's own text (normalized, so `## plan` finds `Plan` and logs `Plan`), or the caller's normalized heading for a created section. The service logs that value in `description_updated` meta. New field in the return type: `{ doc, outcome, removed, heading }`.
4. F7: the FOR UPDATE select already ANDs `notDeleted()` and a missing row returns `"Task not found"`. Added the test `"a task trashed after resolve is refused"` (renders the lock where clause, asserts no write, activity row, notification or refresh).
5. F20: a section created on a document that is exactly one empty paragraph now replaces that paragraph (`editSection` builds the created case with `appendBlocks`). The 200-character heading bound and the parsed-document no-op comparison are unchanged.
6. The agent-memory note `project-biome-baseline-noise` now holds only the Biome fact. The description-shape fact is in `project-description-storage-shape`.
EOF
