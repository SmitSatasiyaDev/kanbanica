# Kanbanica — Claude Code Context

## What this project is

Kanbanica is a project management SaaS (ClickUp-style). Teams use it to organize work in Workspaces, Projects, Lists, Sprints, and Tasks.

Product specs live in `docs/` where they exist; this file is the main reference. Read the relevant doc, if there is one, before implementing a feature.

---

## Tech Stack

| Layer | Choice |
|-------|--------|
| Framework | Next.js 16 (App Router) |
| Language | TypeScript |
| Database | PostgreSQL |
| ORM | Drizzle ORM |
| Auth | Better Auth (with Admin Plugin) |
| Styling | Tailwind CSS v4 |
| UI Components | DaisyUI + hand-rolled primitives in `components/ui/`, positioned by a shared Floating UI-based overlay system |
| Rich Text | Tiptap |
| Emoji Picker | emoji-mart (`@emoji-mart/react` + `@emoji-mart/data`) |
| State | SWR (server) + React state/context (client) |
| Real-time | SSE via `lib/sse-clients.ts` — notifications + live `data_changed` broadcasts (`refreshWorkspace`) |
| File Storage | files-sdk (local `fs` adapter in dev → S3/R2/GCS in prod) |
| Background Jobs | pg-boss |
| Email | Nodemailer (SMTP) |

---

## Project Structure

```
app/                       ← Next.js App Router
├── (auth)/                ← sign-in, onboarding (unauthenticated layout)
├── (app)/                 ← main app (authenticated layout)
│   └── [workspaceId]/     ← workspace-scoped routes
├── (orbit)/               ← platform admin panel (canonical — session-based)
├── actions/               ← server actions (primary location — most mutations live here)
├── api/                   ← API route handlers
└── admin/                 ← platform admin panel (legacy — password-based login)
components/
├── ui/                    ← UI primitives (DaisyUI + hand-rolled, see "UI Components" below)
└── common/                ← shared app components
config/                    ← platform config (branding, dev-database settings)
db/
├── schema/                ← Drizzle table definitions (one file per domain)
└── migrations/            ← generated SQL migrations
docs/                      ← feature specs, credential guides, architecture notes
hooks/                     ← custom React hooks
lib/
├── db.ts                  ← Drizzle client singleton
├── auth.ts                ← Better Auth server instance
└── utils.ts               ← shared utilities
public/                    ← static assets served at "/"
scripts/                   ← CLI scripts (migrations, admin bootstrap, local dev DB)
server/                    ← pinned-task / list-pin server actions (see app/actions/ for the primary location)
tasks/                     ← ad-hoc agent/dev planning notes — not app code
uploads/                   ← local file storage (STORAGE_DRIVER=local only), gitignored
```

---

## Key Decisions & Conventions

### UI Components
- **Always use the primitives in `components/ui/`** — never hand-roll a one-off dialog, dropdown, select, or input for a feature.
- **Tokens are daisyUI-native.** Style against `bg-base-100/200/300`, `text-base-content` (+ `/60` opacity for muted text), `bg-elevated` (custom — cards/popovers/modals), `bg-primary`/`text-primary-content`, `bg-error`/`text-error-content`, `bg-success`/`bg-warning`/`bg-info` (+ `-content`), `border-base-300`, `ring-ring`. The pre-migration shadcn-style names (`bg-background`, `text-foreground`, `bg-muted`, `border-border`, `bg-card`, `bg-popover`, `text-muted-foreground`, `bg-destructive`, `text-accent-foreground`, plain `bg-accent` as a neutral highlight, etc.) are retired — most no longer resolve to a real color. `pnpm lint:tokens` (`scripts/lint-tokens.sh`) fails the build if one reappears outside `components/ui/`. `bg-secondary`/`text-secondary-foreground` are the one deliberate exception, still on the old pale-neutral token — check current status before adding new usages.
- Primitives use DaisyUI classes **only where they're a genuine structural fit** for the primitive's markup/behavior (`btn`, `card`, `input`, `select`, `badge`, `alert`, `tabs`, `table`, `progress`, `avatar`, `textarea`, `checkbox`/`radio`/`toggle` where backed by a real `<input>`). Where daisyUI's component class assumes different markup or an interaction model this app's primitive can't use — the floating-ui-based overlays (Dialog, Popover, DropdownMenu, Select, Tooltip, Sheet, AlertDialog) and the button-driven Switch/Checkbox — the primitive stays on its existing custom markup/behavior and only the **tokens** move to daisyUI's vocabulary, not the component class. Don't "finish the job" by swapping these to daisyUI's native `<dialog>`/checkbox-hack/`:checked`-driven mechanisms — that was a deliberate call, not an oversight.
- Every floating/overlay primitive shares one system: `components/ui/floating.tsx` (Floating UI-based portal, positioning, presence/exit-animation, dismiss-on-outside-click/Escape via the `overlayLayers` registry in `components/ui/overlay-stack.ts`) and `components/ui/overlay.tsx` (focus trap, scroll lock, return-focus). Reuse these hooks (`useFloatingPosition`, `useDismiss`, `usePresence`) for any new overlay — don't reimplement positioning or dismissal. These files have zero daisyUI/styling coupling and were untouched by the token migration.
- There is no CLI to generate a new primitive — add one by hand to `components/ui/`, following the pattern of the closest existing one.
- Custom components are only acceptable for app-specific composite UI that has no primitive equivalent.

### Emoji Picker
- **Library:** emoji-mart (`@emoji-mart/react` + `@emoji-mart/data`) — used because there's no built-in emoji-picker primitive.
- **Where it's used:** `components/task/task-activity-feed.tsx` — inserting emoji into the Tiptap comment composer and choosing comment reaction emoji.
- **Pattern:** dynamically import the picker (`dynamic(() => import("@emoji-mart/react"), { ssr: false })`), lazy-load `@emoji-mart/data`, render it inside a `Popover` (`components/ui/popover.tsx`), and pass `theme` based on the `.dark` class. Reuse this pattern for any new emoji picker — do not add a second emoji library.

### Slash ("/") Command Menu
- **Shared module:** `components/task/slash-command-menu.tsx` — exports `useSlashCommands`, `SlashCommandMenu`, `SlashCommandGrid`, `computeSlash`, and the `SlashCommand` type.
- **Where it's used:** the task description editor (`components/task/task-description-editor.tsx`) and the comment composer (`components/task/task-activity-feed.tsx`, where the composer's "+" button reuses `SlashCommandGrid`).
- **Pattern:** for any new `/` menu, reuse this module — wire `refresh` (onUpdate/onSelectionUpdate), `handleKeyDown` (editorProps), `close` (onBlur), and `setEditor`. Each `SlashCommand.run(editor)` must only invoke an **existing** editor action — the menu is a shortcut, not new formatting. Do not re-implement a second slash menu.

### Time Tracking (MVP)
- Time tracking is a **live timer + manual logging** feature (ClickUp-style MVP). Data lives in the seconds-based `timeEntry` table (`db/schema/time-tracking.ts`); the old minutes-based `time_log` table was **removed**. Do not re-add a minutes-based log.
- **Actions:** `app/actions/time-tracking.ts` — `startTimer` / `stopTimer` / `logTime` / `deleteTimeEntry` / `setTimeEntryNote`. At most one running timer per user (DB partial-unique index + app auto-stop on start). Each mutation writes an activity log (`timer_started` / `timer_stopped` / `time_logged`) and calls `refreshWorkspace`. Never write to the table on a per-second interval — the live clock ticks client-side only.
- **Entry notes** are optional and live in `timeEntry.description`. `logTime` takes one up front; the timer path collects it **after** the stop — `stopTimer` returns `{ entryId, seconds }` and the stop dialog attaches the note via `setTimeEntryNote`. Never prompt *before* stopping: the duration is computed server-side as `now - startTime`, so time spent typing would be billed to the task.
- **UI:** one shared section `components/task/task-time-tracking.tsx` (used by the full task page accordion and the drawer panel via `hideHeader`). List/Board cards show a `TrackedTimeBadge` (`components/task/tracked-time-badge.tsx`) of total *completed* tracked time.
- **Formatting:** `lib/format-duration.ts` — `formatDuration` ("3h 42m") and `formatTimer` ("HH:MM:SS"). Reuse these; don't reformat inline.
- **Out of scope (do NOT build):** estimates, remaining time, billable/rates, timesheets, reports, CSV, pomodoro, idle/screenshot, badge on Sprint & My-Tasks views, a global topbar timer widget. `task.timeEstimate` stays untouched (separate/future concern).

