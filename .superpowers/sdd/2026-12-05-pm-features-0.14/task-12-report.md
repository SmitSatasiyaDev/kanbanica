# Task 12 report: Orbit GitHub switch, workspace Integrations page, card key prefix (UI)

Branch `wt-14-task12`, based on `feat/pm-integrations` (3a6a27d). No push.

## Result

- Orbit: `Settings -> GitHub webhooks` card on `/orbit/settings`, page `/orbit/settings/github` with the platform switch (saves on toggle through `saveIntegrationSettingsAction({ github: { enabled } })`, reads the effective value from `getIntegrationSettingsSummary().github`).
- Workspace Settings -> General: a second card "Card keys" with the prefix field. Saves through `setCardKeyPrefixAction`; the field shows capitals as you type; the server's error shows inline under the field.
- Workspace Settings -> Integrations (`/[workspaceId]/settings/integrations`): hidden (nav item gone, page 404) while the platform switch is off. Repository rows, connect dialog, one-time secret dialog, remove confirm.
- No backend change, no schema change.

## Files

- Created: `app/(orbit)/orbit/settings/github/page.tsx`, `components/orbit/settings/github-webhooks-settings-form.tsx`, `app/(app)/[workspaceId]/settings/integrations/page.tsx`, `components/workspace/github-integration-settings.tsx`, `components/workspace/card-key-prefix-form.tsx`.
- Modified: `app/(orbit)/orbit/settings/page.tsx`, `app/(app)/[workspaceId]/settings/general/page.tsx`, `app/(app)/[workspaceId]/settings/layout.tsx` and `components/workspace/settings-nav.tsx` (new `showIntegrations` prop, from `isGithubWebhooksEnabled()`), `app/page-auth-guards.test.ts`.

## Decisions

- **Secret dialog** follows `TokenRevealDialog`: Escape, outside click and the X are ignored; only "I've copied it" closes it, which sets the state to null. The secret and the Payload URL are shown in wrapping `code` blocks (an `Input` cut the 43-character secret off at 390 px). Never logged, never in a URL. After the dialog closes the DOM holds no secret, and a reload shows none.
- **Label "Payload URL"** (the brief says "Webhook URL"): the mandated body copy tells the admin to paste "the Payload URL", so the field uses GitHub's name.
- **Regenerate** has no confirm (the old secret keeps working 24 hours); the dialog adds "The old secret keeps working until <time>, so you can switch GitHub over without missing a delivery." when `previousActiveUntil` is set. **Stop accepting the old secret** acts at once with a toast ("The old secret is no longer accepted.").
- **Remove** sits top right of each row (at 1024 it wrapped alone onto a second line in the button row). Its confirm uses the standard layout and shows the repository name under the exact title.
- **Times** reuse `formatAgentTime` (server clock passed as `now`, viewer's time zone from `useTimezone()`): relative inside 24 hours, a date after that, full time in the hover title.
- **Extra, small:** a warning on the Integrations page when no card key prefix is set ("No card key prefix is set, so no pull request or branch can match a card." with a link to General), because the receiver ignores every event without a prefix. The prefix help adds "Leave it empty to turn card keys off." (a blank value clears it).
- Exact copy from the plan is used verbatim: switch label, button labels, secret dialog title and body, grace note, unreadable text, remove dialog, the rename line, General help, Orbit title and description.
- Buttons and labels render uppercase because the `Button` and `Label` primitives do; I did not override that.

## Verification

- Docker on the remote host (the host is not named here): `pnpm typecheck` clean, `pnpm lint:tokens` clean, `pnpm vitest run app/page-auth-guards.test.ts` 32 passed (3 failed first: the two new CASES and the new source-order test, red because the page did not exist). Final full run: see the end of this file.
- Biome on the touched files: only the repo's baseline findings (`noJsxPropsBind`, `noLeakedRender`, `noLabelWithoutControl` and `useUnicodeRegex` in the existing guards test). Format and `useImportType` findings fixed.
- Render check in BrowserOS Neo on a throwaway stack (postgres:16 plus `next dev` in Docker, all removed afterwards, tab group closed). Seeded one workspace with an Owner (also instance admin) and a Member.
  - Switch off: Integrations 404s and the nav item is absent. Turned on in Orbit (row written to `integration_settings`): the nav item appears.
  - Connect: `not a repo` shows "Enter the repository as owner/name, for example acme/web." inline; `https://github.com/Acme/Web-App` connects as `acme/web-app`, secret dialog shows once; reload: gone.
  - Regenerate: grace note shows. Stop accepting: note and button go (DB `previous_secret_expires_at` null). Switch off persists (`auto_status` false). Unreadable secret (seeded garbage ciphertext): "Secret unreadable: regenerate it." in `text-error` with a warning icon. Last delivery: "5 minutes ago" and "Dec 3, 12:24 AM" for older. Remove confirm deletes the row.
  - Prefix: `kan1` is refused with the exact copy; `kan` saves as `KAN` (DB check). The detail showing `KAN-1` belongs to Task 10 and was not checked.
  - Member: direct visits to `/settings/general` and `/settings/integrations` redirect away (to onboarding here, since the seed has no project), `/orbit/settings/github` goes to `/dashboard`. Switch turned off again in Orbit: page 404, nav item hidden.
  - Dark at 1440 and 390; the light theme (data-theme light) at 1024. Widths 1440, 1024, 768, 390: no horizontal overflow, headings one line, no orphan button after the Remove move. Keyboard focus ring on the repository link shows on Tab only.
  - Not rendered: light mode at 1440 and 390, 768 screenshots (measured only), the at-limit (20) disabled Connect button with its tooltip, the Orbit page with the switch coming from `.env`.

Final full run (remote Docker, after the last edit): `pnpm typecheck` clean, `pnpm lint:tokens` clean, biome format clean on `github-integration-settings.tsx`, `pnpm test` 250 files passed (7 skipped), 4718 tests passed (15 skipped). Remote copy cleaned afterwards; local throwaway containers, network and volume removed.

## Concerns

- While the platform switch is off, the Integrations page is a 404, so an admin cannot remove a binding or revoke an old secret until it is turned back on (the services allow both; the brief asked for the 404).
- `Settings nav`: Task 11 (card templates) will also edit `settings-nav.tsx` and `settings/layout.tsx`; expect a small merge in the `items` list and the prop list.
- The page reads `webhookUrl` from `APP_URL`; on a local or private URL GitHub cannot reach it (DEPLOYMENT.md covers the public URL).

## Worth remembering (project map lines for the lead)

- `components/workspace/github-integration-settings.tsx`: Integrations page client UI (rows, connect and one-time secret dialogs); `app/(app)/[workspaceId]/settings/integrations/page.tsx` guards, 404s when `isGithubWebhooksEnabled()` is false, then calls `listRepoBindingsAction`.
- `components/workspace/card-key-prefix-form.tsx`: General page card for `workspace.card_key_prefix`.
- `components/orbit/settings/github-webhooks-settings-form.tsx` and `/orbit/settings/github`: the platform switch.
- Cleanup duty: a new settings nav item that depends on a platform switch gets a `show<Name>` prop from `settings/layout.tsx` and its page 404s on the same switch.
