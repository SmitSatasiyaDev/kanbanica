**Task 2 review: Orbit shell** (rendered `feat/single-login` at `0c0f9c1`, plus code read at `535a7dd`)

**Skills used:** none matched. Preloads applied: caveman, web-review, design-critique, accessibility-audit, avoid-ai-design.

**Verdict:** approve with changes. Fix I1 before the PR, because CI will fail on it. I2 to I5 are real but small; only I1 is a must.

## Spec per brief item

- ✅ `orbit-nav.ts`: five groups with labels `null/People/Support/Insights/System`, eleven items in Ruling 13 order, unique hrefs. `isOrbitNavActive` matches on a segment boundary.
- ✅ `OrbitSidebar`: renders as specified, with "Back to app" above the groups and "Admin Console" in the header and the 390 top bar. Sign out goes to `/login`. Rendered: signed out, and a signed-out `/orbit/users?status=banned` went to `/login?next=%2Forbit%2Fusers%3Fstatus%3Dbanned`.
- ✅ Active state, `aria-current="page"` on exactly the active link, and `/orbit/settings/github` keeps Settings active.
- ✅ Keyboard ring: Tab shows a 2px emerald-400 inset ring. A mouse click shows no ring (`:focus-visible` false).
- ✅ Moves and deletions:
  - `app/admin/` and `components/admin/` are gone.
  - No import of `components/admin` remains.
  - No quoted `/admin` UI link remains (only `/api/admin`).
  - The 11 Orbit pages import the moved header.
- ✅ Shared pieces rendered for real. The Audit log page uses them: pagination Next went to "Page 2 of 3", and a forced 403 showed the access-ended alert with Reload.
- ✅ `ImpersonationBanner` renders, and Exit goes to `/orbit/users/<impersonated id>`, then back in as admin. That user page 404s until Task 4.
- ✅ "Admin Console" appears in the workspace sidebar and in the 390 drawer. Clicking it goes to `/orbit` and keeps the Orbit shell. It also appears in `AppShell` at `/dashboard`.
- ✅ Token lint: `lint:tokens` is clean.
- ✅ Tests: 28 of 29 pass. The one failure is I1.
- ❌ `legacy-admin-removed.test.ts` is red on the merged tree (I1).
- ✅ Redirects (Task 1 now merged): `/admin`, `/admin/queues` and `/admin/users/abc?tab=x` all redirect to the Orbit page.
- ✅ Tokens and radius:
  - The sidebar uses raw `slate-*` and `emerald-*` utilities on purpose: the rail is dark in both themes and the look stays by Ruling 13.
  - The hard-coded emerald focus ring is justified on the same grounds.
  - The banner uses `rounded-xl` and `rounded-md`.
  - `OrbitLoadError` sits on `Alert`, which is `rounded-none` app-wide.

## Findings

**Critical:** none.

**Important**

- **I1. CI red on the merged tree.** `app/legacy-admin-removed.test.ts:46` fails on `0c0f9c1`. Offender: `lib/return-path.ts:21` (`"/admin/login"` in the blocked-prefix list) and `:24` (`["/orbit", "/admin"]`). Task 1's file trips Task 2's regex. Fix: exempt `lib/return-path.ts` in the scan, with a comment saying why.
- **I2. Closed mobile drawer is a keyboard trap of invisible stops.** `orbit-sidebar.tsx:92-97`, rendered at 768 and 390. The closed `<aside>` sits at left -240 with 13 focusable controls. It has no `inert` and no `aria-hidden`. Also:
  - The hamburger has no `aria-expanded`.
  - Opening the drawer leaves focus on the hamburger.
  - Escape does not close it (left stayed 0).
  - Fix: add `inert` and `aria-hidden` when closed on small screens, set `aria-expanded`, handle Escape, and move focus in.
  - This was copied from the old sidebar, but it is now shipped in the new component.
- **I3. Rail label contrast is 4.23:1.** Group labels (10px), the "KANBANICA" label (10px) and the email (12px) all use `text-slate-500` on slate-950, measured at 4.23:1, below 4.5:1. The brief prescribed the class, so this is brief-driven. Fix: `text-slate-400` (inactive links measure 7.66:1), and keep the hierarchy through size and caps.
- **I4. `OrbitLoadError` API is too thin for Tasks 4-7.** `orbit-load-error.tsx`. It always offers Reload, even for 404 (`orbitLoadErrorMessage` maps 404 to "Not found."). Rendered on `/orbit/workspaces/nope`: the page returns HTTP 200 with only a red "Not found." bar and a Reload button that cannot help. There is no header, no `h1` and no way back, and the sidebar is the only exit.
  - Fix: switch the action on status: 404 gets a "Back to …" link, and 401 and 403 keep Reload.
  - Also accept an optional `backHref` and `backLabel`.
- **I5. `/dashboard` and `/dashboard/profile` overflow at 390.** `components/scaffold/app-shell.tsx`. The header scrolls to 437px against a 390 viewport, so "Sign out" is clipped. The old "Admin Panel" label already overflowed (415px). The longer label adds about 22px. The mobile nav row also shows a second "Admin Console" link. Fix: let the header wrap or hide the duplicate below `sm`.

**Minor**

