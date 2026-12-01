# Solution: every page calls its own authorization guard

## What changed

Each affected page now runs a guard as the first statement of its default export, before any data is read. The layouts keep their own checks unchanged (defense in depth), so an authorized user sees exactly what they saw before.

- Orbit pages (9 pages): `await requireAdmin()` from `@/lib/authz`. A non-admin or banned user is redirected to `/dashboard`, and an anonymous user to `/login`, the same as the Orbit layout. `orbit/settings/page.tsx` was a synchronous component and is now `async`.
- Workspace settings general and limits: `await requireWorkspaceAdminPage(workspaceId)`. No session redirects to `/login`. A user who is not OWNER or ADMIN of that workspace is redirected to `/{workspaceId}`, as in `settings/layout.tsx`.
- List settings general and statuses: `await requireListSettingsPage(workspaceId, spaceId, listId)`. No session redirects to `/login`. A user without `full_access` on the space is redirected to `/{workspaceId}/{spaceId}/list/{listId}`, as in the list settings layout. This replaces the old session-only check on these two pages.
- `generateMetadata` in list settings general now returns `{ title: "List Settings" }` unless there is a session and `canManageListSettings` is true, so the list name is not revealed to users who cannot manage the list.

## Files touched

- New: `lib/page-guards.ts` (`requireWorkspaceAdminPage`, `canManageListSettings`, `requireListSettingsPage`; no `"use server"`), `lib/page-guards.test.ts`, `app/page-auth-guards.test.ts`.
- Edited: the 13 page files listed in the bug doc.

`canManageListSettings` and `requireListSettingsPage` use `getSpacePermission`, which refuses a space that does not belong to the given workspace. An OWNER of workspace A is therefore redirected when the URL points at a space of workspace B.

## Why it works

The check now sits in the same segment as the data access, so it runs on every render of the page, whether or not its layout re-ran.

## Tests

- `lib/page-guards.test.ts` covers no session, non-admin, admin, edit-only, full access, and a cross-workspace space for each guard.
- `app/page-auth-guards.test.ts` reads each of the 13 page sources and asserts it contains its guard call, so a page added or edited later cannot silently lose the guard.
