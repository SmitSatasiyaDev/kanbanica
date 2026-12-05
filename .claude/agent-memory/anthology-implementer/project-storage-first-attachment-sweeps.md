---
name: 'Attachment sweeps delete rows only after storage succeeds'
description: 'deleteAttachmentFiles in lib/storage-cleanup.ts is the one helper for storage-first inline-image sweeps; test gotchas'
metadata:
  type: project
  modified: 2026-12-05
---

Inline-image sweeps (updateTask, editComment, updateTaskDescription) call deleteAttachmentFiles(rows) from lib/storage-cleanup.ts and delete only the returned ids. A NotFound code counts as removed. Why: a failed storage delete used to drop the row and orphan the object for good. How to apply: new sweeps reuse it; comment-service also has an unrelated deleteStoredFiles(keys) in attachment-service, so do not confuse them. Test gotcha: vi.clearAllMocks keeps mockRejectedValue, so reset the storage delete mock in beforeEach (task-service-write.test.ts does). Biome check: the github reporter name trips the worktree git guard, so use the default reporter and compare finding lines against git diff -U0 hunks.