- `impersonation-banner.tsx:32`: at 390 the banner shrinks to 330px wide and 116px tall, with the sentence broken over 5 lines. Fix: `w-[calc(100%-2rem)] max-w-fit flex-wrap justify-center`.
- `orbit-pagination.tsx`:
  - `page` is not clamped. A `page` beyond `totalPages` leaves Previous pointing past the end.
  - "Page N of M" has no `aria-live` or `aria-label`.
  - No test file exists for it.
  - The `onPageChange` variant is only safe in a client module. The type union does not enforce that.
- `OrbitFetchError` drops the server's `{ error }` text, and `orbitFetcher` takes no `init` or `signal`. It is enough for the SWR GET use. Tasks 4-7 that need a body or an abort signal will have to widen it.
- Drawer slide `transition-transform duration-200` has no `motion-reduce:` variant (M6, carried over).
- `OrbitLoadError` uses a square `Alert`, not `rounded-xl` (CLAUDE.md UI Consistency). It matches the primitive's other call sites.
- The overview `<title>` says "Orbit | Kanbanica" while the UI says "Admin Console". Cosmetic.
- Docs still name `/admin/login` and `app/admin`. The report already hands this to the docs task: `DEPLOYMENT.md:225,337,349`, `docs/authentication.md:35,147,150,260,271,272,362`.

## Screenshot evidence

- **1440 dark, `/orbit/settings/github`:** five-group rail, with "Back to app" on top and Settings active (emerald tint, left bar, green icon). Footer pinned, no horizontal overflow.
- **1440 light:** the rail stays dark, which is correct. The emerald focus ring is clear on Sign out.
- **390, drawer closed and open (dark):** top bar reads "Admin Console". Drawer is 240px with all five groups and the active item. A backdrop click closes it.
- **390 workspace app:** drawer shows "Admin Console" above the user menu.
- **Shared pieces (prop-driven component wrapper):**
  - Real `OrbitPagination` on Audit log: Previous disabled, "Page 1 of 3", outline buttons.
  - Real `OrbitLoadError` after a forced 403: single-line bar with Reload at 1440.
  - Error text contrast is 5.26:1 dark and 4.83:1 light.
  - I did not render `OrbitLoadError` at 390 in the app: no page has the 390 error state yet. I mocked it with the same class strings and the text wrapped to 2 lines, clear of the button.

## Tasks 5-6 render

- **Pages and widths:** `/orbit`, `/orbit/analytics`, `/orbit/audit-log`, `/orbit/workspaces` and `/orbit/workspaces/ws-rev` at 1440 and 390. Light and dark were each checked on a subset; the rest were measured in dark only.
- **Measurements:** all five returned 200. None had horizontal page overflow, a heading over 2 lines, clipped text or a broken image.
- **Scroll containers:** at 390 the audit-log table (983px) and the workspaces table (560px) scroll inside their containers.
- **Overview:** 8 equal stat tiles, 2-up at 390 and 4-up at 1440. They are asked for by the brief, so the stat-strip tell passes as requested.
- **Force-delete dialog:** trash icon, title, "Type the workspace name" input (labelled), Cancel plus a disabled Delete until the name is typed. Escape closes it.
- **Faults:**
  - M1: the workspaces list says "1 total workspaces" (plural).
  - M2: the workspace detail stat tiles are centered, while Overview and Analytics are left-aligned.
  - M3: the workspace detail has no back link to Workspaces.
  - M4: on audit-log at 390, the Description column is off-screen with no scroll hint.
  - M5: the bad-id state is I4.
- **Not built yet (expected 404 without the Orbit shell):** `/orbit/tickets`, `/orbit/help-center` and `/orbit/users/<id>`.

## avoid-ai-design

- **Tells present, all from the unchanged look or the brief, so they pass under rule 4:**
  - SD4: tracked all-caps labels on 3 or more elements. Five in the rail, from the brief-mandated group-label class (`orbit-sidebar.tsx:116,139`).
  - SD2: near-black rail with one emerald accent. Inferred; Ruling 13 says "the look stays".
  - T1: Inter. It counts only with two other tells, and both are inherited.
- **C9, muted text below AA:** present at 4.23:1 (rendered). Brief-prescribed, but a real failure, so it is listed as I3.
- **K7:** passes. **M6:** present (see Minor).
- **C1, C6, K1, C11, K10, IM4, IM5, F1:** none found. Source grep for `.example`, vendor names and "Admin Panel" is clean.
- **`slop-ok` and `slop-ignore`:** none in the change.
- **Result:** pass.

## Not rendered

- The impersonation start button on the user page (Task 4). I drove it with the API.
- `OrbitPagination` with `hrefFor` (no server caller yet).
- A 401 and a 403 with a real ended session. I forced the 403 with a fetch override.

## Housekeeping

- Teardown: my containers, network and volume are removed, my tab is closed, and no background tasks remain. The worktree `git status` is clean.
- Throwaway stack: used a separate `docker run` pair with a unique port instead of compose, because I had no file-write tool.
- Memory: saved one note, `.claude/agent-memory/anthology-ui-reviewer/reference-review-stack-localhost-no-config-edit.md`. It is git-ignored, so the lead needs `git add -f` to commit it.

Changes: none (no commits). Open questions: none.