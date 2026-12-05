### Task 1: Notification plumbing

**Files:**
- Modify: `lib/notifications/types.ts`, `lib/notifications/types.test.ts`
- Modify: `lib/notifications/create-notification.ts`, `lib/notifications/create-notification.test.ts`
- Modify: `lib/notifications/filters.ts`
- Modify: `app/(app)/[workspaceId]/notifications/settings/page.tsx` (`TRIGGER_LABELS.waiting_on_you = "Waiting on you"`)

**Interfaces (Produces):**
- `NOTIFICATION_TRIGGERS.WAITING_ON_YOU = "waiting_on_you"`; added to `EMAIL_DEFAULT_ENABLED_TRIGGERS`.
- `CreateNotificationParams.includeActorUser?: boolean`. When true, the recipient filter keeps `actorId`; everything else is unchanged.
- The `filters.ts` entry from Ruling 6, placed after `"assigned"`.

- [ ] **Step 1: Write the failing tests.**
  - `types.test.ts`:
    - Rename `"enables email by default for exactly the 7 documented..."` to 8, keeping the same assertion.
    - Add `"waiting_on_you defaults: in-app, push and email on, sound off"`.
  - `create-notification.test.ts`:
    - `"includeActorUser keeps the actor as a recipient"`: insert values hold the actor's id.
    - `"without includeActorUser the actor is still dropped"`.
- [ ] **Step 2: Run to see them fail.** Run in Docker: `pnpm vitest run lib/notifications`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run.** Run in Docker: `pnpm vitest run lib/notifications && pnpm typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(notifications): waiting on you trigger and the actor-recipient option`.

**Acceptance:** the trigger appears in Notification settings and the Inbox filter; no other behavior changes.

---

