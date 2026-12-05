## Summary

I found no blockers. Task 12 is usable, and all the flows I ran work. I'd fix four items before merge (3–6 below), plus two small ones I rate "should fix".

I rendered everything on branch `wt-14-task12` (commit 7fc7cb8) in BrowserOS Neo. I ran it on a throwaway Docker stack (postgres:16 plus `next dev`, own container names, `pmreview.localhost` cookie jar). The stack, network and volume are removed, my tab group is closed, no background tasks remain, and the worktree is clean.

## Findings

### Blocker
None.

### Should fix

1. **Every dialog on the Integrations page leaves a 24px uncovered strip at the bottom of the screen.**
   - What I saw: at 1440, 1024 and 390, the connect, secret and remove dialogs all show a bright strip below the dark overlay. The overlay measures 876px against a 900px viewport.
   - Cause: `components/ui/dialog.tsx` `DialogPortal` is a plain fragment, so the overlay renders inline. The dialogs sit inside `<div className="space-y-6">` in `components/workspace/github-integration-settings.tsx` (line 418, dialogs from line 498), so the overlay gets `margin-bottom: 24px`.
   - Also affects `settings/agents` (same 876px), so it predates this change.
   - Fix: wrap the three `<Dialog>` blocks in a plain `<div>` outside the `space-y-6` flow. Better, add `m-0` to `DialogOverlay`.

2. **Keyboard toggling of "Move cards automatically" drops focus to `<body>`.**
   - What I saw: I focused the switch and pressed Space. It toggled, then `document.activeElement` was BODY.
   - Cause: `RepoRow` passes `disabled={toggling}` to the `Switch` (`github-integration-settings.tsx`, line 209). The disabled button blurs.
   - The Orbit switch uses `disabled={saving}` too (`github-webhooks-settings-form.tsx`, line 75), but I only confirmed the focus loss on the repo row.
   - Fix: drop `disabled` and ignore changes while saving, with `aria-busy`.

3. **Contrast on the Remove button is below 4.5:1.**
   - What I measured: 12px text on the pale destructive variant, 4.12:1 in light and 3.83:1 in dark. The confirm dialog's Remove button measures 4.12:1 in light.
   - Every other text I measured on the page and dialogs passed. The lowest were "Secret unreadable" at 4.83:1 light and 5.22:1 dark, and the secret dialog at 5.63:1 or higher.
   - Fix: darken the destructive text or use an outline style with `text-error` on `bg-elevated`. The Remove button in `RepoRow` is the worst spot.

4. **Mobile touch targets are under 36px at 390.**
   - What I measured: Remove, Regenerate and Stop accepting are 28px tall (`size="xs"`). The switches are 33x18. The repository link is 20px tall.
   - Dialog buttons and copy buttons are fine (40px).
   - Fix: use `size="sm"` or `h-9` below `sm`, and give the repository link `py-2` or `min-h-9`.

5. **Repeated buttons share one accessible name.**
   - What I saw: with 20 rows, a screen reader gets "Remove", "Regenerate secret" and "Stop accepting the old secret" over and over with no repository context.
   - Fix: add `aria-label={`Remove ${binding.repoFullName}`}` and the same for the others.

6. **At-limit state is explained only by a tooltip.**
   - What I saw at 20 repositories: the Connect button is `aria-disabled` and half-opacity, and the tooltip shows on hover and on keyboard focus (with `aria-describedby`).
   - Problem: a tap on mobile does nothing and shows no reason. In dark the button is nearly invisible.
   - Fix: add a visible line such as "20 of 20 repositories connected" under the description, and show the count before the limit.

### Nice to have

- **Settings nav strip at 390.** The active "Integrations" tab sits at 335–439px in a 342px-wide strip, so it is half clipped and Security is off-screen. The active item is not scrolled into view. The strip is 32px tall, and no link has `aria-current`. The last two predate this change. Fix: scroll the active link into view in `components/workspace/settings-nav.tsx`.
- **Focus is lost after Stop accepting, Remove and Regenerate.** The focused button unmounts and focus lands on BODY. Move focus to the row's Regenerate button or the page heading.
- **`break-all` on repository names and the Payload URL.** At 390 a long name splits mid-word ("organization-n/ame"), and the URL breaks as "githu/b". Prefer `break-words` plus `<wbr>` after `/`. The GitHub icon is vertically centered against a 3-line name, so use `items-start`.
- **Secret dialog first focus** lands on "Copy payload URL". Focusing "Copy secret" is slightly better.
- **"On" badge on the Orbit page** measures 2.78:1 in light (12px). The same classes (`bg-success/15 text-success`) are copied from the MCP, Authentication and Notifications forms, so it is an inherited issue.
- **Switch size** is 33x18 at every width. This is a primitive-wide issue.
- **The 404 when the switch is off** shows a full-page "Page not found" with no app shell, and the tab title still reads "Integrations". This matches the brief and the builder's concern.

