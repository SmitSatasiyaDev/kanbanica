**Task 5 review, `6c25612..ecc8395`**

I read the code and diff only. I ran no tests or tooling, so test status below comes from the report.

## Spec compliance

- ✅ Pages: both call `requireAdmin()`, the titles are right, and they render the right components.
- ✅ `canForceDelete`: exact match, no trim, false for an empty name. The test covers the brief's cases plus a trailing space.
- ✅ List: SWR through `orbitFetcher`, columns Name/slug, Owner link to `/orbit/users/[createdBy]`, Status badge and Created. Search and paging use the shared `OrbitPagination` with `onPageChange`.
- ✅ Detail: Projects, Tasks and Comments cards. The Members table links the name to `/orbit/users/[userId]` when a user exists.
- ✅ Force delete: standard Dialog layout, `Input`, `canForceDelete` gating the button, an error toast with `body.error ?? "Couldn't delete this workspace."`, and `router.push("/orbit/workspaces")` on success.
- ✅ L3 file deletes: task files, channel files and agent avatars all go before the workspace row. The HTML part of the notice email is escaped.
- ⚠️ Brief step 4 asked for a full `pnpm test`. It was skipped on the CI rule, which is acceptable.
- ✅ Tests: five of the new tests would fail on the old code. The task-file tests fail because the old handler never queries or deletes those files. The channel tests fail on the select order. The escape test fails because the old HTML was raw.

## Answers to the focus points

**1. Storage coverage.** Every storage write in the repo is covered.
- Found and deleted: `task_attachment` rows, joined via `task.workspace_id` with no `notDeleted()`. That includes inline images, comment files and trashed tasks. Also `channel_message_attachment` rows (via message and channel) and agent avatars.
- Not workspace-owned: user avatars are user-owned.
- Not a leftover: `workspace.logoUrl` is never written or read (grep found only an email layout prop), and the only upload paths are the four listed in finding 4.
- Still left over, by nature of a row-based sweep:
  - Files whose delete failed. Their rows are gone and their keys are not logged.
  - Uploads whose row insert failed (finding 4).
  - Uploads that land during the window between the selects and the row delete.

**2. Failure handling.** The log at `route.ts:43-45` has count, label and workspace id only, with no key and no error object. A missing file (`NotFound`) is not counted. The delete continues, which matches L3 (best-effort, like `deleteStorageForTasks`). See finding 2.

**3. Admin gate.** `getAdminSession()` is the first statement in both GET and DELETE (`route.ts:57`, `:125`). It re-reads role and banned from the user row on every call. The typed-name check is client only: the client sends `{reason}` and never the name, and the server does not check it (finding 1).

**4. Escaping.** The HTML part escapes `& < > " '` on name and reason (`route.ts:213`). The text part is raw, which is correct for plain text. The subject is a constant.

**5. Errors.** Responses are `{ error: "Forbidden" }` (403) and `{ error: "Not found" }` (404), with no internal messages. A thrown DB error becomes Next's default 500, which has no body message. See finding 5.

**6. UI.** It uses only `components/ui/` primitives, daisyUI tokens (`bg-error/10`, `text-error`, `text-base-content/60`) and the shared Dialog, with no `window.confirm`. See finding 6.

**7. Tests.** See finding 3.

## Findings

**Critical:** none.

**Important**
1. **No server-side name confirmation.**
   - `route.ts:130-132` accepts any authenticated admin `DELETE` and never checks the typed name. Only `orbit-workspace-detail.tsx:578` and `:733` enforce it.
   - Any admin script or stray fetch deletes a workspace and all its files, which is irreversible.
   - Fix: require `confirmName` in the body, compare it to `ws.name` with `canForceDelete`'s exact-match rule, and return 400 `{ error: "Type the workspace name to confirm." }` before the audit and the deletes. The client sends `confirmName`. Add a route test for the 400 and for "no storage touched".
   - The plan does not require this and legacy had the same gap, so it is not a ruling breach. Under the no-defer rule it needs a fix or a recorded reason.
2. **A failed file delete is invisible and unrecoverable.**
   - `route.ts:177-196`: failures get a count in the server log, then the rows (the only source of the keys) are deleted and the admin gets `{ ok: true }`. CLAUDE.md says orphaned files are unrecoverable.
   - Fix, either of:
     - Preferred: if `failed > 0`, return 502 `{ error: "Some files could not be deleted. Try again." }` before `db.delete(workspace)`. This is the `purgeTrashedTask` pattern, and retry is safe because a missing file counts as deleted. The UI already toasts `body.error`.
     - Otherwise: keep log-and-continue as ruled, and return `{ ok: true, filesLeft: n }` so the admin can see it.
   - The first option goes beyond the literal L3 wording. The lead should rule on it.
3. **Tests cannot prove the file selects are scoped to this workspace.**
   - The db mock in `route.test.ts:17-39` ignores `where` and joins, so a regression in `eq(task.workspaceId, id)` or `eq(channel.workspaceId, id)` would still pass.
   - That regression would delete files of other workspaces. Trashed-task inclusion is also untested.
   - Fix: render the where clause with `PgDialect` and assert that it contains the workspace id, as in the repo's existing where-clause test pattern. Or add an opt-in `*.pg.test.ts` that gates on `DATABASE_URL`.

**Minor**
4. **Unverified observation, possibly pre-existing.** `app/api/channel-attachments/route.ts:75-83` uploads the file, then inserts `messageId: "pending"`. `channel_message_attachment.message_id` has an FK to `channel_message.id` in every snapshot through 0047.
   - I found no migration that drops it, and nothing creates a message with id `pending`.
   - If the FK holds, that insert fails after the upload and leaves an orphan file at `channels/{workspaceId}/…` with no row, which no row sweep can find. If it does not hold, rows with `messageId = "pending"` are missed by the `channelMessage` inner join at `route.ts:187-190`.
   - Please check this against a real DB. If it holds, delete the stored file on insert failure, as `attachment-service.ts:191` does.
5. **Body parsing.** `route.ts:131-132` crashes on a JSON `null` body (`null.reason`) and returns a bare 500. Fix: `body?.reason`.
6. **Agent avatar sweep is inconsistent.**
   - `route.ts:203-205` builds `[storage.delete(image)]` outside an async callback, so a synchronous throw escapes `allSettled`. It also logs nothing.
   - Fix: pass the images through `deleteFilesBestEffort(images, "agent avatar(s) …")`.
   - Dialog a11y: `orbit-workspace-detail.tsx:708` uses a plain `<p>` where `DialogDescription` exists in the primitive (`dialog.tsx:260`), so the dialog has no `aria-describedby`.
7. **Unbounded concurrency.** `Promise.allSettled` over every key at once can fire thousands of parallel S3 deletes for a large workspace. Fix: batch in chunks of about 50, as `lib/trash.ts` does with `chunk`.
8. **Stale memory note.** `.claude/agent-memory/anthology-implementer/project-workspace-force-delete-route-test-order.md:9` still says four selects and "channel message attachments … are still not cleaned up". After fix round 1 there are five selects and channel files are cleaned. Update it to the new order: workspace, creator, task files, channel files, agent images.
9. **Docs task, for Task 8.** The bug pair should name channel files too, as the report says. CLAUDE.md "Trash" ("Deleting a list/project/workspace is still a hard cascade") should say workspace force delete now deletes files first.

**Verdict:** Spec-compliant and safe to merge once findings 1 and 3 are fixed and a ruling is made on 2 (the others are cheap). No Critical issue.

Skills used: none matched. Memory: I saved no notes, because the one durable candidate (finding 4) is unverified.