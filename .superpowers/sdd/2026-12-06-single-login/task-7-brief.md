### Task 7: Support: tickets, ticket detail, help center (mechanical port)

**Model:** sonnet

**Files:**
- Create:
  - `app/(orbit)/orbit/tickets/page.tsx` (`metadata` "Support tickets"), `app/(orbit)/orbit/tickets/[id]/page.tsx` ("Ticket"), `app/(orbit)/orbit/help-center/page.tsx` ("Help center"). Each calls `requireAdmin()` and renders its client component.
  - `components/orbit/support/orbit-tickets-list.tsx`, `orbit-ticket-detail.tsx`, `orbit-help-center.tsx`, `ticket-status.ts` + `ticket-status.test.ts`.
- Sources: `git show 'v0.14.0:app/admin/(protected)/tickets/page.tsx'`, `'…/tickets/[id]/page.tsx'`, `'…/help-center/page.tsx'`. The API routes stay as they are.

**Interfaces:**
- Consumes: Task 2 pieces, `useDebouncedSearch`, `SearchInput`, `Tabs`/`TabsList`/`TabsTrigger`, `Checkbox`, `Select`, `Switch`, `Textarea`, `Dialog`.
- Produces:
  - `TICKET_STATUSES = ["OPEN", "IN_PROGRESS", "CLOSED"] as const`
  - `ticketStatusLabel(s: string): string` ("Open", "In progress", "Closed"; an unknown value is returned as given)
  - `ticketMessageTone(m: { isAdmin: boolean; isInternalNote: boolean }): "note" | "admin" | "user"`

- [ ] **Step 1: Write the failing test** `ticket-status.test.ts`: the labels; `ticketMessageTone` gives `note` over `admin` when both are true.
- [ ] **Step 2: Run it to see it fail.** Run in Docker: `pnpm vitest run components/orbit/support`. Expected: FAIL.
- [ ] **Step 3: Port.**
  - Status tabs use `Tabs` (All / Open / In progress / Closed). Ticket subject links to `/orbit/tickets/[id]`. The submitter links to `/orbit/users/[userId]`.
  - Message tones:
    - `note`: `bg-warning/10 border-warning/30` with Badge "Internal note".
    - `admin`: `bg-info/10 border-info/30`, indented.
    - `user`: `bg-base-200/30`.
  - The internal-note toggle is the `Checkbox` primitive with a `Label`: "Internal note (not visible to the user)".
  - Reply button: "Reply" / "Add note" / "Sending…".
  - Help center: keep the create/edit Dialog, the publish `Switch` and the delete confirm (standard Dialog layout: "Delete this article?" / "It disappears from the help center at once." / "Delete article").
  - Every fetch goes through `orbitFetcher` or checks `res.ok` and shows `body.error` in a toast.
- [ ] **Step 4: Run the tests to see them pass.** Run in Docker: `pnpm vitest run components/orbit/support && pnpm typecheck && pnpm lint:tokens && pnpm test`. Expected: PASS.
- [ ] **Step 5: Manual check:**
  - Create a ticket as a user (`/api/support/tickets`).
  - In Orbit: filter, open, reply, add an internal note, change the status.
  - Create, publish, edit and delete a help article.
  - Mobile, dark mode.
- [ ] **Step 6: Commit** `feat(orbit): support tickets and help center`.

**Acceptance:** Parity with the legacy support pages, with no native inputs.

---

