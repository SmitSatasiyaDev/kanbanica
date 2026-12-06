Verdict: approve with fixes. No Critical findings. The Important items below need a fix before merge, because the owner rule says to park nothing.

**Summary**
- The ticket-number SQL is correct under concurrency and has no interpolation.
- Admin routes use `getAdminSession()` first, and it re-reads role and ban from the user row. The user ticket GET filters `isInternalNote = false`. The reply email carries no body text.
- No end-user surface renders a help article body today. `/api/support/help*` returns raw JSON, and the repo has no help-center UI that renders it.
- I read files only, as instructed. The "tests fail without the change" answers come from reading the code against the old behavior.

**Spec compliance (brief items)**
- ✅ Pages call `requireAdmin()`. Metadata titles match, and the headers use the exact copy.
- ✅ Files and interfaces: `TICKET_STATUSES`, `ticketStatusLabel` and `ticketMessageTone`. Tone gives `note` over `admin`, and the test covers it.
- ✅ Tabs (All / Open / In progress / Closed), subject link, and submitter link in the list. `userEmail` is null for a deleted user, so the list shows a plain id.
- ✅ Tones use daisyUI tokens: `bg-warning/10`, `bg-info/10` with the indent, `bg-base-200/30`.
- ✅ Internal-note `Checkbox` with `Label` and the exact copy. Reply button text is Reply / Add note / Sending…. Native inputs: none.
- ✅ Help center: create/edit Dialog, publish `Switch`, delete Dialog with the exact copy, TrashIcon circle, and Cancel plus destructive buttons side by side. There is no `window.confirm`.
- ✅ Every mutating call goes through `sendJson` (`res.ok` check, then a toast with `body.error`). Every read goes through `orbitFetcher`, with `OrbitLoadError` on failure.
- ✅ Parity with legacy (`v0.14.0`) for both ticket pages, with one exception under Important 2.
- ❌ Bug Fix Documentation is not met. See Important 1.

**Findings**

*Important*
1. Missing bug pair (`CLAUDE.md` "Bug Fix Documentation").
   - The first-ticket 500 is a real bug fixed in `lib/support/tickets.ts:19-23`. The diff has no `docs/bugs/2026-12-06-{bug,solution}-first-support-ticket-fails-on-fresh-database.md`.
   - The plan gives Task 8 exactly four bug files, so this pair is not covered by it.
   - Fix: add the pair, either in this task or by adding it to Task 8's list.
   - Also stale: `.claude/agent-memory/anthology-ui-designer/reference-orbit-browser-check-quirks.md` still tells future runs to hand-insert the sequence row. Re-save it without that step.
2. Subject clamp regression: `components/orbit/orbit-page-header.tsx:19-24` with `components/orbit/support/orbit-ticket-detail.tsx:984-988`.
   - A subject can be 200 characters. At 390 px the header clamps to about 56 characters.
   - The full text exists only in a `title=` tooltip, which touch and keyboard users never see. Legacy showed it whole. Nothing else on the detail page shows the full subject.
   - Fix: in `orbit-ticket-detail.tsx`, add a visible `<p className="whitespace-pre-wrap break-words text-sm">{ticket.subject}</p>` under the header. Alternatively, give `OrbitPageHeader` a `clamp` prop and skip it on the detail page.
3. Help article PATCH is unvalidated: `app/api/admin/support/help/[id]/route.ts:26-40`, `lib/support/help-articles.ts:109-145`.
   - POST now rejects non-boolean `isPublished`, but PATCH only copies keys.
   - `isPublished: "true"` (a string) is stored as published by Postgres. The service's strict `=== true` check skips `publishedAt`, so the article is published with a null publish time.
   - `title: ""`, `category: ""` and `slug: ""` are accepted, and `body: null` throws a 500.
   - Fix: apply the POST rules to each present key. `isPublished` must be a boolean. `title`, `category` and `slug` must be non-empty trimmed strings, and `body` must be non-empty. Reuse one validator for POST and PATCH.
4. No length limits on help articles (POST at `route.ts:47-58`, PATCH as above). Title, slug, category and body are unbounded. Only the framework body limit applies.
   - Fix: cap title at 200, slug at 100, category at 100 and body at 100,000 characters, and return 400 `{ error }`.

*Minor*
5. `app/api/admin/tickets/[id]/messages/route.ts:18-21,47`:
   - `await req.json()` is unguarded, so malformed JSON gives a bare 500 instead of `{ error }`. The same goes for `status/route.ts:17` and `assign/route.ts:17`.
   - `messageBody?.trim()` throws on a non-string body.
   - `isInternalNote` is never checked to be a boolean. JS truthiness picks the email and status branch, while Postgres parses the stored value.
   - A string `"0"` or `"false"` is truthy in JS, so no email is sent, but it is stored as a public reply. No path turns a note into a public message, and the UI sends booleans. It is still sloppy.
   - Fix: wrap the parse in try/catch with 400 `Invalid JSON`. Require `typeof body === "string"` and `typeof isInternalNote === "boolean"`, with a length cap (for example 10,000).
