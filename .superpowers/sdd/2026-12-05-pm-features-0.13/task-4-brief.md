### Task 4: Description sections and `updateTaskDescription`

**Files:**
- Create: `lib/description-sections.ts`, `lib/description-sections.test.ts`
- Create: `lib/services/task-description-service.ts`, `lib/services/task-description-service.test.ts`
- Modify: `lib/activity-descriptions.ts`, `lib/activity-descriptions.test.ts`

**Interfaces (Produces):**
```ts
// lib/description-sections.ts (pure)
export type DocNode = { type: string; attrs?: Record<string, unknown>; content?: DocNode[]; text?: string; marks?: unknown[] };
export type Doc = { type: "doc"; content: DocNode[] };
export const MAX_DESCRIPTION_JSON_LENGTH = 1_000_000;
export const DESCRIPTION_TOO_LONG_ERROR: string; export const DESCRIPTION_UNREADABLE_ERROR: string; export const SECTION_HEADING_ERROR: string;
export function normalizeHeading(raw: string): string;          // display form; "" when no text
export function headingKey(raw: string): string;                // normalizeHeading(raw).toLowerCase()
export function headingText(node: DocNode): string;
export function asDoc(stored: unknown): Doc | null;              // null/"" → empty doc; unparseable → null
export function appendBlocks(doc: Doc, blocks: DocNode[]): Doc;
export type SectionOutcome = "replaced" | "appended" | "created";
export function editSection(doc: Doc, heading: string, blocks: DocNode[], mode: "replace" | "append"):
  { doc: Doc; outcome: SectionOutcome; removed: DocNode[] };

// lib/services/task-description-service.ts
export type DescriptionEdit =
  | { kind: "append"; blocks: DocNode[] }
  | { kind: "section"; heading: string; blocks: DocNode[]; mode: "replace" | "append" };
export function updateTaskDescription(actor: Actor, taskId: string, edit: DescriptionEdit):
  Promise<{ ok: true; changed: boolean; outcome: SectionOutcome } | { error: string }>;
```
- Service order:
  1. `READ_ONLY_ERROR`.
  2. `resolveTaskContext` (`"Task not found"`).
  3. `actorRequireEditAccess`.
  4. `SECTION_HEADING_ERROR` when `headingKey` is empty.
  5. The transaction from Ruling 10. A missing row → `"Task not found"`.
  6. After the commit: attachment deletes (storage, then rows), `writeActivityLog`, mention notifications, `refreshWorkspace(ctx.workspaceId, taskRevalidatePaths(ctx), { taskId })`.
- `changed: false` (JSON-equal result) writes nothing and returns the outcome it would have had.

- [ ] **Step 1: Write the failing tests.**
  - `description-sections.test.ts`:
    - `"appendBlocks adds after the last block"`
    - `"appendBlocks replaces a lone empty paragraph"`
    - `"finds the first heading by text, any level, case-insensitive, ignoring leading #"`
    - `"a section ends at the next heading of the same or a higher level"`
    - `"a deeper heading stays inside the section"`
    - `"replace keeps the heading and returns the old body as removed"`
    - `"append adds at the end of the section"`
    - `"a missing section is added as an H2 at the end"`
    - `"a leading heading in the content with the same key is dropped"`
    - `"headings inside lists or quotes are not section starts"`
    - `"heading text joins text nodes and mention labels"`
    - `"asDoc: null is empty, an unparseable string is null"`
  - `task-description-service.test.ts`:
    - `"read-only is refused"`
    - `"view-only is refused"`
    - `"reads the task row FOR UPDATE inside one transaction and writes there"`
    - `"append writes the merged doc, snapshots the old one and logs description_updated with withActorSource"`
    - `"a replaced section's inline image no longer linked is deleted after commit, storage first"`
    - `"an image linked elsewhere in the doc is kept"`
    - `"appends delete nothing"`
    - `"an identical result writes nothing and returns changed false"`
    - `"over 1,000,000 characters is refused before any write"`
    - `"an unparseable description is refused"`
    - `"newly mentioned users get mention_description"`
    - `"refreshes the workspace"`
  - `activity-descriptions.test.ts`: the three Ruling 10 texts, plus `"updated the description"` for meta without `edit`.
- [ ] **Step 2: Run to see them fail.** Run in Docker: `pnpm vitest run lib/description-sections.test.ts lib/services/task-description-service.test.ts lib/activity-descriptions.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run.** Run in Docker: `pnpm vitest run lib && pnpm typecheck && pnpm test`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(tasks): append and section edits of task descriptions`.

**Acceptance:** partial edits never lose concurrent text and never delete an image that the result still links.

---