### User Avatars
- **Shared component:** `components/common/user-avatar.tsx` (`UserAvatar`) — use this everywhere a user avatar is shown. Props: `name`, `email`, `image` (storage key or null), `size` (`xs/sm/md/lg`), `className`.
- **Storage key → URL:** `user.image` in the DB is a storage key (e.g. `avatars/{userId}/{uuid}.webp`). Never use it directly as an `<img src>`. `UserAvatar` converts it internally. For files that use raw `AvatarImage` (e.g. task views with custom stacking styles), use the local helper `avatarSrc(key)` → `/api/files/${key}`.
- **Upload pipeline:** Sharp resizes to 256×256 WebP (quality 85) server-side before storing. Max raw upload: 2 MB.

### Confirmation Dialogs
- **Never use `window.confirm()` or `confirm()`** — always use the `Dialog` primitive (`components/ui/dialog.tsx`) with Cancel + destructive Delete buttons.
- Pattern: add `deleteOpen` / `deleting` state, a `confirmDelete` async function, and render the Dialog alongside the triggering component.
- The delete button sets `deleteOpen(true)`; `confirmDelete` does the actual deletion with a loading state.
- Standard layout: centered `TrashIcon` in a red circle, bold title, muted description, full-width Cancel + Delete buttons side by side.

### UI Consistency
- **Border radius:** All cards, modals, dialogs, popovers, and section containers must use `rounded-xl`. Buttons use `rounded-md`. Inputs use `rounded-md`. Never leave border radius missing on any surface.
- **Use the shared primitives only** — do not use native HTML `<select>`, `<input type="checkbox">`, `<input type="date">`, etc. Always use the equivalent primitive in `components/ui/` (Select, Checkbox, Calendar/DatePicker).
- **Spacing:** Use consistent padding inside cards (`p-6` via `--card-spacing`). Section gaps use `space-y-6`.
- Before shipping any UI, verify every interactive element and container has correct border radius, hover states, and focus rings matching the design system.
- **Focus ring outside `components/ui/`:** custom focusable elements (the agent chips, the Agents page links and buttons, the remove-agent button) use `focus-visible:ring-2 focus-visible:ring-base-content` with `focus-visible:ring-offset-1 focus-visible:ring-offset-base-100`, not `ring-ring`: `ring-ring` measures below 3:1 against dark backgrounds. The `components/ui/` primitives keep `ring-ring/20`.

### Routing
- All workspace routes use `[workspaceId]` (uuid) — NOT slug. Slug is a vanity alias only.
- Route shape: `/[workspaceId]/[spaceId]/list/[listId]` or `/[workspaceId]/[spaceId]/sprint/[sprintId]`
- **Page metadata:** `generateMetadata` runs outside page and layout guards, so it must not read project, list, sprint or task names directly. Use the helpers in `lib/page-metadata.ts` (`spacePageTitle`, `listPageTitle`, `sprintPageTitle`, `taskPageTitle`, `spaceSettingsTitle`), which check the session and access and return `null` (the page then uses its generic title).
- **Project settings pages** (`[spaceId]/settings/*`) call `requireSpaceSettingsPage()` (`lib/page-guards.ts`) first; the layout check alone doesn't protect a direct page request.

### Auth
- Magic link is always available. Email + Password (sign-in always; sign-up is an opt-in switch in Orbit → Settings → Authentication, `/orbit/settings/authentication`, stored in `integration_settings.password_signup_enabled`, resolved per request with `.env` `ALLOW_PASSWORD_SIGNUP=true` as the fallback when the column is `null` — see `isPasswordSignupEnabled()`; enforced by a `before` hook on `/sign-up/email` in `lib/auth.ts`, so no restart is needed) and Google OAuth (when `GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET` are set) are additional, independently-configurable methods — all three converge on the same `session`/`user` rows. See `docs/authentication.md`.
- **Invite-only gate:** with the password sign-up switch off, no method (password, magic link, sign-in code, Google) can create an account unless the person is invited. `validateUserInfoGate` (`lib/signup-gate.ts`, wired as `user.validateUserInfo` in `lib/auth.ts`) applies the policy `evaluateSignup` (`lib/signup-policy.ts`). Allowed: admin-created users, switch on (open by every method), an empty instance (first user), a verified email with an unexpired `INVITED` row, a valid `pending_invite_token`, or a valid `pending_join_token` invite link. It checks only new users, so existing users always sign in. Email verification (`requireEmailVerification`) is resolved per request from `isSmtpConfigured()`, so SMTP changes need no restart. `activatePendingInvites` auto-accepts only verified emails. Magic links and sign-in codes last 10 minutes.
- Better Auth handles sessions. Use `auth.api.getSession()` server-side.
- **No session cookie cache** (`session.cookieCache.enabled: false` in `lib/auth.ts`): every session read goes to the `session` table, so revocation (sign out elsewhere, ban, account deletion, password reset) is immediate. The notification SSE stream (`app/api/me/notifications/stream/route.ts`) re-checks its session every 60 s and closes when it is gone. Don't turn the cache back on.
- `emailVerification.sendOnSignIn` is on: an unverified password user who signs in with the right password while SMTP is configured gets a fresh verification email. With SMTP unconfigured, verification isn't required and nothing is sent.
- **Legacy admin impersonation** (`app/api/admin/users/[id]/impersonate/route.ts`): the route forwards Better Auth's `Set-Cookie` headers and returns `{ url: "/" }`, never the session token. Because it calls `auth.api.impersonateUser` server-side, Better Auth's own origin check doesn't run, so the route returns 403 `{ error: "Forbidden" }` itself when an `Origin` header is present and differs from the `APP_URL` origin (requests without an `Origin` header are unchanged). The workspace layout (`app/(app)/[workspaceId]/layout.tsx`) shows `ImpersonationBanner` (exit button) while `session.impersonatedBy` is set. **Known limitation:** the banner only shows inside `[workspaceId]` pages, not on other routes such as `/orbit`, `/admin`, `/onboarding` or the auth pages.
- All API routes check session first, return 401 if missing. Exception: the GitHub webhook route authenticates by HMAC (see "Epics, Card Templates, Token Scopes and GitHub").