6. `assign/route.ts:18-37`: `adminId` has no type check and no check that it is an existing admin. Nothing in the UI calls this route. Fix: require a string, then look up the user and check the admin role.
7. `lib/support/help-articles.ts:31`: a non-ASCII title slugifies to `""` and is stored as an empty slug. The next such article gets 409. There is also a check-then-insert race on the unique slug, which would 500. Fix: fall back to `article-${id}` when the slug is empty, and map the unique violation to 409.
8. `components/orbit/support/orbit-help-center.tsx:85,100,373`: the label says "plain text or JSON", but the body is always sent as a string. Saving an edit of an object-bodied article silently turns it into a JSON-string article. Fix: parse a body that starts with `{` or `[` before sending, or fix the label.
9. `lib/support/tickets.ts:42-57` (pre-existing, comment says "Atomic"): the open-ticket count runs before the sequence lock, so two concurrent creates by one user can pass at 4 open tickets. Fix: call `nextTicketNumber(tx)` before the count. The upsert already serializes creates, and a rolled-back transaction leaves no sequence gap.
10. Tests:
    - `components/orbit/orbit-page-header.test.ts` only greps class names. A render or class-merge check would be sturdier.
    - `send-json.ts` has no test. Cover a non-OK reply with and without `error`, a non-JSON reply, and a network failure.
    - The sequence test proves the SQL text, not concurrency. The real-Postgres check was manual. Optionally add an opt-in `*.pg.test.ts` that requires `DATABASE_URL`.
11. `components/orbit/support/orbit-ticket-detail.tsx`: the fetch URLs use the raw `id` from the route. Use `encodeURIComponent(id)` so a crafted `%2F` id cannot reach other `/api/admin/*` paths.
12. Pre-existing, noting only: the user ticket GET returns `authorId` of admin messages and `assignedTo` (`app/api/support/tickets/[id]/route.ts:20-45`). The `isAdmin` flag is enough. User POST `/api/support/tickets` casts the body to `Record<string, string>`, so a numeric `subject` passes the length checks.

**Focus answers**
- Ticket number SQL: `INSERT … (id, value) VALUES (1, 1) ON CONFLICT (id) DO UPDATE SET value = support_ticket_sequence.value + 1 RETURNING value AS "nextNum"` is atomic. `id` is the primary key, so the conflict target is valid. In a concurrent first insert, the second transaction waits for the first, then bumps. A rollback leaves no gap. It is a static `sql` template with no parameters, so there is no injection. `ticketNumber` is also unique, so a duplicate would fail loudly.
- Help article safety: no end-user renderer exists, so there is no XSS today. The body is stored unsanitized as JSON, which is fine for now. Any future help reader must render it as text or sanitize it. Add that line to the docs task.
- Internal note: it never reaches the requester. The user GET filters it. The email fires only on `!isInternalNote`, and the template carries only the ticket number, subject and email.
- Admin gate: all admin routes use `getAdminSession()` first, with the live role and ban re-read. Error bodies are fixed strings. Unhandled parse errors give a bare 500, which exposes no internal text (see item 5).
- Tests fail without the change:
  - Sequence test: yes. It asserts `INSERT … ON CONFLICT`.
  - Help route test: the pass-through, draft and 400 cases fail on the old route. The 403 case would pass anyway.
  - `createHelpArticle` test: yes. The old code hard-coded `false` and had no `publishedAt`.
  - Header test: yes, but it is a string grep.

**Changes:** none.

**Verification:** read the diff, the worktree files, and `v0.14.0` legacy pages. I ran no tests, per the instruction. I did not check the report's claims about the 49-test run or the Postgres run.

**Open questions:** none.

**Worth remembering:**
- Map line for the lead: `components/orbit/support/` holds the Orbit tickets list, ticket detail and help center, with `ticket-status.ts` and `send-json.ts`, on the unchanged `/api/admin/tickets/**` and `/api/admin/support/help/**` routes.
- Update the stale UI-designer note about the sequence row (Important 1).

Skills used: none matched.

Files:
- `~/Desktop/Projects/kanbanica/.claude/worktrees/agent-aff60a459103704c9/lib/support/tickets.ts`
- `~/Desktop/Projects/kanbanica/.claude/worktrees/agent-aff60a459103704c9/lib/support/help-articles.ts`
- `~/Desktop/Projects/kanbanica/.claude/worktrees/agent-aff60a459103704c9/app/api/admin/support/help/[id]/route.ts`
- `~/Desktop/Projects/kanbanica/.claude/worktrees/agent-aff60a459103704c9/app/api/admin/tickets/[id]/messages/route.ts`
- `~/Desktop/Projects/kanbanica/.claude/worktrees/agent-aff60a459103704c9/components/orbit/orbit-page-header.tsx`
- `~/Desktop/Projects/kanbanica/.claude/worktrees/agent-aff60a459103704c9/components/orbit/support/orbit-ticket-detail.tsx`