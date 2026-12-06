# Bug: a workspace force delete left its files in storage, and the notice email trusted the workspace name

## Symptom

- After an admin force deleted a workspace from Orbit, the attachment files of its tasks stayed in storage, trashed tasks included. The same went for inline images and for the files attached to channel messages. Nothing in the app could reach them any more, so they used up space until someone removed them by hand.
- The email that tells the workspace creator about the deletion put the workspace name straight into HTML. A name such as `<b>x</b>` or one with a `<script>` tag was sent as markup.
- The route did not check that the admin had confirmed the name. The dialog asked for it, but a script or a stray request could delete a workspace without it.

## Where

`DELETE /api/admin/workspaces/[id]` (`app/api/admin/workspaces/[id]/route.ts`), and its caller in `components/orbit/workspaces/orbit-workspace-detail.tsx`.

## Root cause

Deleting the `workspace` row cascades through the database to tasks and their `task_attachment` rows, and to channels, messages and `channel_message_attachment` rows. Those rows are the only place that holds a file's storage key, so once they are gone nothing can find the file. The route deleted only the agent avatar files before the workspace row. It never selected the task or channel file keys, so they were lost with their rows.

The notice email built its HTML from a template string, `<strong>${ws.name}</strong>`, with no escaping, and the same for the optional reason. The only confirmation of the typed name lived in the client.