### Integrations (Service Configuration)
- **What moved out of `.env`:** SMTP, Google OAuth, S3/R2 storage, and Web Push (VAPID) are now optional, DB-backed settings, configurable from Settings → Integrations (`/orbit/integrations`) or the `/setup` wizard's "Configure services" step — not just `.env`. Only `DATABASE_URL`, `APP_SECRET`, and `APP_URL` remain required.
- **Structure:** a single-row table (`integration_settings`, `db/schema/integration-settings.ts`), one column per field (`smtpHost`, `googleClientId`, `storageDriver`, `vapidPublicKey`, …, `*Encrypted` alongside each secret) — not a generic provider registry. `lib/integration-settings.ts` is the one file with a getter per concern (`getSmtpSettings()`, `getGoogleOAuthSettings()`, `getStorageSettings()`, `getWebPushSettings()`, `getIntegrationSettingsSummary()`). One form component per concern under `components/orbit/integrations/`, all sharing `IntegrationCard`. One server action, `saveIntegrationSettingsAction()` (`app/actions/integrations.ts`), taking a partial section-keyed body.
- **Resolution order, per field (everywhere, no exceptions):** DB column (if non-empty) → `.env` var → unconfigured. An existing `.env`-only deployment (the single row never written) behaves identically to before this system existed. No `enabled` flag — a section is "configured" simply by having its required fields present. `github_webhooks_enabled` is a nullable boolean like `password_signup_enabled`; no restart.
- **Encryption:** secret fields (SMTP password, OAuth client secret, storage secret access key, VAPID private key) are AES-256-GCM encrypted at rest (`lib/crypto.ts`'s generic `encryptSecret()`/`decryptSecret()`), keyed off `APP_SECRET` — never a second required env var. The AES key is SHA-256 of `APP_SECRET`, and `APP_SECRET` is also Better Auth's signing secret, so rotating it signs everyone out and makes saved secrets unreadable. Decryption then throws and the Orbit Integrations page and `/login` fail, so the secrets can't simply be re-entered in the UI: restore the old `APP_SECRET`, or clear the four `*_encrypted` columns with SQL and then re-enter the values (SQL in `docs/integrations.md` § 5). The GCM tag length is pinned to 16 bytes on both sides. A production server logs a warning when `APP_SECRET` is shorter than 32 characters (logged by `lib/env.ts`, outside the build phase; the threshold and message live in `lib/app-secret.ts`). Secrets are never sent back to the client after saving — only a `has<Field>: boolean`.
- **Password sign-up switch:** `password_signup_enabled` is a **nullable** boolean (not a plain secret/text field) — `null` = never set, so `.env` `ALLOW_PASSWORD_SIGNUP` decides; `true`/`false` overrides it. Saved via `saveIntegrationSettingsAction({ auth: { passwordSignupEnabled } })`. Unlike the DB-only fields above, `getIntegrationSettingsSummary().auth` returns the **effective** value (DB → `.env`) so the admin sees what is in force.
- **Restart-required exception:** only Google OAuth — `lib/auth.ts` resolves it via a top-level `await getGoogleOAuthSettings()`, baked into the `betterAuth({...})` singleton once per process. SMTP, storage, and Web Push all resolve fresh per call/request — a saved change applies immediately, no restart.
- Full spec: `docs/integrations.md`.

### Database
- Drizzle ORM. Schema files in `db/schema/`, migrations in `db/migrations/`.
- All IDs are UUIDs (generated via `crypto.randomUUID()` before insert).
- All tables have `createdAt` and `updatedAt` (updated manually on each write). Exception: `git_webhook_delivery` is a delivery log keyed by `received_at`.
- Soft deletes use `isArchived` + `archivedAt` pattern (not a deleted flag).
- Hard deletes are immediate with no recovery unless otherwise stated in the feature doc. **Tasks are the exception: deleting a task moves it to the Trash** (see "Trash" below).

### Permissions
- Two-level model: Workspace Role + Project Permission.
- Check workspace role first, then project permission for anything inside a project.
- Guests can only see Projects they are explicitly invited to.
- Guests see only channels they are a `channel_member` of. Granting channel ADMIN, changing a member's channel role and removing others needs a workspace OWNER/ADMIN or a channel ADMIN; anyone can leave. Other members may add people to a channel as MEMBER only, and guests can't add anyone. The add-member dialog (`components/channel/add-channel-member-modal.tsx`) shows `addChannelMember`'s error in a toast and stays open. A mention in a channel message notifies a guest only if they are a member of that channel. The workspace layout doesn't load channels at all, so channel names are never sent to a guest's browser through the sidebar.
- Pinned tasks (`getPinnedTasks`, `server/pinned-task.ts`) are filtered by the user's current project access; pins in projects they can no longer open are hidden, not deleted.
- Every reader of `activity_log.meta` (the task activity feed, the project activity, the workspace overview) passes its rows through `redactHiddenActivityTargets` (`lib/activity-redaction.ts`), which strips the title and number of any other task the viewer can't open, so a link or dependency row never names a task in a project the viewer can't see. The project activity search matches only `searchableActivityMeta` (same file), never the raw `meta::text`, so it can't find a hidden title either.
- See `docs/permission-model.md` for the full matrix.

### API
- REST API under `/api/`.
- Always return `{ error: string }` on failure with the correct HTTP status.
- Never expose internal error messages to the client.

### File Uploads
- File storage is handled via **files-sdk** (`lib/storage.ts`) — a unified adapter layer.
- **Local dev:** `fs` adapter stores files in `./uploads/` and serves them via `/api/files/[...key]`.
- **Production:** swap adapter to S3/R2/GCS by setting `STORAGE_DRIVER` env var and credentials — no app code changes.
- The DB stores the **storage key** (e.g. `attachments/{workspaceId}/{taskId}/{uuid}/{filename}`) in the `file_url` column — never a full URL.
- Always delete the storage file before deleting the DB record (orphaned files are unrecoverable).
- Generate serving URLs on demand by calling `storage.url(key)` — never persist URLs.
- File size limit: 10 MB per file.

### Account Deletion
- **Re-auth**: requires a sign-in within the last 10 minutes (`isRecentSignIn`, `lib/reauth.ts`) and is refused while impersonating.
- **Block if sole owner**: before deleting, check `workspaceMember` for any workspace where this user is the only ACTIVE OWNER. If found, return an error telling them to transfer ownership first.
- **Storage cleanup**: delete the avatar file from storage (`storage.delete(user.image)`) before the DB transaction. Non-fatal — proceed even if it fails.
- **Full transaction order**: `notification` → `userNotificationPreference` / `userEmailPreference` / `mutedEntity` / `pushSubscription` / `apiToken` → `userSearchHistory` / `savedFilter` / `userOnboardingProgress` → `taskAssignee` / `taskWatcher` / `timeEntry` / `commentReaction` / `checklistTask` → `spaceMember` / `workspaceMember` / `channelMember` → `session` / `account` / `user`.
- **Comments & activity logs are NOT deleted** — `comment.authorId` and `activityLog.userId` are plain `text` columns with no FK constraint, so orphaned values are safe. Queries use `.leftJoin(user, ...)` which returns `null` for deleted users. Fallback: `authorName ?? "Deleted User"` and `name ?? "Deleted User"` in the mapping layer. `git_repository_link.created_by` and `task_template.created_by` are plain text with no FK, safe when orphaned. `system:github` is a plain author id, not a user.
- **Agents:** agent tokens are `api_token` rows owned by the user, so the existing `apiToken` delete removes them. `agent` rows are workspace data and stay, with the owner shown as "Deleted User" until an admin issues a new token or deletes the agent. Sessions are `agent` rows too and stay the same way, but `purgeUser` ends the user's active sessions (`ended_at`) and clears the "working now" state (`working_since`, `note`) on the assignments of every agent they own, right after the `apiToken` delete in the same transaction (`endOwnedSessions` and `clearOwnedAgentClaims`, `lib/agent-owner-cleanup.ts`). The task assignments stay. See "Agents as Authors".
- **Removing a member** (`removeMember`, `app/actions/workspace.ts`) also deletes that user's `space_member` rows for the workspace's projects and `channel_member` rows for its channels, in the same transaction as the `workspace_member` delete. Otherwise the old project access would return if they rejoin. The same transaction clears the "working now" claims of the agents (sessions and named agents) that user owns in this workspace (`clearOwnedAgentClaims`), so they stop showing under "Working now" for someone who can no longer open it. Migration `0043` cleaned up rows left by earlier removals and copied them to `space_member_orphans_backup_0043` / `channel_member_orphans_backup_0043`; those two tables are not in the Drizzle schema, keep user ids, and are not cleared by account deletion. See `DEPLOYMENT.md` § 8, "Upgrading to the hardening release".

### Task Descriptions
- Stored as Tiptap JSON in a `jsonb` column (`description`).
- Full-text search on description is post-MVP.
- Partial edits (`edit_task_description`) are covered under Card Type, Refs, Links and Status Roles.

### Real-time Sync
- Live collaboration is broadcast over SSE. **Every mutation (server action AND route handler) must call `refreshWorkspace(workspaceId, paths?)`** (`lib/realtime/refresh.ts`) after writing — it does the `revalidatePath` + the `data_changed` broadcast. Never call `broadcastDataChanged()` directly.
- **Exception (chat):** `sendChannelMessage` and `deleteChannelMessage` (`app/actions/channel.ts`) do **not** call `refreshWorkspace`. The channel page polls with SWR, and a workspace-wide refresh on every chat message would be too noisy. The channel actions that change membership (`addChannelMember`, `removeChannelMember`) do call it. Don't add it to message send/delete without revisiting this.
- **Gotcha:** the SSE `clients` registry in `lib/sse-clients.ts` is pinned to `globalThis`. Turbopack bundles route handlers and server actions separately, so a plain module-level `Map` gets duplicated and `pushToUser` reads an empty copy. Any in-memory singleton shared across route handlers + actions needs the same treatment.
- Client: `RealtimeProvider` (`components/realtime/`) — one EventSource, debounced refresh, **pause-while-busy** (editing / open overlay / dragging). List/Board/sidebar refresh via `router.refresh()`; Sprint via `useRealtimeRefetch`. Registry is in-memory per process (prod → Redis).

### Notifications
- `createNotifications()` (`lib/notifications/create-notification.ts`) is the single, **fire-and-forget** entry (errors are swallowed silently). Trigger types are a plain **text** column — add to `NOTIFICATION_TRIGGERS` (`lib/notifications/types.ts`) + a settings label, **no migration**.
- **Platform email master switch:** `integration_settings.notificationEmailsEnabled` (default `true`, DB-only, no `.env` fallback), toggled in Orbit → Settings → Notifications (`/orbit/settings/notifications`), read via `areNotificationEmailsEnabled()` (`lib/integration-settings.ts`). When off it blocks **notification** email only — the instant-email gate in `create-notification.ts` and the digest scan/send handlers. **Never gate `enqueueEmail()` itself**: it's shared with magic link, invites, password reset and support mail, which must keep working. In-app/push are unaffected; users' own email prefs are kept (the settings page just disables the email controls via `notificationEmailsEnabled` from `/api/me/notification-preferences`).
- **Per-trigger defaults** (when a user has no saved `user_notification_preference` row for the trigger; a saved row always wins): in-app/push default **on** except the opt-in triggers (`OPT_IN_TRIGGERS` — currently `task_created`, which fans out to every project member), email/sound default per `EMAIL_DEFAULT_ENABLED_TRIGGERS` / `SOUND_DEFAULT_ENABLED_TRIGGERS`. Always go through `inAppDefaultFor()` / `pushDefaultFor()` / `emailDefaultFor()` / `soundDefaultFor()` (`lib/notifications/types.ts`) — the fan-out, the preferences API and the digest must not hardcode defaults. Assignees get `task_assigned` (never also `task_created`), unaffected by this.
- **Self-filter exception:** `createNotifications({ includeActorUser: true })` keeps the actor's own user as a recipient (mute and preference checks still apply). Only `setTaskStatus` passes it, for a non-web actor: an agent moving a task to a `waiting_on_owner`-role status tells its owner with `waiting_on_you`. Recipients of `waiting_on_you` (human assignees, plus the owner for a non-web actor) are left out of that move's `task_status_changed` / `task_completed`. Web `bulkUpdateStatus` sends it to each task's assignees only. `moveTask` and `bulkMoveTasks` never send it. Defaults: in-app, push and email on, sound off.
- User-facing titles say **"Project"**, never "Space" (`entityType` stays `"SPACE"`).
- For project-wide notifications (archive/restore) use **`spaceRecipientUserIds()`** (`lib/space-recipients.ts`; not a server action) — public projects have no explicit `space_member` rows, so querying that table notifies nobody.
- Inbox click behavior lives in `getNotificationTarget()` (`notifications/page.tsx`): navigate or show an info-toast — never route to a broken page.

### My Tasks (global)
- `getMyTasks()` (`app/actions/my-tasks.ts`) is **cross-workspace** — it aggregates tasks assigned to the user across ALL their workspaces (union of `getAccessibleSpaceIds` per workspace), not just the current one. Navigate to a task via `task.workspace.id` (each task carries its workspace).
- My Tasks opens with a **"Waiting on you"** group (`getWaitingOnMe`, `app/actions/my-tasks.ts`, backed by `lib/services/waiting-queue.ts`); a task in the Waiting group leaves the other groups, so no card shows twice, and a `?focus=` link hides the group. The sidebar My Tasks item shows the queue count as a badge, read from `GET /api/me/waiting-on-me` (`{ count }`, refreshed every 30 s and on realtime `data_changed`). Not on the Workspace Overview.

### Daily Checklist
- Personal, per-user recurring checklist on **one** page (`/[workspaceId]/daily-checklist`) — calendar/history/recurrence live inside it; do not add separate History/Calendar/Recurring pages. Items are `checklist_task` (not `task` rows); per-date completion lives only in `checklist_task_occurrence`, recurrence is evaluated on read (`lib/daily-checklist.ts`). Its mutations intentionally skip `refreshWorkspace()` (personal data). **Checklist history is never hard-deleted by task actions** — stop end-dates the series; delete is soft (`deleted_at` on the task, `removed_at` on occurrences). There is no archive feature.

### Undo Toast
- For reversible actions (task/list archive & unarchive) use **`toastWithUndo(message, onUndo)`** (`lib/undo-toast.tsx`) — shows an "Undo" toast and wires **Ctrl/Cmd+Z** to the same undo. The `<Toaster>` is **bottom-right** (`app/layout.tsx`); the default ("normal") toast is inverted/elevated (`components/ui/sonner.tsx`). Do not add a second toast library.

### Space (Project) Landing Page
- `app/(app)/[workspaceId]/[spaceId]/page.tsx` redirects to the space's first non-archived list, or renders `EmptySpace` if it has none. After archiving a list or project, navigation goes here (or the workspace's first list) — **never to `/onboarding`**. The workspace-home + onboarding pages search **all** accessible spaces (not just the first) before falling back to onboarding.

