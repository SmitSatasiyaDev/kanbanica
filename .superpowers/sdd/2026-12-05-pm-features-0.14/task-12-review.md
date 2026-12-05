Spec compliance: ✅ with one wording deviation. Verdict: Approved. No Critical findings and no Important ones that need code. Everything below is Minor. I read the review package, the Task 7 and 8 reports, and the files in the Task 12 worktree. I ran nothing.

Skills used: none matched beyond the preloaded checklists.

## Spec compliance

**One deviation.** `components/workspace/github-integration-settings.tsx:1231-1232` labels the field "Payload URL". The brief says "Webhook URL".
- The mandated body copy tells the admin to "paste the Payload URL", and that is GitHub's own field name, so the label is defensible.
- This is the lead's call. I recommend accepting it.

**Everything else matches verbatim:**
- The `Switch` label, the four button labels, and the secret dialog title and body.
- The grace note, the unreadable text, the remove dialog, the General help text, and the Orbit title and description.
- The Orbit settings index card uses a shorter description, as the MCP card does.

**Behavior:**
- The "No deliveries yet" and relative-time last delivery text is present.
- The connect dialog has the `owner/name` `Input`.
- The secret dialog shows the URL and the secret, each with a copy button.
- Closing it runs `setReveal(null)`.
- The prefix field is on General, and the nav item and the 404 both follow the switch.

## Strengths

- **Guards are layered:**
  - The settings layout redirects non-admins.
  - The page calls `requireWorkspaceAdminPage` itself.
  - Every action goes through a Task 7 service that re-checks Owner/Admin for web actors only. A Member who calls an action directly gets "Forbidden" from the service.
  - The Orbit page uses `requireAdmin`, and `saveIntegrationSettingsAction` also calls it.
- **The 404 runs before any binding read.** The order is guard, then `isGithubWebhooksEnabled()`, then `notFound()`, then `listRepoBindingsAction`. A source-order test in `app/page-auth-guards.test.ts` pins it. The page title is a static `metadata` object, so no name can leak.
- **Secret handling is clean:**
  - The secret exists only in `reveal` state, set from the connect or regenerate result.
  - Escape is prevented, `onOpenChange` ignores every dismissal, and `showCloseButton={false}`. The primitive's overlay click calls `setOpen(false)`, which is a no-op here.
  - The secret is never in a URL, a log, or a toast. `router.refresh()` re-sends only the binding views, which carry no secret.
  - After close, the fields render `""` and the DOM holds nothing.
  - The audit trail is written by the Task 7 actions, repo name only.
- **Services do the writing:** regenerate, revoke, remove and auto-status all call `refreshWorkspace(ws, ["/<ws>/settings/integrations"])` in the service. The UI adds only `router.refresh()`.
- **Prefix rule matches the backend.** The client sends the raw value, or `null` when blank. The server trims, uppercases, tests `^[A-Z]{2,10}$` and returns `CARD_KEY_PREFIX_ERROR`, which is shown inline. `unchanged` uses the same normalization.
- **UI rules followed:** `components/ui/` primitives only, no `window.confirm`, `Dialog` confirm in the standard layout, `rounded-xl` and `rounded-md`, and the CLAUDE.md focus-ring recipe on custom links. The at-limit button uses `aria-disabled` so its tooltip works. No daisyUI classes were put on the overlay primitives.

## Critical

None.

## Important

None that need code. One design dead end is already documented.

- With the switch off, the page 404s, so an admin cannot remove a binding or stop accepting an old secret. The services allow both. The brief and Ruling 7 mandate the hidden page. Accept it and name those two documents as the reason.
- Fix idea: have Task 13 add a Troubleshooting line, "Turn GitHub webhooks on in Orbit to manage or remove repositories".

## Minor

1. **Unrelated memory files in the commit.** `.claude/agent-memory/anthology-ui-designer/MEMORY.md` and `reference-local-app-browser-check.md` are in `7fc7cb8`.
   - The rewrite drops useful content: the `SelectContent` mounted-while-closed quirk, the Undo toast quirk, and the private-host-name tip.
   - The main checkout already has an uncommitted change to the same `MEMORY.md`, so merging will conflict.
   - Fix: restore both files to base (`git checkout 3a6a27d -- <paths>`), amend, and let the lead merge notes.
2. **`components/workspace/github-integration-settings.tsx:773` — stale switch.** `useState(binding.autoStatus)` never syncs with new props. If another admin flips auto-status, `router.refresh()` leaves this row showing the old value.
   - Fix: key the row by `` `${binding.id}:${binding.autoStatus}` ``, or derive the value from the prop with an optimistic override.
3. **`:877` and `:829` — shared `busy` flag.** `busyId` is shared by regenerate and revoke, so the Regenerate button shows its spinner while "Stop accepting the old secret" is in flight.
   - Fix: track `busy: "regenerate" | "revoke" | null`, or put the spinner on the clicked button.
4. **`:959` — connect network error.** The `catch` after `connectRepositoryAction` shows "Network error" and does not refresh. If the response was lost after the server committed, the binding exists with a secret nobody saw, and a retry says "already connected".
   - Fix: call `router.refresh()` in the `catch` so the row appears. The admin can then Regenerate.
5. **`app/(app)/[workspaceId]/settings/layout.tsx:40-41` — sequential reads.** The `await isMcpEnabled()` and `await isGithubWebhooksEnabled()` calls inside the JSX props run one after the other, and the integration settings row is read twice per settings render.
   - Fix: `Promise.all` both before the `return`.
6. **`components/workspace/card-key-prefix-form.tsx:608` — cursor jump.** `setValue(e.target.value.toUpperCase())` moves the caret to the end when you type a lowercase letter mid-string.
   - Fix: keep the raw value in state and show capitals with the CSS `uppercase` class, or restore the selection range after the update.
7. **Optional: payload URL not visible later.** After the reveal closes, the URL is not visible anywhere, though it is not a secret and `webhookUrl` is already in `RepoBindingView`. An admin has to regenerate to see it again. This is not in the brief. If wanted, show a copyable URL row per repository.

## Cannot verify from diff

- **Rendered output:** dark and light themes, the at-limit tooltip, and the Orbit page with the switch set by `.env`. The ui-reviewer owns these.
- **Test and typecheck results:** the report's figures (typecheck, `lint:tokens`, 250 test files) are unconfirmed.
- **Task 10 key display:** the `KAN-1` display in the task detail belongs to Task 10 and is not checked here.
- **Dead-end deliveries:** whether a lost connect or regenerate response behaves as in Minor 4 depends on server-side commit timing, which I did not test.
- **Nav staleness:** the nav item can lag the switch while an admin sits inside the settings layout. This is the same as the existing `showAgents` behavior, and the page itself 404s per request.

## Verification

Read-only review of files and git objects. No notes saved (nothing new and lasting). No background tasks started.

Files:
- `~/Desktop/Projects/kanbanica/.claude/worktrees/agent-ae5225ebb9e339046/components/workspace/github-integration-settings.tsx`
- `~/Desktop/Projects/kanbanica/.claude/worktrees/agent-ae5225ebb9e339046/components/workspace/card-key-prefix-form.tsx`
- `~/Desktop/Projects/kanbanica/.claude/worktrees/agent-ae5225ebb9e339046/app/(app)/[workspaceId]/settings/integrations/page.tsx`
- `~/Desktop/Projects/kanbanica/.claude/worktrees/agent-ae5225ebb9e339046/app/(app)/[workspaceId]/settings/layout.tsx`