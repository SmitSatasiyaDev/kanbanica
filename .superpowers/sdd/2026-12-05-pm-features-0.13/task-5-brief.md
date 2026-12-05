### Task 5: Comment markers and the `editComment` service

**Files:**
- Modify: `lib/author.ts`, `lib/author.test.ts` (create if missing)
- Modify: `lib/services/task-context.ts` (`resolveCommentContext` select adds `agentId`, `body`; `CommentContext` gains them), `lib/services/task-context.test.ts`
- Modify: `lib/services/comment-service.ts`, `lib/services/comment-service.test.ts`
- Modify: `app/actions/comment.ts` (`editComment` becomes a wrapper); create `app/actions/comment-edit.test.ts`

**Interfaces (Produces):**
```ts
// lib/author.ts
export type CommentMarkers = { isMe: boolean; isOwner: boolean; sameOwner: boolean };
export function commentMarkers(comment: { authorId: string; agentId: string | null },
  viewer: { userId: string; agentId: string | null }): CommentMarkers; // Ruling 3

// comment-service.ts
export const COMMENT_NOT_FOUND_ERROR = "Comment not found";
export const COMMENT_EDIT_OWN_ERROR = "You can only edit your own comments";
export function editComment(actor: Actor, commentId: string, body: unknown, opts?: { keepImages?: boolean }):
  Promise<{ ok: true; changed: boolean; taskId: string; workspaceId: string } | CommentServiceError>;
```
- Order:
  1. `READ_ONLY_ERROR`.
  2. `resolveCommentContext(commentId, actor)`; null or `isDeleted` → `COMMENT_NOT_FOUND_ERROR`.
  3. `actorCanAccessSpace`, else `"Unauthorized"`.
  4. Author rule (Ruling 4) → `COMMENT_EDIT_OWN_ERROR`.
  5. `keepImages` merge.
  6. Equal body → `changed: false`.
  7. Then today's web sequence verbatim: update, link new inline images, delete orphaned inline images (storage first), then the `mention_comment` diff, then `revalidateTask`.
- Web wrapper: session → `webActor`; it returns `{ ok: true }` or `{ error }`, with the same signature as today.

- [ ] **Step 1: Write the failing tests.**
  - `author.test.ts`:
    - `"an agent's own comment is isMe only"`
    - `"the owner's human comment is isOwner for an agent viewer"`
    - `"a sibling session's comment is sameOwner"`
    - `"another person's comment has all three false"`
    - `"a viewer without agent identity: own human comment isMe, own agent comments sameOwner"`
  - `task-context.test.ts`: `"resolveCommentContext returns agentId and body from the same select"`.
  - `comment-service.test.ts`:
    - `"MCP session can edit its own comment"`
    - `"MCP session can't edit the owner's comment or a sibling session's"`
    - `"web person can still edit comments their agent wrote"`
    - `"a deleted comment reads Comment not found"`
    - `"an invisible task reads Unauthorized"`
    - `"read-only is refused"`
    - `"keepImages carries the old noteImage and noteFile nodes"`
    - `"the same body: changed false, no write"`
    - `"newly mentioned users get mention_comment; existing mentions don't"`
    - `"orphaned inline images are deleted storage first"`
    - `"refreshes the task"`
  - `comment-edit.test.ts`:
    - `"Unauthorized without a session"`
    - `"passes the web actor and body to the service"`
- [ ] **Step 2: Run to see them fail.** Run in Docker: `pnpm vitest run lib/author.test.ts lib/services/task-context.test.ts lib/services/comment-service.test.ts app/actions/comment-edit.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run.** Run in Docker: `pnpm vitest run lib app/actions && pnpm typecheck && pnpm test`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(comments): identity markers and a shared edit service`.

**Acceptance:** one rule decides "my comment" for MCP; web editing behaves as before, plus mention notices.

---