### Trash (Deleted Tasks)
- `deleteTask` / `bulkDeleteTasks` are **soft deletes**: they set `task.deletedAt/deletedBy` (+ `deletedWithParentId` on subtasks trashed with a parent) via `softDeleteTasks()` (`lib/trash.ts`). Nothing is removed — comments, history, time entries and attachment files stay until a permanent delete.
- **Every read of `task` must AND in `notDeleted()`** (`lib/task-visibility.ts`). Exceptions: the Trash itself, the task-limit count, and hard-delete cascades.
- **Trashed tasks still count toward `workspace.maxTasks`** until permanently deleted (restore needs no capacity check).
- Trash UI/actions are **Owner/Admin only**: bottom user menu → Trash (`/[workspaceId]/trash`, `app/actions/trash.ts`; not a Workspace Settings tab). Permanent delete = `purgeTasks()` (storage files first, then rows), also run automatically: job `trash.auto-purge` (daily + on worker boot) purges tasks whose `deletedAt` is 30+ days old (`lib/trash-retention.ts`, `lib/worker/handlers/trash-auto-purge.ts`). Manual *Delete forever*, *Empty trash* and the job all go through the shared locked, storage-first `purgeTrashedTask()` (a storage failure leaves the task in Trash and retries next run). The same job also retries the kept files of deleted comments (`sweepDeletedCommentAttachments`, `lib/deleted-comment-attachments.ts`, storage-first through `deleteAttachmentFiles` in `lib/storage-cleanup.ts`; up to 500 rows a run, counts only in the log).
- Deleting a list/project/workspace is still a hard cascade (trashed tasks inside are lost); `deleteList`/`deleteSpace` delete files first via `deleteStorageForTasks`.
- Full spec: `docs/trash.md`.

