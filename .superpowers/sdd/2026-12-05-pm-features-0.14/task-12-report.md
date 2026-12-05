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

## Fix round 1

Merged `feat/pm-integrations` (cca30d1) first; the merge was clean.

**Correction to the first report:** my "light theme" check was wrong. I flipped `data-theme`, which only changes the accent. The app follows the OS setting (`data-appearance="auto"`), so real light and dark were never both rendered in round 0. This round uses `Emulation.setEmulatedMedia` for `prefers-color-scheme` and measures both.

### Code review minors
1. Memory files `MEMORY.md` and `reference-local-app-browser-check.md` restored to their base (3a6a27d) versions. No memory edits in this commit.
2. Stale switch: the row syncs `auto` from `binding.autoStatus` in an effect (not a `key`, so the element and keyboard focus survive the refresh).
3. Busy flag: `busy` is `{ id, action: "regenerate" | "revoke" }`; the spinner shows only on the clicked button.
4. Connect: the `catch` now also calls `router.refresh()`, so a binding saved before the answer was lost shows up (its secret can be regenerated).
5. `settings/layout.tsx`: `Promise.all([isMcpEnabled(), isGithubWebhooksEnabled()])` before the return.
6. Prefix field keeps the raw text in state and shows capitals with the CSS `uppercase` class. Measured: typing `k` at the start of `an` leaves the caret at 1 and the value is `kan`.
7. Each repository row shows its Payload URL (wraps at slashes) with a copy button (`Copy payload URL for <repo>`).

### UI review
1. Dialog overlay strip: `m-0` on `DialogOverlay` (`components/ui/dialog.tsx`). Measured overlay bottom equals the viewport height (900 of 900, 844 of 844, margin 0) on the Integrations dialogs, and 900 of 900 on the Settings -> Agents "New agent" dialog.
2. Focus drop: no button is `disabled` while busy any more (the repo switch, the Orbit GitHub switch, Regenerate, Stop accepting); a click while busy is ignored and `aria-busy` is set. Measured: Space on the row switch toggles and `document.activeElement` stays the switch.
3. Remove button contrast: the pale destructive variant is replaced by an outline with `text-error` (row button and confirm button). Measured with the helper (canvas colour resolution, alpha composited over the real background): no text below 4.5:1 on the Integrations page or its connect, secret and remove dialogs, light and dark, at 1440 and 390.
4. Targets: row buttons and the Remove button are `size="sm"` (36px); the repository link and the settings nav links are 36px tall. Measured: the only targets under 36px are the Switch (33x18, kept per the ruling) and the dialog primitive's X (28x28, unchanged primitive). Dialog copy buttons are 40px.
5. Repeated names: `aria-label` carries the repository on Remove, Regenerate secret, Stop accepting the old secret and Copy payload URL (each starts with the visible text).
6. Limit: "N of 20 repositories connected" shows under the description at all counts. Rendered at 20 of 20.

### Nice to have
- Settings nav: the active link has `aria-current="page"` and the strip scrolls to centre it. Measured at 390: tab at 155 to 259 of a 342px strip, 36px tall.
- Focus return: after Stop accepting focus goes to the row's Regenerate button; after Regenerate the dialog returns it there; after Remove it goes to the "GitHub" heading. All measured.
- Names and URLs use `break-words` with `<wbr>` after `/`, and the GitHub icon is `items-start`.
- First focus in the secret dialog is "Copy secret" (the focus trap's own first-focus lands on the first button, so an effect moves it after 60 ms; measured).
- "On" and "Off" badge: new `components/orbit/settings/on-off-badge.tsx` (body-colour text on `bg-base-200` with a coloured dot), used by the MCP, Authentication, Notifications and GitHub forms. Measured: no badge text under 4.5:1 on any of the four pages, light and dark, at 1440 and 390.
- Kept as ruled: the Switch primitive size, and the bare 404 when the switch is off.

### Other changes
- The page now calls `listRepoBindings(webActor(session), workspaceId)` (the service) instead of the server action, and the source-order test looks for `listRepoBindings(`. While rendering I met a reload loop on this page when the action was called during render on a reused `.next` cache; after clearing `.next` and switching to the service the page loaded steadily. I did not isolate which of the two fixed it.

### Verification
- Remote Docker: `pnpm typecheck` clean, `pnpm lint:tokens` clean, `pnpm test` 4722 tests passed (15 skipped), biome shows only the repo baseline on the touched files.
- Render check on a throwaway stack (removed afterwards, tab group closed): flows above, plus connect, regenerate (grace note), stop accepting, remove, switch toggle and prefix typing.

### Concerns
- The `OrbitPageHeader` eyebrow ("Settings", `text-success`) measures 3.0:1 in light on every Orbit page. Pre-existing and shared, so not changed here.
- The dialog primitive's X button is 28px. Not changed (shared primitive).
- The at-limit Connect button is still `aria-disabled` at half opacity; the visible count now explains it.
