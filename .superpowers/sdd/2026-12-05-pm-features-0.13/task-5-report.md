# Task 5 report: comment markers and the `editComment` service

Branch `wt-13-task5` (from `feat/pm-agent-workflow`). No migration.

## Interfaces for Task 6 (MCP wiring)

```ts
// lib/author.ts (pure, client-safe)
export type CommentMarkers = { isMe: boolean; isOwner: boolean; sameOwner: boolean };
export function commentMarkers(
  comment: { authorId: string; agentId: string | null },
  viewer: { userId: string; agentId: string | null }
): CommentMarkers; // Ruling 3. Viewer agentId = actorAgentId(actor) ?? null.

// lib/services/comment-service.ts
export const COMMENT_NOT_FOUND_ERROR = "Comment not found";
export const COMMENT_EDIT_OWN_ERROR = "You can only edit your own comments";
export type EditCommentResult =
  | { ok: true; changed: boolean; taskId: string; workspaceId: string }
  | { error: string };
export function editComment(
  actor: Actor, commentId: string, body: unknown, opts?: { keepImages?: boolean }
): Promise<EditCommentResult>;

// lib/services/task-context.ts
CommentContext gains `agentId: string | null` and `body: unknown`
(same single select in resolveCommentContext, no new query).
```

Task 6 must map `COMMENT_EDIT_OWN_ERROR` to the MCP text
`"You can only edit your own comments: those with author.isMe true in get_task."`
and add `COMMENT_NOT_FOUND_ERROR` / `"Unauthorized"` to `SAFE_ERRORS` as needed.

## Behavior

- Order: read-only, `resolveCommentContext(commentId, actor)` (missing or `isDeleted` -> `Comment not found`), `actorCanAccessSpace` (else `Unauthorized`), author rule, `keepImages` merge, equal-body short circuit, update, link new inline images, delete orphaned inline images (storage first), `mention_comment` diff, `revalidateTask`.
- Author rule: web actor = `ctx.authorId === actor.userId` (so a person still edits their agents' comments); any other actor = `commentMarkers(...).isMe`.
- Equal body compares with sorted keys (jsonb returns keys in another order), so a no-op edit really is `changed: false`.
- `keepImages` skips an old node whose attachment id the new body already holds, so an agent that repeats the image does not get it twice.
- Only mentions absent from the old body are notified, for web and MCP.
- Web wrapper `editComment` in `app/actions/comment.ts` keeps its signature; returns `{ ok: true }` or `{ error }`. Web select order is unchanged (`resolveCommentContext`, then the orphan select).

## Deviation to check

The "link new inline images" update now also filters `taskAttachment.taskId = <comment's task>`. The old web code did not. It only narrows which unlinked rows can be claimed; now that MCP callers reach this code, an attachment id from another task can't be linked into this comment. `createComment` already scopes the same way.

## Verification (Docker, local)

- Red first: the four new/changed test files failed (27 failures) before the code.
- After: `pnpm vitest run lib/author.test.ts lib/services/task-context.test.ts lib/services/comment-service.test.ts app/actions/comment-edit.test.ts` -> 101 passed.
- `pnpm typecheck` clean, `pnpm lint:tokens` clean, `pnpm test` 195 files / 3347 tests passed.
- Biome on touched files: formatted; the remaining findings are pre-existing (`useImportType` / `useImportsFirst` in test and service imports, `noIncrementDecrement` and `noParametersOnlyUsedInRecursion` in code this task did not touch). The one finding on new code is `useImportsFirst` in `app/actions/comment-edit.test.ts` (imports after `vi.mock`), the same pattern every existing action test uses.