### Folder
- Folder is **post-MVP**. Do not implement it. `folder_id` on List is nullable and always null in MVP.

### Custom Fields
- Definitions are scoped to workspace/space/list (`db/schema/custom-field.ts`); "which fields apply here" is a **union across scopes**, not an override chain (`queryFieldDefinitions()` in `lib/services/custom-field-service.ts`). Project Settings → Custom Fields (`components/space/custom-fields-settings.tsx`) only manages **space-scoped** fields today — workspace-wide/list-scoped are backend-supported but have no settings UI yet.
- **Archive vs Delete are separate, non-overlapping paths.** Archive is reversible and keeps stored values; Delete (`deleteCustomFieldDefinition`) is permanent and cascades to every `customFieldValue` row (`onDelete: "cascade"` on the FK — no manual cleanup query needed). Delete requires the standard confirmation `Dialog` (never `window.confirm`), never the reverse.
- A field's **type cannot change after creation** — the Edit form (which reuses the Create dialog, `FieldFormDialog`) disables the Type select rather than migrating existing values/config.
- Permission is `requireFieldAdmin()`: **Full Access** on the Space for a space-scoped field, or **Workspace Owner/Admin** for a workspace-wide one (no space to check). The List/Board "Manage Custom Fields" toolbar shortcut reuses the same page-level `canManage` (`spacePermission === "full_access"`) flag, not `isAdmin`.
- **Filters and Columns are hidden entirely when a project has zero active custom fields** (`filterFields.length > 0` / `columnOptions.length > 0`) — a control with nothing to act on is confusing, not helpful. Because of that, the **Manage Custom Fields** icon shortcut (`components/common/manage-fields-icon.tsx`, placed right after Columns) is the one control shown regardless of field count — it's how a permitted user reaches the settings page to create the first field.
- `FacetOptionList` (`components/filters/facet-filter.tsx`) took on optional `searchPlaceholder` / `clearLabel` / `showClearDivider` / `maxListHeight` props for the Columns/Filters pickers — all default to the original behavior, so don't assume every caller needs them.

### Card Type, Refs, Links and Status Roles
- **Type:** `task.type` (`task|feature|bug|chore|spike|epic`, text + CHECK, default `task`; no badge for `task`; `epic` only top-level). Constants in `lib/task-types.ts`. Never model type as a tag or custom field.
- **External ref:** `task.external_ref`, unique per list among non-trashed tasks (`task_list_external_ref_unique`). Create with an existing ref returns that task with `created: false` and writes nothing (a ref held by a task with a different parent is refused instead). Moves into a list where the ref is taken are refused (`moveTask`, `bulkMoveTasks`, `bulkUpdateStatus`); Trash restore (`restoreTasks`) clears a clashing ref; copies get none. Every path that changes `task.list_id` or `deleted_at` must keep this.
- **Links:** blocks/blocked-by stay in `task_dependency`; relates-to and duplicate-of live in `task_link` (relates normalized with `normalizeRelatedPair`, `task_id < target_task_id`; one `duplicate_of` per task, no chains in either direction; at most 100 per task); PR/branch/commit/URL links in `task_external_link` (at most 50 per task, canonical URL plus a provider key in `external_id`). Logic in `lib/services/task-link-service.ts`, adds run under a per-task advisory lock; readers hide targets outside the viewer's projects (`hiddenCount`).
- **Status roles:** `list_status.role` (`backlog, todo, on_hold, in_progress, in_review, waiting_on_owner, blocked, done, cancelled`) must fit the status type (DB CHECK); a type change clears an unfitting role. New tasks land on `landingStatusId` (todo role → first OPEN → first); `complete_task` uses `doneStatusId` (done role → first CLOSED). Server callers that already hold the statuses use `pickLandingStatus` / `pickDoneStatus` (`lib/status-templates.ts`); UI code uses `lib/status-ui-picks.ts` (`landingStatusOf`, `doneStatusOf`, `reopenStatusOf`). Never hardcode status names. Templates (`default`, `full_workflow`) in `lib/status-templates.ts`.
- **Tags over MCP:** `lib/services/tag-service.ts`. A named agent can attach existing tags but can't create them; a session on a personal token can. `set_task_tags` with `createMissing` also counts against the create limit.
- **New value sets are text + CHECK, never a pgEnum value add** — the migrator runs all pending migrations in one transaction, and Postgres refuses a freshly added enum value inside it.
- **`list_tasks`** (`lib/services/task-list-service.ts`) is the one filtered task query for MCP; keep its filters and the MCP params in step.
- **Waiting queue:** derived, never stored (`lib/services/waiting-queue.ts`): open tasks in a `waiting_on_owner`-role status where the person is a human assignee or an agent acting for them made the latest move into that status. `setTaskStatus` and `bulkUpdateStatus` log `status_changed` with `to`; a list move writes none, so it ends the agent-moved queue entry. A card created straight into a waiting status is not queued: move it with `set_task_status`.
- **Description edits:** partial edits go through `updateTaskDescription` (`lib/services/task-description-service.ts`), which merges under a row lock; pure rules in `lib/description-sections.ts`. Never merge description content outside that lock. A full `updateTask` takes no such lock, so the lock protects partial edits from each other only.
- **Quiet create:** `notify: false` on `createTask` / `createSubtask` silences every create notification (`task_created`, `task_assigned`, `mention_description`); activity and refresh still run.
- **Storage-first sweeps:** inline images and attachments dropped by a comment edit, a description edit or `updateTask`, and the files of a deleted comment, go through `deleteAttachmentFiles` (`lib/storage-cleanup.ts`) before their rows are deleted. A failed or throwing file delete keeps the row and logs it; a `NotFound` counts as already deleted (`isMissingFileError`). `deleteComment` becomes a tombstone when a row is kept. Readers leave out the files of a deleted comment (`listComments`, `get_task`, `readAttachment`, the task attachments route).

