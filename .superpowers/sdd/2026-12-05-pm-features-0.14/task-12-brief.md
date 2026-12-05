### Task 12 (UI): Orbit switch, workspace Integrations page, card key prefix

**Files:**
- Create:
  - `app/(orbit)/orbit/settings/github/page.tsx` (`requireAdmin()`), `components/orbit/settings/github-webhooks-settings-form.tsx` (pattern of `mcp-settings-form.tsx`).
  - `app/(app)/[workspaceId]/settings/integrations/page.tsx` (`requireWorkspaceAdminPage()`, `notFound()` when the switch is off), `components/workspace/github-integration-settings.tsx`, `components/workspace/card-key-prefix-form.tsx`.
- Modify: `app/(orbit)/orbit/settings/page.tsx` (section with `GithubLogoIcon`), `app/(app)/[workspaceId]/settings/general/page.tsx` (prefix form), `app/page-auth-guards.test.ts` (its 2 pages).

**Interfaces:**
- Consumes: Task 7 actions and the `RepoBindingView` type.
- Produces the Integrations page:
  - Repository rows with: name, the "Move cards automatically" `Switch`, last delivery (relative time or "No deliveries yet"), secret status ("Secret unreadable: regenerate it." in `text-error`), grace note, and the buttons Regenerate / Stop accepting the old secret / Remove (`Dialog` confirm).
  - "Connect repository" `Dialog` with an `Input` "owner/name".
  - The one-time secret `Dialog` shows the Webhook URL and the secret, each with a copy button, plus the Global Constraints body copy. Closing it clears the secret from state.

- [ ] **Step 1: Build** the Orbit page and form, then the prefix form, then the Integrations page.
- [ ] **Step 2: Static checks.** Run in Docker: `pnpm typecheck && pnpm lint:tokens && pnpm exec biome check <touched files> && pnpm vitest run app/page-auth-guards.test.ts && pnpm test`. Expected: PASS.
- [ ] **Step 3: Manual check** (BrowserOS neo):
  - Turn the switch on in Orbit; Integrations appears.
  - Connect a repository; the secret shows once. Reload: it is gone.
  - Regenerate: the grace note shows. Stop accepting the old secret: the note goes.
  - Remove: confirm dialog.
  - Set the prefix to `kan`: it saves as `KAN` and the detail shows `KAN-1`. `KAN1` is refused with the copy.
  - Switch off: the page 404s and the nav item hides.
  - Dark mode.
- [ ] **Step 4: Commit** `feat(github): Orbit switch, workspace integrations page and card key prefix`.

**Acceptance:** an instance admin and a workspace admin can set up feature 13 without touching `.env`.

---

