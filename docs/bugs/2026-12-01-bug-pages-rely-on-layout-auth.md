# Bug: admin and settings pages relied on their layout for authorization

## Symptom

Orbit (platform admin) pages, workspace settings pages and list settings pages did not check authorization themselves. They were protected only because a parent layout redirected unauthorized users. If a page segment renders without its layout running, the page loads its data and renders for anyone, including users who are not platform admins, workspace admins or list managers.

## Where it happened

Nine Orbit pages relied on `app/(orbit)/layout.tsx:10` (`await requireAdmin()`):

- `app/(orbit)/orbit/page.tsx`
- `app/(orbit)/orbit/email/page.tsx`
- `app/(orbit)/orbit/queues/page.tsx`
- `app/(orbit)/orbit/queues/[name]/page.tsx`
- `app/(orbit)/orbit/integrations/page.tsx`
- `app/(orbit)/orbit/settings/page.tsx`
- `app/(orbit)/orbit/settings/authentication/page.tsx`
- `app/(orbit)/orbit/settings/mcp/page.tsx`
- `app/(orbit)/orbit/settings/notifications/page.tsx`

Two workspace settings pages relied on `app/(app)/[workspaceId]/settings/layout.tsx` (Owner/Admin check):

- `app/(app)/[workspaceId]/settings/general/page.tsx`
- `app/(app)/[workspaceId]/settings/limits/page.tsx`

Two list settings pages relied on `app/(app)/[workspaceId]/[spaceId]/list/[listId]/settings/layout.tsx` (full access on the space). They only checked for a session, not for the permission:

- `.../list/[listId]/settings/general/page.tsx`
- `.../list/[listId]/settings/statuses/page.tsx`

The `generateMetadata` function of the list settings general page also read the list name with no check at all.

## Root cause

In the Next.js App Router, layouts and pages are separate segments. Next.js partial rendering can render a page segment without re-running the layouts above it: a layout does not re-render on client navigation between its child routes, and a page can be requested on its own (for example through an RSC request for that segment). Authorization placed only in a layout therefore does not guarantee the page is protected. Each page must verify access itself.

`app/(orbit)/orbit/users/page.tsx` already called `requireAdmin()`, which made the gap visible: its siblings did not.
