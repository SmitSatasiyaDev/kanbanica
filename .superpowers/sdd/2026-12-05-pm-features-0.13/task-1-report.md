# Task 1 report: notification plumbing (0.13.0)

Branch `wt-13-task1` from `feat/pm-agent-workflow`.

## Changes
- `lib/notifications/types.ts`: `NOTIFICATION_TRIGGERS.WAITING_ON_YOU = "waiting_on_you"`; added to `EMAIL_DEFAULT_ENABLED_TRIGGERS`. Not in `OPT_IN_TRIGGERS` or `SOUND_DEFAULT_ENABLED_TRIGGERS`, so in-app, push and email default on; sound off.
- `lib/notifications/create-notification.ts`: `CreateNotificationParams.includeActorUser?: boolean`. When `true`, `actorId` stays in the recipients (same branch as the agent direct-address exception). Mute and preference checks still apply. Select order is unchanged.
- `lib/notifications/filters.ts`: `{ value: "waiting", label: "Waiting on you", triggers: ["waiting_on_you"] }` after `"assigned"`.
- `app/(app)/[workspaceId]/notifications/settings/page.tsx`: `TRIGGER_LABELS.waiting_on_you = "Waiting on you"`. The settings API (`app/api/me/notification-preferences/route.ts`) builds its list from `Object.values(NOTIFICATION_TRIGGERS)`, so the row appears with no further change.
- Tests: `types.test.ts` (renamed 7 to 8; new defaults test), `create-notification.test.ts` (two new tests).

## Interfaces for later tasks
- `NOTIFICATION_TRIGGERS.WAITING_ON_YOU`, trigger string `"waiting_on_you"`.
- `createNotifications({ ..., includeActorUser: true })` keeps `actorId` as a recipient for any trigger.

## Verification
- RED: 2 failed (new defaults test, `includeActorUser keeps the actor`). The "without includeActorUser" test passed before the change, as a regression guard.
- GREEN: `pnpm vitest run lib/notifications` 80/80 pass; `pnpm typecheck` clean.
- Biome on touched files: 13 findings, all in lines this task did not touch (the settings page JSX, the existing `useImportType` in `create-notification.test.ts`). No new findings.
- Full `pnpm test` and `pnpm lint:tokens` not run; left to the final CI run per the common rules.
- No migration, no schema change.
