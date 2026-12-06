# Bug: an owner's "Delete forever" kept every row and file

## Symptom

A workspace owner who chose "Delete forever" was told "All data will be permanently deleted. There is no recovery." The workspace disappeared from the app, but all its rows, files and members' personal data stayed in the database and in storage. In Orbit the workspace sat in the list with the status `DELETING` until an admin force deleted it.

## Where

`deleteWorkspace` in `app/actions/workspace.ts`.

## Root cause

`deleteWorkspace` set `workspace.status = 'DELETING'` and stopped. Nothing else in the code, no job and no action, acts on that status, so no path ever turned `DELETING` into a delete. The only hard delete was the admin force delete, and that one left the files in storage too (see the force delete pair).
