---
name: 'Workspace force delete: select order in route.test.ts'
description: 'app/api/admin/workspaces/[id]/route.ts DELETE reads workspace, owner, task files, agent images in that order; the test queue mirrors it'
metadata:
  type: project
  modified: 2026-12-06
---

The DELETE handler runs four selects in a fixed order: workspace, creator email, task_attachment files joined to task (attachments and inline images, trashed tasks included), then agent avatar images. route.test.ts feeds a select queue in the same order, so a new select must be added to queueWorkspace at the same position. Task files are deleted best-effort (a failure is logged by count and does not stop the delete), then agent images, then the workspace row. The notice email escapes name and reason in html only. Channel message attachments (channel_message_attachment.file_url) are still not cleaned up on force delete. Why: the db mock returns rows by call order, so an out-of-order select silently feeds the wrong rows. How to apply: touch the handler and update queueWorkspace together.