### Epics, Card Templates, Token Scopes and GitHub
- **Epics:** `task.epic_id` (self FK, `ON DELETE SET NULL`). A member is a top-level non-epic task; the epic is a live top-level `type = 'epic'` task in the same workspace. Edit on the member's project, View on the epic's; cross-project is allowed. Readers treat an epic that is trashed, not an epic, or in a project the viewer can't open as "no epic" and never send the raw id (use `loadEpicSummaries`, `epicIsVisibleSql`, `noEpicSql`; decide the project from the list, never `task.spaceId` alone). A new path that copies tasks decides what happens to `epic_id`. Logic in `lib/services/epic-service.ts`. One level of subtasks stays the rule (epic → card → subtask).
- **Card templates:** `task_template` (project row wins over workspace row, one per type). `applyCardTemplate` runs in `createTask`/`createSubtask` for every actor, before the transaction: an empty description gets the body; `enforce` refuses with `code: "TEMPLATE_REQUIREMENTS"` and `missing`. Enforce applies to subtasks too: the web `createSubtask` takes `description`, `priority`, `dueDateEnd` and `assigneeIds` so the create dialog (subtask mode, opened from "More options" or after a refused quick subtask) can meet a template. Duplicates, list copies, CSV import and the onboarding sample are exempt. A repeat create by `externalRef` returns before the template check. Only web actors write templates (project: Full Access, workspace: Owner/Admin). A new task-creating path outside those two functions decides whether templates apply.
- **Custom field values:** `lib/services/custom-field-service.ts` for web and MCP (web wrappers pass `coerce: false`); MCP value coercion in `lib/custom-fields/mcp-values.ts`. A new validator message that may reach MCP must match `FIELD_VALUE_MESSAGE_PATTERN`.
- **Token scopes:** `read < comment < tasks < write` (`lib/token-scopes.ts`). Every MCP tool declares `minScope`; `define` refuses first, before the agent refusals, the session check and the rate limits. A tool is read-only exactly when its scope is `read`. Unknown stored scopes read as `read`. A new tool adds itself to `TOOL_SCOPES` in `lib/mcp/server.test.ts`. The tool count is 49.
- **GitHub:** platform switch `integration_settings.github_webhooks_enabled` (nullable: DB → `GITHUB_WEBHOOKS_ENABLED` → off). Per-repository secrets in `git_repository_link`, encrypted with `encryptSecret`, shown once, 24 h grace on rotation; only Owner/Admin through the web. The webhook route (`app/api/integrations/github/[repoLinkId]/webhook`) is a named exception to "API routes check session first": it verifies the HMAC with `timingSafeEqual`, de-duplicates by `(repo_link_id, delivery_id)` and by body hash, ignores pull request events older than 7 days, and applies effects in the route (not a job) so `refreshWorkspace` works. Check order: platform switch → IP failure bucket peek (429) → id shape → declared length → content type → binding → body → signature → binding limit → headers → JSON → repository → event → claim → apply. The per-IP bucket counts failed requests only. `git_webhook_delivery` is a delivery log keyed by `received_at` (no `created_at`/`updated_at`), pruned after 8 days by `git.delivery-prune`. `last_delivery_at` is telemetry (no `updated_at`, no refresh). Webhook writes use the system writer (`system:github`, shown as "GitHub") and only the binding's workspace: `applySystemStatusChange` and `upsertExternalLinkRow` are the only system writes. Cards in an archived list or project are linked but not moved or notified. A merge moves to the `done`-role status, else the first closed status that is not `cancelled` (`doneStatus(db, listId, { excludeCancelled })`, `lib/status-landing.ts`). A new system writer id goes in `SYSTEM_ACTORS` (`lib/author.ts`), and every reader of activity or notification rows passes the user id to `authorDisplay`. Never log bodies, signatures or secrets. See `docs/git-integration.md`.

### Task Import/Export (CSV, MVP)
- **Export** (`app/api/lists/[listId]/export`, `app/api/spaces/[spaceId]/export`, both `GET` route handlers): generates CSV for the current list, a selection of tasks (`?taskIds=`), or a whole project. Gated by `requireViewAccess` only — never exposes data outside the caller's permissions. Core query logic lives in `lib/import-export/export-tasks.ts`; CSV generation is `lib/import-export/csv.ts` (`papaparse`-backed, RFC4180-correct escaping).
- **Import** is a route-handler pipeline, not server actions (`app/api/lists/[listId]/import/validate` and `.../import/confirm`) — same reasoning as attachment uploads: avoids the smaller server-action body-size limit. Upload → Map → Preview → Confirm → Result wizard lives in `components/import-export/import-wizard.tsx`, gated by the same edit-level permission `createTask` requires.
- **Validation is pure and reused in both steps**: `lib/import-export/validate-row.ts`'s `validateImportRow()` takes a pre-fetched `ValidationContext` (no DB calls of its own) so the `/validate` preview and the `/confirm` re-check run identical rules against possibly-different data.
- **Bulk creation does not loop `createTask()`** (`lib/import-export/bulk-import-tasks.ts`) — it mirrors `duplicateTask`'s bulk-insert approach (batched `taskSeq` reservation, one transaction, map-based parent-id resolution) instead, since looping would mean N sequential `taskSeq` round-trips and N space-wide notification fan-outs. It still enforces the exact same rules `createTask`/`setCustomFieldValue` do (reuses `validateCustomFieldValue` directly) — batching the business logic, not bypassing it.
- MVP limits: **200 rows / 2 MB** per file (`lib/import-export/limits.ts`), enforced client- and server-side. Raising this later means wiring a pg-boss job around the same `bulkImportTasks()` call, not a rewrite (`lib/worker/` already exists).
- Full spec: `docs/import-export.md`.

### Workspace Task Limit
- **Setting:** `workspace.maxTasks` (`db/schema/workspace.ts`, nullable `integer`). **`null` = unlimited** (the default for every existing workspace — migration is a nullable column, no backfill). Valid values when set: integer 1…10,000,000. Edited by Workspace **Owner/Admin** only via `updateWorkspaceTaskLimit` (`app/actions/workspace.ts`, reuses the local `requireAdmin`) from Settings → **Limits** (`app/(app)/[workspaceId]/settings/limits` — one page holding both the Task Limit and Member & Guest Limits cards; `components/workspace/limits-settings-form.tsx`). No quota table, usage table or counter column — usage is computed.
- **What counts:** `COUNT(*) FROM task WHERE workspace_id = ?` — active, completed, **archived**, **trashed**, subtasks and orphaned rows all count. Deleting a task only moves it to the Trash, so **capacity is freed only when it is permanently deleted (manually from the Trash, or by the 30-day auto-purge); archiving does not free it either**. Archive/unarchive/move/edit/complete/delete are never gated. Lowering the limit below current usage is allowed (nothing is deleted; creation stays blocked until usage drops).
- **Single gate:** `requireTaskCapacity(tx, workspaceId, n)` (`lib/workspace-limits.ts`). **Every task-creating path must call it as the first statement of the transaction that inserts the task rows** — it locks the workspace row (`SELECT … FOR UPDATE`), counts only if a limit is set, rejects when `used + n > maxTasks`, then reserves `n` `taskSeq` numbers and returns `seqBase` (new tasks get `seqBase+1…seqBase+n`). A rejection writes nothing, so no seq numbers are burned. Never bump `workspace.taskSeq` anywhere else, and never do an unlocked count-then-insert.
- **Protected paths:** `createTask`, `createSubtask`, `duplicateTask` (task + non-archived subtasks), `duplicateList` (every copied task), `bulkImportTasks`. The onboarding sample task is intentionally exempt (brand-new workspace). Any new creation path (API, job, integration) must use the gate.
- **Batches are all-or-nothing:** a duplicate/import that doesn't fit is rejected whole. Import: `/import/validate` returns informational `capacity`, the wizard disables Import when selected rows exceed it, and `/import/confirm` re-checks under the lock and returns **HTTP 409**. Capacity errors carry `code: "TASK_LIMIT_REACHED"` (`lib/task-limit.ts` — pure/client-safe constants + message, re-exported by `lib/workspace-limits.ts`).
- **UX:** `TaskLimitBanner` (`components/workspace/task-limit-banner.tsx`) — ≥90% shown to Owner/Admin, 100% shown to everyone. Display only; enforcement is server-side. Call sites of create actions must surface `res.error` (toast) — never swallow it.
- Full detail: `docs/import-export.md` § Workspace task limit.

