### Task 5: "Statuses" picker in the create-project dialog

**Files:**
- Modify: `components/workspace/create-space-modal.tsx`
- Modify: `components/workspace/workspace-shell.tsx` (pass the options at the `<CreateSpaceModal` render, ~line 417)

**Interfaces:**
- Consumes: `createSpace(workspaceId, { ..., copyStatusesFrom?: string | null })` from Task 4; `Select`, `SelectTrigger`, `SelectValue`, `SelectContent`, `SelectItem` (`components/ui/select.tsx`, `value` / `onValueChange` as in `components/workspace/invite-link-card.tsx`); `Label`.
- Produces:

```ts
export interface CopyStatusSource { id: string; name: string; logoEmoji: string | null; firstListName: string }
interface CreateSpaceModalProps { onOpenChange: (open: boolean) => void; open: boolean; workspaceId: string; copySources: CopyStatusSource[] }
```

Rules:
- `workspace-shell.tsx` builds `copySources` from its `spaces` prop (active projects the user can access; the server re-checks): `spaces.filter((s) => s.lists.length > 0).map((s) => ({ id: s.id, name: s.name, logoEmoji: s.logoEmoji, firstListName: s.lists[0].name }))`. `s.lists` is in sidebar order, so `lists[0]` is the list whose statuses get copied.
- New field after Visibility: `Label` "Statuses" and a `Select` (trigger `w-full`), value `"default"` by default. Items: `default` -> "Default (Todo, In Progress, Review, Done)", then one item per source, label `` `${logoEmoji ? `${logoEmoji} ` : ""}${name}` ``, value = project id. Hide the field when `copySources` is empty.
- Under the select, a muted hint (`text-base-content/60 text-xs`) only when a project is chosen: "Copies the statuses of the {firstListName} list in {name}."
- Submit passes `copyStatusesFrom: copyFrom === "default" ? null : copyFrom`. Reset to `"default"` after success with the other fields. A server error shows in the existing `toast.error(result.error)`.

- [ ] **Step 1: Implement** the prop, the field and the wiring.
- [ ] **Step 2: Typecheck and lint.** Run in Docker: `pnpm typecheck && pnpm lint:tokens && pnpm exec biome check components/workspace/create-space-modal.tsx components/workspace/workspace-shell.tsx`. Expected: clean (needs Task 4 in the branch).
- [ ] **Step 3: Manual check in the browser (BrowserOS neo) against `pnpm db:local` + `pnpm dev`.** As an Owner: open Create a Project; the Statuses select lists projects with lists; pick one whose first list has custom statuses; create; the new project's board shows those statuses in that order. Pick "Default": the four defaults. Light and dark theme: trigger radius, hover and focus ring match the dialog's other fields. Archive the chosen source project in another tab, then submit: toast "Project to copy statuses from not found" and no project is created.
- [ ] **Step 4: Commit.** `feat(projects): statuses picker in the create-project dialog`.

---

