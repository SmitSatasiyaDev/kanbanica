# While you were away: Kanbanica 0.12.0, 0.13.0, 0.14.0

All three are released, deployed on the server (now 0.14.0), and reported to anthology-84. Cards #87, #88 and #89 are Done. Every review finding was fixed in its own release; nothing was deferred. The database was backed up before each upgrade.

| Release | What it adds | Migration |
|---|---|---|
| 0.12.0 | Card types, refs, task links and dependencies, external links (PRs, branches), status roles, "Full workflow" template, tags over MCP, `list_tasks` | 0046 |
| 0.13.0 | Waiting-on-you queue, `whoami`, comment editing, section edits of descriptions, quiet create (`notify: false`), comment-file cleanup | none |
| 0.14.0 | Epics, card templates (with Enforce), GitHub webhooks, card key prefix, token scopes, 6 new MCP tools (49 total) | 0047 |

## Decisions that change what you see (worth a look)

Each is a call I made without you; the cost is what you lose if it is wrong. Every one is reversible.

**Product calls**
- GitHub: any PR that names a card key moves the card, including PRs from outside contributors on a public repo (no author check). Cost: an outsider's PR can move a card to In Review.
- GitHub: with the webhook switch off in Orbit, the workspace Integrations page is hidden, so repositories can only be managed or removed after turning it back on.
- GitHub: a PR that goes from closed to open without a "reopened" event is ignored.
- Card templates also apply to subtasks. The create dialog got a subtask mode, and a quick subtask refused by an enforced template opens it with the title filled in.
- Sprint "mark all done" and `complete_task` pick the "done" status, else the first closed one. On a list with no "done" role whose first closed status is Cancelled, that is Cancelled. (GitHub merges never pick Cancelled.)
- A reopened card on the Board goes to Todo, not Plans.
- Imported CSV rows with an unknown type import as tasks with a warning instead of failing.
- New workspaces' first list uses the template's status colors.

**Privacy and visibility**
- Activity rows hide titles of tasks in projects you can't open ("another task"), and project activity search never matches link, dependency or duplicate titles, even inside the same project.
- Epic progress shows only what the viewer can open, plus "+N in projects you can't open", so you and a teammate may see different totals.
- A deleted comment's file can still be fetched by someone who saved its link (unguessable key) until the task is permanently deleted. A daily job retries the file deletions.

**UI**
- The ref chip hides on rows narrower than 28rem (shown in the task panel and page).
- Board cards put the epic chip on its own line.
- Sprint list rows don't show type, ref or link icons.
- Closed sprint tag pills keep their tag color.
- On phones the Epic field in the create dialog is 28 px tall (above the 24 px minimum).
- Form-control borders were darkened app-wide to meet 3:1 contrast.

**Engineering**
- Two task indexes were left out (they would slow every task update). Workspace-wide `list_tasks` may be slower on very large instances.
- Creating missing tags over MCP counts against the create rate limit.
- Re-saving the same custom field value on the web still writes an activity row (MCP doesn't).
- Migration 0047 briefly locks the `task` table; DEPLOYMENT.md says to run it with the app stopped (done on the server).

Full rulings with reasons: the three `progress.md` ledgers under `.superpowers/sdd/2026-12-05-pm-features*/`.

## Still open
- The live check of MCP sessions waits for you to reconnect /mcp. anthology-84 will then adopt the new tools on its board skill (card #93).