### Workspace Member Limits
- **Settings:** `workspace.maxMembers` and `workspace.maxGuests` (`db/schema/workspace.ts`, nullable `integer`; **`null` = unlimited**, the default for every existing workspace — migration is two nullable columns, no backfill). Members = OWNER + ADMIN + MEMBER; guests = GUEST. Valid values: members 1…100,000, guests 0…100,000 (0 = no guests). Edited by Owner/Admin via `updateWorkspaceMemberLimits` (`app/actions/workspace.ts`, reuses the local `requireAdmin`) from the same Settings → **Limits** page (`settings/limits`; the old `settings/member-limits` route redirects there; `components/workspace/member-limits-settings-form.tsx`). No quota table or counter column — usage is computed.
- **What counts:** `getWorkspaceMemberUsage()` (`lib/workspace-limits.ts`) — `ACTIVE` rows plus **unexpired** `INVITED` rows, split by bucket. A pending invite reserves a seat, so **accepting an invite (`acceptInvite`, `activatePendingInvites`) is intentionally not gated**; removing a member or cancelling/declining an invite frees a seat. Lowering a limit below usage is allowed (nobody is removed; new invites/joins stay blocked).
- **Single gate:** `requireMemberCapacity(tx, workspaceId, bucket, n)` — call it as the **first statement of the transaction** that adds a seat. It locks the workspace row (`FOR UPDATE`, the same row the task gate locks), counts only if that bucket has a limit, rejects when `used + n > limit`, writes nothing. Errors carry `code: "MEMBER_LIMIT_REACHED" | "GUEST_LIMIT_REACHED"` (`lib/member-limit.ts` — pure/client-safe constants, `memberBucket(role)`, messages).
- **Gated paths:** `inviteMember` (gate + duplicate check + insert in one transaction; email after commit), `joinViaLink` (after the already-a-member short-circuit), `resendInvite` (only when the invite had **expired** — it re-takes a seat), `changeMemberRole` (only when moving between members and guests; gates the destination bucket). `transferOwnership` to a GUEST takes a member seat (gated: the first statement of its transaction is `requireMemberCapacity(tx, workspaceId, "members", 1)`); MEMBER↔ADMIN changes and transfers to a non-guest stay in the member bucket and are not gated. The onboarding owner row is exempt (new workspace). Any new path that adds or revives a seat must use the gate.
- **UX:** the Members page shows usage and disables the invite button / shows a hint on the invite-link card when a bucket is full (display only). `/api/join/consume` never joins; it sends the user to the `/join/[token]` confirmation card, and `joinViaLink` errors show there, so a full workspace explains itself instead of failing silently.

### Invite Link Controls
- **Settings:** three columns on `workspace` — `inviteLinkExpiresAt` (nullable timestamptz), `inviteLinkMaxUses` (nullable int), `inviteLinkUses` (int, default 0). **Defaults (`null`/`null`/`0`) = never expires, unlimited uses**, so existing links behave exactly as before. One shared link per workspace; role stays `inviteLinkRole`.
- **State function:** `getInviteLinkState()` (`lib/invite-link.ts`, pure/client-safe) → `disabled | active | expired | exhausted` (expired wins). It is the single source of truth for the server gate, the join page and the invite-link card; presets (`INVITE_LINK_EXPIRY_PRESETS` 1/7/30/90 days, `INVITE_LINK_MAX_USES_PRESETS`) and fixed messages/codes (`INVITE_LINK_EXPIRED` / `INVITE_LINK_EXHAUSTED`) live there too.
- **Enforcement (only consumer is `joinViaLink`):** in the join transaction the order is **`requireMemberCapacity` → `consumeInviteLinkUse` (`lib/invite-link-server.ts`) → member insert**. `consumeInviteLinkUse` re-reads the link under the workspace row lock, checks the token still matches (a regenerate/disable racing a join is refused), rejects expired/exhausted, and only then increments `inviteLinkUses`. Capacity runs first and writes nothing, so a full workspace never burns a use. An existing member re-opening the link is an idempotent success that consumes nothing. Uses are a counter (not derivable from member rows — removed members free their seat but the use stays consumed).
- **Admin actions (`app/actions/workspace.ts`, Owner/Admin via `requireAdmin`):** `updateInviteLinkSettings({ workspaceId, expiresInDays: preset | null | "keep", maxUses: null | 1…10,000 })` (needs an active link; never touches the use count; lowering max uses below current uses just exhausts the link). **`regenerateInviteLink` (also "Enable") is a clean slate:** new token, uses 0, no expiry, no max uses; role is kept. Disable only clears the token.
- **UX:** the invite-link card shows "Expires in N days · X of Y uses" plus Expires / Max uses selects (saved immediately). Dead links show a warning on the card and a specific message on `/join/[token]`; `/api/join/consume` never joins; it sends the user to the `/join/[token]` confirmation card, and `joinViaLink` errors show there.

### MCP Server & API Tokens
- **Endpoint:** `app/api/mcp/route.ts` is a stateless Streamable HTTP MCP server (`@modelcontextprotocol/sdk` 1.x). It creates a new `McpServer` and transport per request; never reuse them. The tools live in `lib/mcp/server.ts`. Keep it on the Node runtime (SSE/notifications are in-process).
- **Auth:** personal API tokens (`api_token`, `lib/api-token.ts`), stored as SHA-256 only and shown once. Created on the personal **API tokens & MCP** page (`app/(app)/[workspaceId]/api-tokens/page.tsx`, user menu → API tokens & MCP, shown only when `isMcpEnabled()`); it also holds the permanent "How to connect" card (`components/profile/mcp-connect-card.tsx`, placeholders only, never a real token). Don't enable Better Auth's `bearer` plugin; token auth and session auth stay separate. Bans are checked live on every call (`banned` + `banExpires`).
- **Actor + services:** tools and server actions both call `lib/services/*` with an `Actor` (`webActor(session)`, a token actor or an agent actor). **New task, comment, attachment, project, list or status logic goes in a service, not in a server action or tool.** Location always comes from `resolveTaskContext(taskId, actor)`; never trust a caller's `workspaceId`/`spaceId`/`listId`.
- **Rules:** tokens have a scope, `read < comment < tasks < write`; each tool declares its `minScope` and a lower token is refused before any rate limit (a read-scope token on any mutation, as before). A token never reaches a workspace where its owner is a GUEST, or one outside its workspace restriction. MCP status changes must use a status from the task's own list (the web allows any list in the same space). Delete and archive tools are allowed (today `delete_status`, `archive_task` and `unarchive_task`; statuses have no archive state, so there is no `archive_status`; nothing deletes a task) when they enforce exactly the same permission and safeguards as the matching web action. Removing a link, an external link or a tag (`unlink_tasks`, `remove_external_link`, `set_task_tags` with `remove`) is not a delete tool: it needs Edit, is reversible by one call, and is not marked `destructiveHint`. Every create tool (`create_task`, `create_subtask`, `create_project`, `create_list`, `create_status`, and `set_task_tags` with `createMissing`) also consumes `mcp:create-hour:<userId>` (300 an hour, `CREATE_LIMIT_PER_HOUR` in `lib/mcp/server.ts`). Rejected calls count. No bulk tools. **Status board order** is OPEN, then ACTIVE, then CLOSED, indexed 1000, 2000, ... A new status goes at the end of its type group (and a status whose type changes moves there) unless a `position` is given; `reorderStatuses` (`lib/services/status-service.ts`, also the web `reorderListStatuses` and the `reorder_statuses` tool) takes the list-row lock and needs every status id of the list exactly once. See `docs/mcp.md` §12.
- **Switch:** `integration_settings.mcp_enabled` (`isMcpEnabled()`), set in Orbit → Settings → API access (MCP).
- Spec: `docs/mcp.md`. User guide: `docs/mcp-user-guide.md`.