## What passed (rendered)

- **Orbit page** `/orbit/settings/github`:
  - The card appears in the settings grid.
  - The switch saves on toggle with a toast, and the On/Off badge and "off for everyone" note update.
  - No overflow and one-line headings at 1440, 1024, 768 and 390.
- **Connect dialog:**
  - Focus goes to the input, Tab is trapped, and Escape returns focus to the trigger.
  - A bad value shows the exact copy inline, with `aria-invalid`, `aria-describedby` and `role=alert`.
  - A GitHub link connects as `acme/web-app`.
- **Secret dialog:**
  - It shows once. Escape and an outside click are ignored, and only "I've copied it" closes it.
  - Both copy buttons are labeled, and clicking one gives a polite "Copied" toast.
  - After closing, the DOM, URL, `localStorage` and `sessionStorage` do not contain the secret.
  - After reload it is gone from the HTML text. The ciphertext prefix is also absent from the HTML and from the RSC payload; the binding view carries no secret fields.
- **Regenerate, Stop accepting, Remove, last delivery:**
  - Regenerate shows the grace note in the dialog and on the row.
  - Stop accepting removes the note and the button and gives a toast.
  - Remove opens the standard confirm dialog (title, repository name, Cancel and Remove), and the row is gone afterward.
  - Last delivery shows "6 minutes ago" and "Dec 4, 12:33 AM" (older than a day), and "No deliveries yet" when there is none.
- **Unreadable secret:** "Secret unreadable: regenerate it." renders in red with an icon and `role=alert`.
- **Card key prefix:** `kan1` shows the exact error. `kan` saves as `KAN` with a toast, and Save then disables. Targets are 40px and the layout is clean at 1440, 768 and 390.
- **Light, 1440 and 390:** both pages render cleanly. The 768 light view is a screenshot, and dark at 1024 with the sidebar open (and the secret dialog in dark) is rendered too.
- **Layout at four widths:**
  - No horizontal overflow, headings on one line, and no clipped text.
  - Button rows are never orphaned. At 390 the two buttons stack one per line.
- **Roles and switch off:**
  - Member: `/ws1/settings/integrations`, `/ws1/settings/general` and `/ws1/settings/members` redirect to the project list. `/orbit/settings/github` redirects to `/dashboard`. The member sidebar has no settings, Orbit or integrations links.
  - Switch off, as owner: the Integrations nav item disappears and the page 404s.
  - Switch back on: the page and nav return.
- **Text scan:** no `.example`, vendor names or placeholders in text, `href`, `alt`, `title`, `placeholder` or `aria-label` on the three pages.
- **Avoid-ai-design rubric:** no P0 or P1 tells. This is the existing product look and the brief did not ask for new ones. There are no `slop-ok` waivers or `slop-ignore` regions in the change.

## Could not render

- The Orbit page with the switch coming from `.env`. The new page reads the effective value, but I only used the DB value.
- A real touch tap on the at-limit button. I inferred it from hover/focus behavior.
- Member calls to the server actions directly. Direct URLs are refused, but the server-action guards belong to Task 7 and I did not exercise them.
- The network bodies of the connect and regenerate server-action POSTs. Only the post-refresh RSC payload was checked; the secret must be in the action response, so I could not verify it elsewhere.
- Card `KAN-1` detail display, which belongs to Task 10.

## Open questions

- Should the overlay margin fix (finding 1) go in the Dialog primitive for all pages, or just wrap the dialogs on this page?
- Should the limit hint (finding 6) show before 20, for example from 18?

## Skills used

None matched.

## Worth remembering

I saved `~/Desktop/Projects/kanbanica/.claude/agent-memory/anthology-ui-reviewer/reference-dialog-inline-overlay-gotcha.md`. It is uncommitted and git-ignored, so use `git add -f` if you want it in the repo.

Other paths:
- `~/Desktop/Projects/kanbanica/.claude/worktrees/agent-ae5225ebb9e339046/components/workspace/github-integration-settings.tsx`
- `~/Desktop/Projects/kanbanica/.claude/worktrees/agent-ae5225ebb9e339046/components/orbit/settings/github-webhooks-settings-form.tsx`
- `~/Desktop/Projects/kanbanica/.claude/worktrees/agent-ae5225ebb9e339046/components/workspace/settings-nav.tsx`
- `~/Desktop/Projects/kanbanica/.claude/worktrees/agent-ae5225ebb9e339046/components/ui/dialog.tsx`