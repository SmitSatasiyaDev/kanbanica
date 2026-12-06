---
name: 'Workspace force delete: select order, 400/502 rules'
description: 'app/api/admin/workspaces/[id]/route.ts DELETE: five selects in a fixed order, name confirmed server-side, storage failure answers 502 and keeps the rows'
metadata:
  type: project
  modified: 2026-12-06
---

DELETE order: 404 check, server-side name check (400 when confirmName is not exactly the workspace name), creator email select, then the file selects, then storage deletes, then audit, then the workspace row, then the notice email. The selects run in this order: workspace, creator, task files (task_attachment joined to task, trashed tasks included, no deleted_at filter), channel files (left joins; where channel.workspace_id matches or file_url starts with channels/<workspaceId>/, which also finds unsent uploads whose message_id is null), agent avatar images. route.test.ts feeds a select queue in the same order and records each where and join so it can render them with PgDialect; a new select goes in queueWorkspace at the same position. Files delete in batches of 50. If any delete fails (NotFound counts as deleted) the handler answers 502 and keeps every row so a retry finds the keys; the audit row is written only after storage succeeds. Channel uploads: channel_message_attachment.message_id is nullable since migration 0048 (null = unsent upload); the upload route inserts null, sendChannelMessage links rows that are null, uploaded by the caller and keyed channels/<workspaceId>/, and the daily trash.auto-purge job sweeps unsent rows older than 24 h (lib/unsent-channel-attachments.ts). Why: the db mock returns rows by call order, and a failed file delete used to lose its key for good. How to apply: touch the handler and update queueWorkspace and the scope tests together.