### Agents as Authors
- **What:** two kinds of `agent` rows (`db/schema/agent.ts`), never Better Auth users: no seat, no login, never members or mention targets. **Sessions** (`kind = 'session'`, the default): every MCP connection registers itself. The route signs an `Mcp-Session-Id` on `initialize` (`<uuid>.<HMAC>`, bound to the token) and `withConnectionSession` (`lib/agent-sessions.ts`) maps (token, connection) to a session row on the first `tools/call`. Sessions are disposable and unlisted, renamed with `start_session`, and ended by `end_session`, `DELETE /api/mcp`, or 8 h idle. The `agents.session-sweep` job (every 15 min) ends idle ones and deletes sessions that never wrote (`first_write_at` null) about 32 h after last use. Sessions that wrote are kept for history, and the purge never deletes a session that history points at. **Named agents** (`kind = 'agent'`, 0.10.0): admin-managed bots with grants. Workspace **Owner/Admin** manage them in Settings → **Agents** (`/[workspaceId]/settings/agents`, shown only while `isMcpEnabled()`), with server actions in `app/actions/agent.ts` and logic in `lib/agents.ts`. Max 25 per workspace (sessions don't count). Every named-agent query adds `eq(agent.kind, "agent")`.
- **Identity vs access:** `actor.session` is identity only. Access stays `actor.userId` capped by `actor.agent` grants. `actorAgentId(actor)` returns the session first, so all authorship stamps record it. Readers add a `parent_agent` alias join for "via `<named agent>`". A forged, foreign or missing connection id is ignored (the call runs as the token). If a verified id's session can't be attached (database error), every write tool fails closed with a fixed error and reads still run. Over the 300-per-hour creation limit, the call runs without a session. Lazy session creation, `touchSession` and an in-place `start_session` rename (a session that has not written) do not call `refreshWorkspace`: nothing visible changes until the session writes, so the "Real-time Sync" rule is not contradicted. Ending a session (`end_session`, `DELETE /api/mcp`, the `start_session` restart path) does call it, because it clears the session's claims. **Notification titles** name whose agent acted: a named agent reads "`<name>` (agent)", a session "`<session name>` (agent for `<owner>`)" (`actorDisplayName`), since anyone with a write token chooses the session name and email, push and the digest show only the title. In-app rows that show the Agent badge cut that suffix (`notificationTitle`).
- **Assignment and working now:** `task_agent_assignee` (separate from the people-only `task_assignee`), with logic in `lib/services/agent-assignment-service.ts`. Agents assign themselves (`create_task` default, `start_work`, `assign_agent`), and people only remove (Edit). Working = `working_since` set + `last_seen_at` within 30 min + session not ended. Any successful agent call naming a `taskId` touches it, but only a claim that is still live: a lapsed claim comes back only through `start_work`, which counts, logs and refreshes. The 10-claim limit counts live claims on open, non-trashed tasks, and `start_work` takes a per-agent advisory lock (`pg_advisory_xact_lock`) around the count and the write. `start_work` notes are cleaned like session names (`cleanText`, `lib/agent-limits.ts`). It is not the time-tracking timer. Never put another agent's id under `meta.agentId` (it is lifted into `activity_log.agent_id`); use `targetAgentId`.
- **Agents page:** `/[workspaceId]/agents` (sidebar after My Tasks; MCP on, non-guests, `requireAgentsPage`), `getAgentsOverview` (`lib/services/agents-overview.ts`), grouped by owner and always limited to the viewer's accessible projects (the page passes `webActor(session)`, and access goes through `actorAccessibleSpaceIds`). A task several people's agents share carries every owner in `ownerUserIds`, so "Only mine" keeps it and groups it under the viewer. No page lists sessions.
- **Token:** an ordinary `api_token` row with `agent_id`, one active per agent, stored as SHA-256 only. `resolveApiToken` returns the usual `Actor` with `userId` = the owner (the admin who created the agent or last issued its token) and `actor.agent` (id, name, image, workspace, grants). Agent tokens never appear on the personal API tokens page and don't count toward its 20-token cap.
- **Access:** effective level = min(owner's live level, the agent's grant on that project). No grant means "not found". In `lib/services`, check access only through the `actor*` wrappers in `lib/services/actor-access.ts`, with the `Actor`, never `lib/permissions` with `actor.userId`. Web actors get the same answers as before. Agents can't create projects or read the owner's inbox; those refusals are `agentRefusal` on the MCP tool definition and cost no rate limit. A View grant still allows comments and uploads.
- **Cut-offs:** `removeMember` revokes the removed user's agent tokens for that workspace in the same transaction, and a rejoin doesn't revive them. A guest or banned owner is refused live on every call. `changeMemberRole` to GUEST clears the owner's agents' "working now" claims in that workspace in the same transaction (`clearOwnedAgentClaims`) and refreshes it. `purgeUser` deletes the owner's `api_token` rows, agent tokens included, and refreshes each workspace whose claims it cleared after the transaction commits.
- **Authorship:** author columns keep the owner (`comment.author_id`, `activity_log.user_id`, `notification.actor_id`, `task.reporter_id`). The agent goes in the nullable, FK-less `comment.agent_id`, `activity_log.agent_id`, `notification.actor_agent_id` and `task.reporter_agent_id`. Every activity row from a non-web actor passes its meta through `withActorSource(actor, meta)`, which lifts `agentId` into the column, so **any new non-web `writeActivityLog` call must use `withActorSource`**. Comment and task inserts and `createNotifications` take `actorAgentId(actor)`. Readers left-join `agent` and use `normalizeAgentFields` and `authorDisplay` from `lib/author.ts`. A deleted agent shows "Deleted agent".
- **Notifications:** the owner is the actor, so the self-notification filter drops them from the owner's own agent's actions, with two exceptions: an agent that addresses its owner directly (`task_assigned`, `mention_comment`, `mention_description`) still notifies them (`DIRECT_ADDRESS_TRIGGERS` in `lib/notifications/create-notification.ts`), and `waiting_on_you` (`includeActorUser`, see Notifications). Watcher and broadcast traffic stays filtered. Inbox search also matches agent names.
- **Tokens and files:** a rename also renames the agent's `api_token` rows; `revokeAgentToken` and `issueAgentToken` take the agent row lock; `setAgentImage` locks the row and returns the previous image key, which the avatar route deletes. Client code imports the limits and grant levels from `lib/agent-constants.ts`, never from `lib/agents.ts`.
- **UI:** `AgentBadge` and `AuthorName` in `components/common/` wherever an author is shown. The task activity feed's People / Agents filter appears only when the feed holds an agent item.
- **MCP output:** `get_task` marks each comment author as `human` or `agent`. The notifications API carries `actorType` and the agent fields.
- **Comment identity:** `commentMarkers` (`lib/author.ts`) decides `isMe` / `isOwner` / `sameOwner` for `get_task` comment authors (`whoami` says who the connection is). Over MCP only `isMe` comments can be edited (`update_comment`, `editComment` in `comment-service.ts`); on the web a person edits comments whose author column is theirs, including their agents'. A client that keeps no session acts as the person, so `isMe` also covers comments they wrote by hand, and it can edit them. An agent's edit writes no activity row: the web "edited" mark is the only trace. The web comment editor's `onSubmit` returns a boolean, and the editor clears its text only on success, so a failed edit, reply or new comment keeps the text and shows the error.
- Spec: `docs/agents.md`.

### Bug Fix Documentation
- **Whenever a bug is fixed, record it as two Markdown files in `docs/bugs/`** (create the folder if missing):
  1. `{YYYY-MM-DD}-bug-{bug-title}.md` — describes the bug: symptom, where it happened, root cause.
  2. `{YYYY-MM-DD}-solution-{solution-title}.md` — describes the fix: what was changed, files touched, why it works.
- Use today's date (`YYYY-MM-DD`) and a short kebab-case title. Keep the `bug-` and `solution-` titles matching so the pair is easy to find.
- Example: `2026-07-20-bug-autofill-popup-drifts-on-scroll.md` + `2026-07-20-solution-autofill-popup-drifts-on-scroll.md`.

---

## Feature Docs (read before implementing)

| Feature | Doc |
|---------|-----|
| Auth | `docs/authentication.md` |
| Task Import/Export | `docs/import-export.md` |
| MCP Server & API Tokens | `docs/mcp.md`, `docs/mcp-user-guide.md` |
| Agents | `docs/agents.md` |
| Task model (types, refs, links, status roles, epics, card templates) | `docs/task-model.md` |
| GitHub integration | `docs/git-integration.md` |
| Trash (Deleted Tasks) | `docs/trash.md` |
| Permissions | `docs/permission-model.md` |
| Integrations | `docs/integrations.md` |

---

## Development Plan

Feature-by-feature specs live in the `docs/` files listed above, where they exist; this file is the main reference. Read the relevant doc, if there is one, before implementing a feature.
