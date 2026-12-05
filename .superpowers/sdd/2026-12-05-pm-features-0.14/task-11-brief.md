### Task 11 (UI): Card templates, create modal, settings nav

**Files:**
- Create:
  - `components/task/card-template-editor.tsx`, `components/space/card-templates-settings.tsx`, `components/workspace/card-templates-settings.tsx`.
  - `app/(app)/[workspaceId]/[spaceId]/settings/card-templates/page.tsx` (`requireSpaceSettingsPage()`).
  - `app/(app)/[workspaceId]/settings/card-templates/page.tsx` (`requireWorkspaceAdminPage()`).
- Modify:
  - `components/task/create-task-modal.tsx`.
  - `components/space/space-settings-nav.tsx` ("Card templates").
  - `components/workspace/settings-nav.tsx` + `app/(app)/[workspaceId]/settings/layout.tsx`: "Card templates" always; "Integrations" when `showIntegrations={await isGithubWebhooksEnabled()}`.
  - `app/page-auth-guards.test.ts` (the 2 pages).

**Interfaces:**
- Consumes: Task 6 actions, `REQUIRED_FIELD_KEYS`, `headingTexts`; `EpicPicker` (Task 10); `CustomFieldEditor`; `TaskDescriptionEditor` (no `imageUpload`).
- Produces:
  - `CardTemplateEditor({ scope, template | null, type, customFields, onSaved })`:
    - Name `Input`.
    - Body `TaskDescriptionEditor`.
    - "Required sections": a `Checkbox` per heading in the body.
    - "Required fields": `Checkbox`es for Priority, Due date, Assignee, Tags, plus applicable custom fields.
    - Enforce `Switch`, Save.
    - Delete through a `Dialog` (Global Constraints copy).
  - The settings pages show one tab per type (`TaskTypeBadge withLabel`). The project page marks an inherited workspace template with the "Workspace template" badge and lets the user create a project override.
  - Create modal:
    - Loads the effective templates with `listCardTemplatesAction({ projectId })` when it opens.
    - When the Type changes and the description is empty or still equals the previous template's body, it sets the new template body.
    - For enforced templates, it shows a muted "Required: …" line and renders `CustomFieldEditor` for each required custom field, sending `customFields`.
    - An "Epic" row with `EpicPicker` sends `epicId`.
    - Server errors toast.

- [ ] **Step 1: Build** the editor and the two pages, then the nav, then the modal.
- [ ] **Step 2: Static checks.** Run in Docker: `pnpm typecheck && pnpm lint:tokens && pnpm exec biome check <touched files> && pnpm vitest run app/page-auth-guards.test.ts && pnpm test`. Expected: PASS.
- [ ] **Step 3: Manual check** (BrowserOS neo):
  - Create a Bug template with "Steps to reproduce" required and Priority required, with Enforce on.
  - The modal prefills it when the Type is set to Bug.
  - Saving untouched shows the toast listing both. Filling them creates the card.
  - A List quick-add of a Bug shows the toast.
  - A project override wins over the workspace template.
  - A View-only member can't open the page.
  - Dark mode.
- [ ] **Step 4: Commit** `feat(tasks): card template settings and create-modal prefill`.

**Acceptance:** feature 14 is configurable and usable on the web.

---

