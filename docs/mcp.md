# MCP Server (External Agent Access)

Status: **built (Phases 0–5, 2026-10-27)** on branch `feat/mcp-server`. Tested end to end with the official MCP SDK client against a local instance. User guide: `docs/mcp-user-guide.md`. Revision 2 of this spec was checked line by line against the code at `3eca52d` (see §10 verification log). Differences found while building are noted in place. Named agents (0.10.0) are in section 13, agent sessions (0.11.0) are in section 14, the card model tools (0.12.0) are in section 15, and the PM agent workflow tools (0.13.0) are in section 16.

Kanbanica exposes a [Model Context Protocol](https://modelcontextprotocol.io) server so a user can work on their Kanbanica tasks from an outside tool — Claude Code, Cursor, or any other MCP client. From that tool the user (or their agent) can:

- see the tasks assigned to them, across workspaces
- read a task: description, status, subtasks, comments, images
- take a task (assign it to themselves)
- change its status or mark it done
- add a comment, optionally with images
- upload a file to the task

The MCP server acts **as the user**. It never has more access than the user has in the web app, and every change goes through the same code as the UI: permissions, activity log, notifications and real-time refresh.

This is not a sync with other systems such as Jira or GitHub. Importing tasks from another system is a separate feature (see `docs/import-export.md`).

---

## 1. Why this needs new work

| Gap | Today |
|-----|-------|
| Authentication | Every route and action calls `auth.api.getSession({ headers })`, which only reads the session cookie. The Better Auth `bearer` plugin is not enabled (`lib/auth.ts:207`). No token login exists. |
| Mutations | Status changes, comments, assignees etc. are **server actions** (`app/actions/*.ts`). Outside clients cannot call them. |
| File reads | `GET /api/files/[...key]` needs the session cookie, so an agent cannot open image URLs. |
| Permission scoping | Many task and comment actions trust the `spaceId` the caller sends and never check the task is in that space (§4.2). The MCP work must not build on that. |

The work: (0) close the permission gap, (1) token login, (2) shared service functions, (3) one MCP endpoint.

---

## 2. Authentication

### 2.1 MVP: personal API tokens

Each user creates tokens on their own page, **API tokens & MCP** (`app/(app)/[workspaceId]/api-tokens/page.tsx`), reached from the bottom-left user menu right after "Notification settings". The page is personal even though its URL has a workspace: any signed-in member can open it, and it returns 404 when `isMcpEnabled()` is false. It holds a permanent "How to connect" card above the token list. `settings/security` is not an option: it is workspace-level and Owner-only.

The client sends:

```
Authorization: Bearer kbn_<random>
```

**Why our own table:** installed `better-auth@1.6.27` has no API-key plugin (no `./plugins/api-key` export). `@better-auth/api-key` (1.7.x) needs `better-auth ^1.7`, so it would force an auth upgrade. A token table is small and follows our schema conventions. Do **not** enable the `bearer` plugin. Keep token auth and session auth fully separate.

**Table `api_token`** (`db/schema/api-token.ts`, exported from `db/schema/index.ts`):

| Column | Type | Notes |
|--------|------|-------|
| `id` | text PK | `crypto.randomUUID()` |
| `user_id` | text, not null, indexed | Plain text column, like `pushSubscription.userId`. Rows are removed by hand in `purgeUser` (see below). |
| `name` | text, not null | label the user gives it ("Claude Code on laptop") |
| `token_hash` | text, not null, unique | SHA-256 hex of the full token. The plain token is never stored. |
| `token_prefix` | text, not null | first 8 chars after `kbn_`, shown in the list |
| `scope` | text, not null | `read` or `write` |
| `workspace_id` | text, FK → `workspace.id` on delete cascade, nullable | `null` = all the user's workspaces |
| `last_used_at` | timestamptz, nullable | written at most once per minute per token |
| `expires_at` | timestamptz, nullable | presets 30 / 90 / 365 days, or never |
| `revoked_at` | timestamptz, nullable | revoke = set this. The row is kept until the user is purged. |
| `created_at`, `updated_at` | timestamptz, not null | standard |

Migration: one additive `CREATE TABLE` (`pnpm db:generate`) plus a sibling `db/migrations/*-migration.test.ts`, like `workspace-max-tasks-migration.test.ts`.

**Token rules** (`lib/api-token.ts`):

- Format: `kbn_` + 32 random bytes, base64url.
- Lookup: hash the presented token, then select by `token_hash` **joined to `user`**. Reject (`401`, one fixed message) when any of these holds:
  - the token is revoked or expired;
  - `user.banned` is true **and** `user.banExpires` is null or in the future.
- The ban is read live on every call because Orbit's `toggleUserBanAction` (`app/actions/orbit-users.ts:51`) sets `banned` but does not delete sessions.
- Max 20 active tokens per user.
- Agent tokens (`api_token.agent_id`) are managed in Workspace Settings → Agents, never on this page; see `docs/agents.md`. They don't count toward the 20-token cap.
- **Guests get no token access.** "Guest" is a role per workspace, not a user type: one person can be GUEST in workspace A and MEMBER in B. So the rule is per workspace, checked live on every call: a token **never** reaches a workspace where its owner's role is `GUEST`.
  - `list_workspaces` leaves those workspaces out, and `resolveTaskContext` returns `null` for their tasks ("Task not found").
  - If a member is changed to guest, token access to that workspace stops at once. If a guest is promoted, it starts.
  - A user can create a token only if they have at least one ACTIVE, non-guest membership in an ACTIVE workspace. Otherwise the API tokens card explains why it is unavailable.
  - The workspace-restriction picker lists only those non-guest workspaces.
  - Why: guests are usually outside people (clients, contractors). A token is long-lived and works outside the browser, and the workspace Owner can neither see nor revoke it. There is also no workspace-level opt-out (§9.3). Letting guests hold tokens would give owners no way to stop a guest pulling every task they can see into an outside tool.
- Workspace and project access are computed live on every call. `removeMember` hard-deletes the `workspace_member` row (`app/actions/workspace.ts:1173`), so access ends at once.
- Audit entries go through `audit()`: `api_token.created` and `api_token.revoked`. They show in the legacy admin audit log only. Orbit has no audit view today.
- **Account deletion:** in `lib/user-deletion.ts` `purgeUser`, add `tx.delete(apiToken).where(eq(apiToken.userId, userId))` next to the `pushSubscription` delete. Update `lib/user-deletion.test.ts` and the "Full transaction order" line in `CLAUDE.md`.

```ts
type Actor = {
  userId: string;
  name: string | null;
  email: string;
  source: "web" | "mcp";
  tokenId?: string;
  scope: "read" | "write";      // web actors are always "write"
  workspaceId: string | null;   // token restriction; null for web
  tokenName?: string;           // the token's own name, base of a default session name
  agent?: ActorAgent;           // agent tokens only; see section 13
  session?: ActorSession;       // the connection's agent session; identity only, see section 14
};
```

**Token UI:**

- The server action returns the plain token **once**. The client holds it only in component state inside a `Dialog`, and drops it when the dialog closes.
- The `Dialog` primitive's overlay **does** close on click (`<DialogOverlay onClick={() => setOpen(false)} />`; `closeOnOutsidePointerDown: false` only affects the floating dismiss hook). So while a token is shown, the card ignores every `onOpenChange(false)`, hides the X button (`showCloseButton={false}`) and prevents Escape. The dialog closes only with an explicit "I've copied it" button.
- Copy button: same pattern as `components/workspace/invite-link-card.tsx:140` (`navigator.clipboard.writeText` + toast).
- Under the token, show the setup snippet (§3).
- The token list (name, prefix, scope, workspace, last used, expires) uses the `Table` primitive, modelled on `components/profile/sessions-card.tsx`.
- Revoke uses the standard confirmation dialog.
- After create or revoke, `router.refresh()`. Don't copy `profile.ts`'s stale `revalidatePath("/dashboard/profile")`.

### 2.2 Later: OAuth (one-click connect)

Claude Code and Cursor accept a custom header, so tokens are enough for the MVP. The claude.ai / Claude Desktop custom-connector flow expects OAuth. For that, add OAuth 2.1 with dynamic client registration. The installed Better Auth ships `better-auth/plugins/mcp`, with no deprecation notice in 1.6.27. The OAuth access token resolves to the same `Actor`, so nothing outside §2 changes.

---

## 3. Endpoint

- **Route:** `app/api/mcp/route.ts`. Add `export const runtime = "nodejs"`. That is the default today, but it must never become Edge: notifications and real-time broadcasts use in-process state (`lib/sse-clients.ts`). No route-name collision exists (only catch-alls are `api/auth/[...all]` and `api/files/[...key]`), and there is no `proxy.ts`/`middleware.ts` that could intercept the route.
- **Library:** `@modelcontextprotocol/sdk` **1.x**, pinned to an exact version. Peers are `zod ^3.25 || ^4`, so our `zod@4` works.
  - Use `McpServer` plus `WebStandardStreamableHTTPServerTransport`, imported from `@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js` (the `.js` suffix is required).
  - Do not use `mcp-handler`: it pins the separate 2.x server package and adds no auth.
  - The repo sets a pnpm `minimumReleaseAge`. Pick a release older than that window, e.g. `1.32.1`. Also add `@cfworker/json-schema` if pnpm reports it as a missing peer.
  - After install, run `pnpm build` once to confirm nothing in the SDK's dependency tree (express, hono) needs an `allowBuilds` entry.
- **Transport:** stateless Streamable HTTP.
  - Create a **new `McpServer` and a new transport for every request**, with `sessionIdGenerator: undefined` and `enableJsonResponse: true`. The SDK forbids reusing a stateless transport.
  - Call `transport.handleRequest(request, { parsedBody, authInfo })`. Pass the body we already parsed for the size check.
- **Methods:** `POST` handles MCP. `DELETE` ends the connection's agent session and answers `204` (section 14). `GET` returns `405` with `Allow: POST, DELETE`.
- **Session header:** the transport is stateless and issues no session id of its own, so on an `initialize` request the route adds an `Mcp-Session-Id` response header with a signed connection id. See section 14.
- **Order of checks on POST:**
  1. `isMcpEnabled()` is false → `404`.
  2. `Origin` header present and its parsed origin ≠ the parsed origin of `env.APP_URL` → `403`. A request with no `Origin` is allowed. MCP clients don't send one.
  3. `Content-Length` > 40 MB → `413`. While reading the body, count bytes and abort past 40 MB (some clients don't send `Content-Length`).
  4. Resolve the token → `401` with `WWW-Authenticate: Bearer` if invalid. The handshake (`initialize`) needs a token too.
  5. `rateLimit(\`mcp:${tokenId}\`, 120, 60_000)` → `429` with `Retry-After`, same pattern as the attachments route.

  `DELETE` runs the same checks 1, 2, 4 and 5 (switch, `Origin`, token, rate limits) before it reads the session header.
- **Reverse proxies:** the nginx example in `DEPLOYMENT.md` has no `client_max_body_size`, so nginx's 1 MB default applies. That already breaks 10 MB attachment uploads today. Add `client_max_body_size 45m;` to the example and a note about Cloudflare's 100 MB limit. The Caddy example has no limit.
- **Platform switch:**
  - Add a column `integration_settings.mcp_enabled boolean not null default true`, like `notificationEmailsEnabled`.
  - Getter: `isMcpEnabled()` in `lib/integration-settings.ts`. Also extend `IntegrationSettingsSummary` with `mcp: { enabled }`.
  - Save path: `saveIntegrationSettingsAction` gets a new `mcp?: { enabled }` section.
  - UI: a new Orbit page `app/(orbit)/orbit/settings/mcp/page.tsx` ("API access (MCP)"), plus an entry in the `SETTINGS_SECTIONS` index. Copy `components/orbit/settings/notification-email-settings-form.tsx`.
  - The setting is read per request (React `cache` only), so a change applies at once.
  - When off, the API tokens & MCP page returns 404 and the user-menu item is hidden.

User setup (shown under a new token):

```bash
claude mcp add --transport http kanbanica https://<APP_URL>/api/mcp \
  --header "Authorization: Bearer kbn_..."
```

---

## 4. Shared core

### 4.1 Task context

`lib/services/task-context.ts`:

```ts
resolveTaskContext(taskId, actor) → {
  taskId, workspaceId, spaceId, listId: string | null, statusId: string | null, title
} | null
```

- Select `task` **left join** `list`, with `notDeleted()`.
- `spaceId = COALESCE(list.space_id, task.space_id)`. This is the same rule as `getTaskLocation` (`app/actions/task.ts:2297`) and the task page. Tasks can have no list: `task.listId`, `task.spaceId` and `task.statusId` are all nullable (`db/schema/task.ts:15-24`), and Sprint view creates tasks with `listId: null`. An inner join would hide these tasks.
- `workspaceId = task.workspace_id` (not null).
- Return `null` when:
  - there is no row;
  - the space is null;
  - the workspace is not `ACTIVE` (the enum is `ACTIVE | DELETING`, and `getWorkspaceMembership` does not check it);
  - `actor.workspaceId` is set and differs;
  - `actor.source === "mcp"` and the actor's role in that workspace is `GUEST` (§2.1).
- Callers turn `null` into "Task not found". The same message covers a trashed task, a missing one, and one the user can't see.

`resolveCommentContext(commentId, actor)` resolves the comment to its task, then calls `resolveTaskContext`.

### 4.2 Permission gap to close first (Phase 0)

These actions check access against the **caller-supplied** `spaceId` (and sometimes `workspaceId`) and never check that the task or comment is in that space:

| Action | Effect today |
|--------|--------------|
| `updateTaskStatus` (`task.ts:866`) | change status of any task in any project. It also logs activity and notifies, even when the update matched 0 rows. |
| `getTaskDetail` (`task.ts:342`) | read any task |
| `getTaskComments`, `createComment`, `deleteComment`, `resolveComment`, `unresolveComment`, `toggleReaction` (`comment.ts`) | read or act on any task's comments. `createComment` doesn't even check the task exists or that `parentCommentId` belongs to it. `deleteComment` lets full-access in *any* space delete any comment. |
| `addAssignee`, `removeAssignee`, `addWatcher`, `removeWatcher`, `toggleWatcher` (`task-assignee.ts`) | change people on any task |
| `startTimer`, `stopTimer`, `logTime`, `setTimeEntryNote`, `deleteTimeEntry` (`time-tracking.ts`) | log time on any task |

`editComment` is author-only (low risk), but it is fixed the same way. `bulkAssignTasks` and `bulkUpdateStatus` already scope by space. Re-check them for tasks whose `task.space_id` is null.

**Fix:** each action resolves the context from `taskId` / `commentId` with `resolveTaskContext` / `resolveCommentContext`, and **ignores** the caller's `workspaceId` / `spaceId` / `listId`. Keep the function signatures so no UI caller changes. Don't reject on mismatch: open panels can hold stale props after `moveTask`, and rejecting would show users errors where today they see none. Permission, notifications, activity and `refreshWorkspace` then all use the real location. Always call `refreshWorkspace` with the `taskId`. Today `task-assignee.ts` skips the refresh when `listId` is null.

**Status validation in the web path:** check that the target status's list is in the **same space** as the task. Do **not** require the task's own list. The Sprint board shows statuses from every list in the sprint and assigns them across lists (`sprint.ts:1085`, `sprint-list-view.tsx:1698`). A strict check would break it. The same-space check matches `bulkUpdateStatus`.

### 4.3 Permission levels

These follow the helpers exactly as they behave today:

- **View** = `canAccessSpace(userId, workspaceId, spaceId)`. This covers Owner/Admin, public spaces for members, and explicit spaces for guests.
- **Edit** = `getSpacePermission(...) ≥ "edit"`. Note that a plain member of a public space with no `space_member` row gets `null` and cannot edit (`permissions.test.ts:154`). MCP inherits this, the same as the web.
- **Upload** (attachment or comment image) = an ACTIVE workspace member who is not GUEST, plus View. This matches `POST /api/tasks/[taskId]/attachments`. On the web a guest can comment but cannot attach images. Over MCP, guests have no access at all (§2.1).
- **Status change** = **Edit**, on the web and over MCP. Today `updateTaskStatus` only checks View. That is a bug, fixed in Phase 0 (§7.4).

### 4.4 Services

```
lib/services/
├── task-context.ts       ← resolveTaskContext, resolveCommentContext
├── task-service.ts       ← listMyTasks, searchTasks, getTask, listTaskStatuses, setTaskStatus, completeTask, assignTask
├── comment-service.ts    ← listComments, createComment
└── attachment-service.ts ← uploadAttachment, readAttachment
```

Rules for every service function:

1. Get the context from `resolveTaskContext`, never from arguments.
2. Check the permission level in §5.1 using §4.3.
3. Keep every side effect: `writeActivityLog`, `createNotifications`, `refreshWorkspace`. None of them read request headers or session (checked), so they work from a route handler. Add `source: actor.source` to activity `meta`. The feed ignores unknown meta keys. Known quirk: the Space Activity search does `meta::text ILIKE`, so a search for "mcp" matches MCP rows.
4. Return `{ error }` with fixed messages only.

The server actions become thin wrappers: session → `Actor { source: "web", scope: "write", workspaceId: null }` → service. The attachments route POST calls `attachment-service.uploadAttachment`. Read scope and the token's workspace restriction are enforced in the MCP layer (scope) and in `resolveTaskContext` (workspace). Existing tests mock module paths such as `@/lib/permissions` and `@/lib/activity-log`. Services import those same paths, so the mocks still apply.

---

## 5. Tools

Tools only, no MCP resources or prompts. Client support is best for tools.

### 5.1 Tool list

| Tool | Input | Returns | Needs |
|------|-------|---------|-------|
| `list_workspaces` | — | `[{ id, name }]`. ACTIVE memberships in ACTIVE workspaces, after the token restriction. | read |
| `list_my_tasks` | `workspaceId?`, `includeCompleted?` (false), `statusRoles?` (1-9 roles), `waitingOnMe?`, `limit?` (50, max 200), `cursor?` | `{ items: [{ id, number, title, type, status{ id, name, type, role }, priority, dueDate, project, list, workspace, url }], nextCursor }` (since Phase 5; was a bare array; `type` since 0.12.0; `status.role`, `statusRoles` and `waitingOnMe` since 0.13.0, §16.3). With `waitingOnMe`, each item also has `waiting` | read · view |
| `search_tasks` | `workspaceId`, `query` (≥ 2 chars; also matches the external ref), `projectId?`, `includeArchived?` (false), `limit?` (25, max 100), `cursor?` | `{ items, nextCursor }`, same item shape plus `externalRef` | read · view |
| `get_task` | `taskId` **or** `workspaceId` + `number`, `commentsCursor?` | title, `type`, `externalRef`, description (Markdown), status (`{ id, name, type, role }`), priority, due dates, assignees, `agentAssignees` (§14), subtasks, tags, `links` and `externalLinks` (§15), 20 comments (Markdown) plus `commentsNextCursor`, attachments `[{ id, fileName, mimeType, size, isImage }]`, `url`. Every comment author (and reply author) also has `isMe`, `isOwner` and `sameOwner` (§16.1) | read · view |
| `get_attachment` | `attachmentId` | images → MCP `image` content (base64). Other files → `resource` content (base64 blob) up to 5 MB, else an error with the file name and size. | read · view |
| `list_task_statuses` | `taskId` | the task's list statuses, `[{ id, name, type, role }]`, ordered by `orderIndex` | read · view |
| `set_task_status` | `taskId`, `statusId` | new status. A move into a status with role `waiting_on_owner` sends the "Waiting on you" notification (§16.8) | write · **edit** |
| `complete_task` | `taskId` | new status: the first status with role `done` by `orderIndex` of the task's list, else the first `CLOSED` status (so a Cancelled status that sits earlier on the board no longer wins). Every list has at least one `CLOSED` status (new lists are seeded with one, and `lib/services/status-service.ts` refuses to retype or delete the last one, under a lock on the list row). | write · **edit** |
| `assign_task` | `taskId`, `userId?` (default me), `unassign?` | assignee list | write · edit |
| `add_comment` | `taskId`, `text` (Markdown), `images?` (§5.4), `parentCommentId?` | `{ commentId, url }` | write · view. With images: upload rule (§4.3). |
| `upload_attachment` | `taskId`, `fileName`, `dataBase64` | `{ attachmentId, fileName, size }` | write · upload rule |
| `start_session` | `name?` (1-60), `label?` (up to 200) | `{ sessionId, name, label, renamed }` | write token · a session (§14) |
| `end_session` | — | `{ ended }` | write token (§14) |
| `assign_agent` | `taskId`, `unassign?` | `{ changed, agentAssignees }` | write · edit · an agent identity (§14) |
| `list_agent_tasks` | `includeCompleted?` (false), `limit?` (50, max 200), `cursor?` | `{ items: [list_my_tasks fields + working], nextCursor }`; the items carry `type` since 0.12.0 | read · an agent identity (§14) |
| `start_work` | `taskId`, `note?` (up to 280) | `{ resumed }` | write · **edit** · an agent identity (§14) |
| `stop_work` | `taskId` | `{ stopped }` | write · view · an agent identity (§14) |
| `list_tasks` | exactly one of `workspaceId`, `projectId`, `listId`, plus filters (§15.2) | `{ items, nextCursor }` | read · view |
| `list_tags` | `workspaceId`, `query?`, `limit?` (100, max 200), `cursor?` | `{ items: [{ id, name, color }], nextCursor }` | read · member of the workspace |
| `set_task_tags` | `taskId`, `add?`, `remove?`, `createMissing?` | `{ tags: string[], changed }` | write · **edit** |
| `link_tasks` | `taskId`, `targetTaskId`, `type` (`blocks`, `blocked_by`, `relates_to`, `duplicate_of`) | `{ changed, links }` | write · **edit** (and edit on the target for `blocks`) · view on the target |
| `unlink_tasks` | same as `link_tasks` | `{ changed, links }` | write · same as `link_tasks` |
| `add_external_link` | `taskId`, `url`, `kind?`, `title?`, `state?` | `{ created, link }` | write · **edit** |
| `remove_external_link` | `taskId`, exactly one of `linkId`, `url` | `{ removed }` | write · **edit** |
| `whoami` | — | `{ user: { id, name, email }, agent: { id, name } \| null, session: { id, name, label, parentAgentId } \| null, scope, workspaceId }` | read (any token) |
| `update_comment` | `commentId`, `text` (Markdown, 1-50,000) | `{ commentId, changed, url }` | write · view · own comments only |
| `edit_task_description` | `taskId`, exactly one of `append` (Markdown) or `section: { heading, content, mode? }` | `{ changed, outcome, url }` | write · **edit** |

Phase 5 added `list_projects`, `list_lists`, `list_members`, `create_task`, `create_subtask`, `update_task`, `list_notifications`, `mark_notifications_read` and `get_current_sprint`. They are specified in §11.1. Phase 6 added `list_statuses`, `create_project`, `create_list`, `create_status`, `update_status` and `delete_status`, specified in §12 (26 tools in total). `reorder_statuses` makes 27. Release 0.11.0 adds the six agent session tools (§14), for 33 tools in all. Release 0.12.0 adds the last seven rows of the table above (`list_tasks`, `list_tags`, `set_task_tags`, `link_tasks`, `unlink_tasks`, `add_external_link`, `remove_external_link`, specified in §15), for 40 tools. Release 0.13.0 adds the last three rows (`whoami`, `update_comment`, `edit_task_description`, specified in §16), for **43 tools in all**.

Notes:

- **Listless tasks:**
  - `get_task` works for them.
  - `list_task_statuses`, `set_task_status` and `complete_task` return "This task is not in a list, so it has no statuses."
  - `list_my_tasks` and `search_tasks` skip them, same as the web My Tasks page and search today (both inner-join the status).
- **MCP status rule:** stricter than the web. `statusId` must belong to the task's own list, which matches what `list_task_statuses` returns.
- **`listMyTasks`:** built from `getMyTasks` (`app/actions/my-tasks.ts`), plus a workspace filter and a limit in SQL. Today there is no limit, and completed tasks are filtered in JS.
- **`searchTasks`:** built from `globalSearch` (`app/actions/search.ts:120`). Today it has a hard-coded 25 cap, top-level tasks only, includes archived tasks, and filters by `filters.space`. The service adds `limit` and `includeArchived`.
- **Task numbers:** `seqNumber` is allocated per workspace under a row lock (`lib/workspace-limits.ts:76`), so it is unique in practice, but there is no DB unique index. Add an index on `(workspace_id, seq_number)` in the Phase 1 migration (non-unique, safe), so `get_task` by number is not a scan. The UI shows numbers as `#123`, and responses use the same form.
- **`url`:** `${env.APP_URL}/${workspaceId}/task/${taskId}`.
- **Files of a deleted comment:** when a comment is deleted but one of its files could not be removed from storage, the attachment row is kept. `get_task` does not list that file, and `get_attachment` answers "Attachment not found" for it. The daily `trash.auto-purge` job retries the removal (`docs/trash.md`).
- **Phase 2 candidates:** timer tools. (`create_task` and `update_task` shipped in Phase 5.)
- **Never exposed:** bulk operations, the Trash and settings. Delete and archive tools exist only where they enforce exactly the matching web action's permission and safeguards (today: `delete_status`, section 12). Members are read-only through `list_members`.
- **Removing links and tags.** `unlink_tasks`, `remove_external_link` and `set_task_tags` (with `remove`) delete link and tag rows, but they are not delete tools: nothing is lost that one call can't put back, like `assign_task` with `unassign`. They need Edit, the same level the web actions need, are not marked `destructiveHint`, and count against `mcp:write` only (§15.6). `set_task_tags` with `createMissing: true` also counts against `mcp:create` and `mcp:create-hour`.

### 5.2 Tool descriptions and annotations

Write each description for the model reading it: what it does, when to use it, what not to do. Mark read tools `readOnlyHint: true` and write tools `destructiveHint: false`, except `delete_status`, which is `destructiveHint: true`. Mark `set_task_status`, `complete_task`, `assign_task`, `assign_agent`, `start_work`, `stop_work`, `end_session`, `update_task`, `update_status`, `mark_notifications_read`, `set_task_tags`, `link_tasks`, `unlink_tasks`, `add_external_link`, `remove_external_link` and `update_comment` `idempotentHint: true`. `edit_task_description` is a write tool with `destructiveHint: false` and **no** `idempotentHint`: a second append adds the text again. `whoami` is a read tool (`readOnlyHint`). A write tool called with a `read` token returns `isError` "This token is read-only."

### 5.3 Text format (Markdown ↔ Tiptap)

Comments are stored as Tiptap JSON objects. Descriptions are stored as either a JSON string or an object, so always pass them through `toTiptapDoc()` (`lib/notes.ts:11`) first.

**In (`add_comment.text`)**, `lib/mcp/markdown-to-tiptap.ts`:

- Parse with `markdown-it` (new dependency, `html: false`). Use only its token stream and map tokens to Tiptap nodes ourselves. No markdown library is installed today.
- Emit only nodes the comment editor registers: StarterKit + Mention + NoteImage + Link (`task-activity-feed.tsx:322`, renderer `:680`).
  - Nodes: `doc`, `paragraph`, `text`, `hardBreak`, `heading` (1-6), `blockquote`, `bulletList`, `orderedList` (`start`), `listItem`, `codeBlock` (`language`), `horizontalRule`, `noteImage`.
  - Marks: `bold`, `italic`, `strike`, `code`, `link` (`href` only), `underline`.
- **Never** emit `noteFile`, `taskList` or tables: comments can't render them.
- Unsupported Markdown (tables, raw HTML, images-by-URL) becomes plain text.
- Link `href` must match `/^(https?:|mailto:)/i`, the same `SAFE_LINK` rule as `lib/comment-clipboard.ts:40`. Otherwise the text stays without a link.
- Mentions are not parsed in the MVP, so watchers are notified but `@name` is not.

**Validation:** `lib/mcp/tiptap-validate.ts` walks the produced doc and rejects any node, mark or attribute outside that allowlist. `createComment` does no shape validation of its own, so this is the only guard.

**Out (`get_task`)**, `lib/mcp/tiptap-to-markdown.ts`:

- A pure walker, using the traversal in `lib/comment-clipboard.ts` as the model.
- It handles the comment nodes above, plus description-only nodes: `taskList`/`taskItem` → `- [ ]`/`- [x]`, `textAlign` ignored, `noteFile`.
- `noteImage` / `noteFile` become `![alt](attachment:<attachmentId>)` / `[fileName](attachment:<attachmentId>)`. The agent fetches the bytes with `get_attachment`. We never hand out `/api/files` URLs, because they need a browser cookie.
- Mentions become `@label`.

Both converters are pure and unit-tested (round trip for the supported subset).

### 5.4 Images in comments

`add_comment.images`: up to **5** items, each `{ dataBase64, alt? }`. Each image is at most 10 MB decoded (`MAX_FILE_SIZE`, `lib/storage.ts:159`), and about 30 MB per call in total because of the 40 MB body limit.

Flow, in `comment-service.createComment`:

1. **Permission.** Run the upload rule (§4.3) before decoding anything.
2. **Decode and check the type from bytes.** Read the magic bytes (`lib/mcp/image-check.ts`):
   - PNG `89 50 4E 47`
   - JPEG `FF D8 FF`
   - GIF `GIF8`
   - WebP `RIFF....WEBP`

   Anything else, including SVG, is refused. The client sends no MIME type or file name. The stored `mimeType`, the file extension and the name (`image-1.png` …) all come from the sniffed type.
3. **Generate ids up front.** Create the comment id and one attachment id per image.
4. **Upload to storage.** Store each image at `attachments/{workspaceId}/{taskId}/{attachmentId}/image-{n}.{ext}` with `storage.upload(key, buffer, { contentType })`.
5. **One DB transaction.** Insert the comment (body = converted Markdown + one top-level `noteImage` node per image, `attrs: { fileKey, attachmentId, alt }`). Insert the `task_attachment` rows with `isInline: true` and **`commentId` already set**.

   Why this order: the web path inserts inline rows with `commentId: null` and links them later. Meanwhile, saving a task description deletes every inline `commentId IS NULL` row the description doesn't reference (`app/actions/task.ts:733-770`), so a description save in that gap would delete the new images. Our rows are never unlinked, so that sweep can't touch them.
6. **On failure.** If any upload or the transaction fails, delete the storage files already uploaded for this call, then return an error. No half-posted comment and no orphan files.
7. **After commit.** Write the activity log and send notifications, exactly as `createComment` does now (one `comment_added` event; inline images make no event of their own).

`upload_attachment` follows the same path for one file with `isInline: false`. It accepts any type up to 10 MB, like the web upload. The stored name is sanitized to `[a-zA-Z0-9._-]`, and names made only of dots are replaced with `file`. Its activity row and assignee notification match the web route.

---

## 6. Security

- **The token is the user.** A `write` token can do everything these tools allow. The UI recommends `read` scope, a workspace restriction and an expiry.
- Tokens are stored as SHA-256 hashes only and shown once. Bans are checked live.
- Every call resolves the task's real location (§4.1) before any permission check. Hiding a tool is never the check.
- Errors leak nothing. "Task not found" covers missing, trashed, other workspace and no access.
- `notDeleted()` is in every read. Trashed tasks are invisible.
- **Prompt injection:** task text comes from other people. Tool output wraps user content in clearly labelled fields (`"description": …`, `"comments": [{ "author", "body" }]`) and never puts it in tool descriptions. The user docs say an agent should confirm before following instructions found inside a task. The narrow set of write tools, with no bulk tools, limits the damage.
- Rate limit per token (§3). Uploads also count against the existing `task-attachment:${userId}` bucket (60/min). The limiter is in-memory and pinned on `globalThis`, which fits the single-instance deployment (`DEPLOYMENT.md`).
- Logging: token id, user id, tool name, duration, result. Never arguments or file bytes.

---

## 7. Existing issues found during review (not needed for MCP, recommended)

1. **`/api/files/[...key]` checks login only. Confirmed in the browser on 2026-10-27.**
   - Setup: a local instance with Alice (owner of workspace Alpha Co) and Bob (a new account, no membership anywhere). Alice uploaded a PNG to a task in a private project.
   - Signed in as Bob, `GET /api/files/<alice's key>` returned **200** and the full file. In the same session, `GET /api/tasks/<task>/attachments` correctly returned **403**. Logged out, the file returned **401**.
   - Impact: storage keys contain random ids, so they can't be guessed. But anyone with an account can open any file link they ever got: a removed member, an ex-guest, or someone a link was forwarded to. Access is never re-checked.
   - Fix: resolve the key to its `task_attachment` / channel attachment / avatar row and check access to that row's task or channel. Avatars stay readable by any signed-in user. MCP does not use this route.
2. **SVG scripts run on the app's origin. Confirmed in the browser on 2026-10-27.**
   - Alice uploaded an SVG containing `<script>` through the normal attachments endpoint (inline=true). It was accepted with **200**.
   - Opening its `/api/files/...` URL served it as `image/svg+xml`, `Content-Disposition: inline`, with no `X-Content-Type-Options` and no CSP. **The script ran** on `http://localhost:3100`: it changed `document.title` and read `document.cookie`. A same-origin `fetch("/api/tasks/<id>/attachments")` from inside the SVG returned **200** with the task's file list.
   - Impact: any member who can upload can plant a file that acts with the session of whoever opens it, a teammate or an admin.
   - Fix: refuse active types on upload (SVG, HTML, XML), or store them as download-only. Add `X-Content-Type-Options: nosniff` and `Content-Security-Policy: sandbox` to every file response. Serve anything that isn't PNG / JPEG / GIF / WebP / PDF as `Content-Disposition: attachment`.
3. **The nginx example breaks uploads over 1 MB** (§3).
4. **View-only members can change status (bug, decided 2026-10-27).** `updateTaskStatus` checks View, while `bulkUpdateStatus` checks Edit. The task panel's status Select is not gated by `canEdit`. **Decision: status change needs Edit everywhere.** Fixed in Phase 0: the action requires Edit, and every status control is disabled when `canEdit` is false. Before changing anything, check each status control (panel, task page, list row, board card drag, subtask row, sprint board). **Done in Phase 0** and checked in the browser: a view-only member sees status disabled and cannot drag cards, and the server refuses the change. Follow-up: on the full task page, the priority, date and assignee pickers still open for view-only members. The server refuses the change, so this is UI only.
5. **Most docs listed in `CLAUDE.md`'s Feature Docs table don't exist** (`permission-model.md`, `settings.md`, `realtime.md`, …). This spec cites code instead.

---

## 8. Implementation plan

Each phase ships on its own and is additive. Every phase ends with `pnpm test`, `pnpm lint`, `pnpm lint:tokens` and `pnpm build` passing.

### Phase 0: permission fix (no MCP code)
1. `lib/services/task-context.ts`: `resolveTaskContext`, `resolveCommentContext` (§4.1).
2. Rewire every action in the §4.2 table to derive the context and ignore caller location arguments. Signatures stay the same. Add the web status rule (same space). `updateTaskStatus` requires Edit, and status controls are disabled when `canEdit` is false (§7.4).
3. Tests (mocked DB, existing Vitest pattern from `app/actions/trash.test.ts`):
   - the cross-project status change, comment and assign are refused;
   - a status from another space is refused, while a status from another list in the same space works (sprint board);
   - a listless task works;
   - a stale `listId` from the caller still updates the right task.
4. Bug docs: `docs/bugs/2026-10-27-bug-task-actions-trust-caller-space.md` + `...-solution-...`.

**Done when:** all web flows behave the same (manual pass: List, Board, Sprint drag, task panel, task page, comments, assignees, timer), and the new tests pass.

### Phase 1: tokens
1. `db/schema/api-token.ts` + migration + migration test. Same migration: add the `(workspace_id, seq_number)` index on `task`, and `integration_settings.mcp_enabled`.
2. `lib/api-token.ts`: create (returns the plain token once), resolve (hash lookup, user join, ban, expiry, revoked), revoke, throttled `last_used_at`.
3. `app/actions/api-token.ts`: list / create / revoke own tokens. Audit entries.
4. `components/profile/api-tokens-card.tsx` (on `app/(app)/[workspaceId]/api-tokens/page.tsx`), plus the one-time token dialog (§2.1). Primitives only.
5. `purgeUser` + its test + the CLAUDE.md account-deletion line.
6. `isMcpEnabled()`, the summary field, the save-action section, the Orbit page.
7. Tests: hash-only storage; revoked / expired / banned (with and without `banExpires`) rejected; 20-token cap; scope and workspace stored correctly.

**Done when:** a user can create, copy and revoke a token, an admin can toggle MCP, and account deletion removes tokens.

### Phase 2: shared services
1. `lib/services/*` (§4.4), built from `getMyTasks`, `globalSearch`, `getTaskDetail`, `getTaskComments`, `updateTaskStatus`, `addAssignee`/`removeAssignee`, `createComment` and the attachments route POST.
2. Server actions and the attachments POST become thin wrappers.
3. `createComment` in the service supports the "pre-linked inline attachments in one transaction" path (§5.4 step 5). The web path keeps its current flow.
4. `source` in activity meta.

**Done when:** the existing tests pass unchanged, and the manual web pass from Phase 0 is unchanged.

### Phase 3: MCP endpoint
1. Add `@modelcontextprotocol/sdk` (exact 1.x version, §3) and `markdown-it`. Run `pnpm build` to check `allowBuilds`.
2. `lib/mcp/`: `server.ts` (per-request `McpServer` + tool registration), `markdown-to-tiptap.ts`, `tiptap-to-markdown.ts`, `tiptap-validate.ts`, `image-check.ts`.
3. `app/api/mcp/route.ts` (§3 check order).
4. Tests:
   - each tool, the happy path;
   - each tool, denied for: guest (every tool, including `list_workspaces` leaving the workspace out), view-only (write tools), public-space member without a row (edit tools), other workspace, read token;
   - a user who is a guest in A and a member in B sees only B;
   - listless task;
   - image check rejects SVG, wrong bytes and over 10 MB;
   - rollback deletes uploaded files when the transaction fails;
   - converter round trips;
   - the validator rejects an unknown node or an unsafe link.
5. `DEPLOYMENT.md`: `client_max_body_size 45m;` and the Cloudflare note.
6. Manual acceptance against a local DB (`pnpm db:local`) with Claude Code:
   - connect with `claude mcp add`;
   - list my tasks;
   - get a task with an image in its description, and fetch the image via `get_attachment`;
   - comment with two screenshots;
   - complete the task.

   Check: an open Board updates live, watchers get notified, the activity feed shows the events, a revoked token gets `401` at once, and turning MCP off in Orbit gets `404`.

### Phase 4: docs and later work
1. User guide (create a token, connect Claude Code / Cursor, safety notes). Add this doc to the CLAUDE.md Feature Docs table, plus a short CLAUDE.md "MCP" section with the rules in §4.
2. Later: OAuth (§2.2), timer and task-creation tools, a "via MCP" badge (reads `meta.source`), the §7 fixes if not done.

---

## 9. Decisions (2026-10-27)

1. **Status permission:** Edit is required on the web and over MCP. The current View check is a bug, fixed in Phase 0 (§7.4).
2. **Guest tokens:** guests get **no** token access, per workspace (§2.1).
3. **Workspace-level opt-out:** no. Only the platform switch (§3).
4. **§7 fixes 1-2 (file access, SVG):** first reproduce both in the browser (BrowserOS Neo) against a local instance. Fix only after they are confirmed, as their own task with `docs/bugs/` pairs. **Both reproduced on 2026-10-27 (details in §7).** Fixes are not started yet.

---

## 10. Verification log (2026-10-27, `3eca52d`)

| Claim the plan relies on | Evidence | Result |
|---|---|---|
| Nothing intercepts `/api/mcp` | no `proxy.ts`/`middleware.ts`; catch-alls only under `api/auth`, `api/files` | OK |
| No framework body cap on route handlers | `next.config.mjs` has no body-size settings | OK (nginx example needs a fix) |
| SDK fits a Next route handler | `WebStandardStreamableHTTPServerTransport.handleRequest(Request) → Response`, stateless via `sessionIdGenerator: undefined` | OK |
| SDK works with `zod@4` | peer `zod ^3.25 \|\| ^4.0` | OK |
| No API-key plugin in installed Better Auth | no `./plugins/api-key` export; `@better-auth/api-key` needs `^1.7` | OK, own table |
| `banned` / `banExpires` columns exist | `db/schema/auth.ts:16-21` | OK, checked live |
| Tasks may have no list | `task.listId`/`spaceId`/`statusId` nullable; `getTaskLocation` uses `COALESCE` | Left join |
| Every list has a CLOSED status | `lib/services/status-service.ts` (last-CLOSED guards in `updateStatus` and `deleteStatus`, list-row lock) | OK for `complete_task` |
| Sprint board uses statuses across lists | `sprint.ts:1085`, `sprint-list-view.tsx:1698` | Web rule = same space |
| Side-effect helpers need no request context | no `headers()`/`cookies()` in activity-log, notifications, realtime | OK |
| Inline images: storage key in `fileKey`, top-level block node | `hooks/use-note-image-upload.ts`, `note-image.tsx` | OK |
| Description save deletes unlinked inline images | `task.ts:733-770` | Pre-linked rows (§5.4) |
| `/api/files` needs a cookie | `app/api/files/[...key]/route.ts:10` | Images via `get_attachment` |
| `storage.upload` accepts Buffer | files-sdk `Body` type | OK |
| Dialog can't be dismissed by an outside click | `components/ui/dialog.tsx:173` | **Wrong** (found in Phase 1): the overlay closes on click. The token card blocks every close while the token is shown |
| Integration settings apply at once | `getRow` uses React `cache` only | OK |
| Account deletion is manual per table | `lib/user-deletion.ts:70-120` | Add explicit delete |
| Tests mock the DB | `vitest.config.ts`, `trash.test.ts` | Service-level mocks + manual acceptance |
| Single-instance deployment | `DEPLOYMENT.md`, Docker image runs `node server.mjs` | In-memory rate limit OK |

---

## 11. Phase 5: more tools, mentions, paging, shared rate limits (decided 2026-10-27)

### 11.1 New tools

| Tool | Input | Returns | Needs |
|------|-------|---------|-------|
| `list_projects` | `workspaceId?`, `includeArchived?` (false), `cursor?`, `limit?` | `{ items: [{ id, name, workspaceId, isPrivate, isArchived }], nextCursor }`, i.e. the projects the actor can see (`getAccessibleSpaceIds`; archived via `archivedOnly`) | read · view |
| `list_lists` | `projectId`, `includeArchived?` (false), `cursor?`, `limit?` | `{ items: [{ id, name, projectId, isArchived }], nextCursor }` | read · view |
| `list_members` | `workspaceId`, `query?` (name/email contains), `cursor?`, `limit?` | `{ items: [{ userId, name, email, role }], nextCursor }`: ACTIVE members, same data the web members list shows | read · member of the workspace |
| `create_task` | `listId`, `title` (1-500), `description?` (Markdown), `type?`, `priority?`, `startDate?`, `dueDate?` (`YYYY-MM-DD`), `statusId?` (from that list), `assigneeIds?`, `externalRef?`, `tags?`, `assignSelf?` (default true, §14), `notify?` (default true, §16.4). `type`, `externalRef` and `tags` since 0.12.0 (§15.1) | the task card (`id`, `number`, `numberLabel`, `title`, `type`, `externalRef`, `archived`, `status`, `priority`, `startDate`, `dueDate`, `project`, `list`, `workspace`, `url`) plus `created` | write · edit on the list's project |
| `create_subtask` | `parentTaskId`, `title`, `description?`, `statusId?`, `type?`, `priority?`, `startDate?`, `dueDate?`, `assigneeIds?`, `externalRef?`, `tags?`, `assignSelf?` (default true, §14), `notify?` (default true, §16.4). `statusId`, `type`, `externalRef` and `tags` since 0.12.0 (§15.1) | the new subtask, same shape as `create_task` | write · edit |
| `update_task` | `taskId` + any of `title`, `description` (Markdown, replaces the whole description), `type`, `priority`, `startDate`, `dueDate` (`null` clears), `externalRef` (`null` clears) | the updated task card | write · edit |
| `list_notifications` | `unreadOnly?` (true), `workspaceId?`, `cursor?`, `limit?` | `{ items: [{ id, type, title, body, isRead, createdAt, workspaceId, task: { id, number, url } \| null }], nextCursor }` for the actor only, honouring the token's workspace restriction and the guest rule | read |
| `mark_notifications_read` | `ids?` or `all: true` (+ `workspaceId?`) | `{ marked }`, only the actor's own notifications | write |
| `get_current_sprint` | `projectId`, `cursor?`, `limit?` | `{ sprint: { id, name, goal, startDate, endDate, status } \| null, tasks: { items, nextCursor } }`. "Current" = the project's `ACTIVE` sprint; if none, `sprint: null` and the next `PLANNED` sprint by `startDate` in `upcoming` | read · view |

Rules:
- `create_task` / `create_subtask` reuse the web `createTask` / `createSubtask` core through new services (`task-service.createTask`, `createSubtask`). That includes **`requireTaskCapacity` as the first statement of the inserting transaction**, assignee validation, the `task_created` fan-out (opt-in trigger), `task_assigned` for assignees and `mention_description` for mentions. Since 0.13.0, `notify: false` skips all three notices (§16.4). The web actions become thin wrappers like in Phase 2.
- Status and assignees are not part of `update_task`; `set_task_status` and `assign_task` do that.
- Dates are calendar days (`docs/due-dates.md`): validate `YYYY-MM-DD` with the existing helpers, never `new Date("YYYY-MM-DD")`.
- `update_task.description` replaces the description. Saving a description deletes inline attachments it no longer references (`updateTask` sweep). So the Markdown converter must turn `![alt](attachment:<id>)` back into a `noteImage` node and `[name](attachment:<id>)` into a `noteFile` node, for ids that are inline attachments **of the same task**. Unknown ids are dropped to plain text. An agent that reads a description with `get_task` and writes it back unchanged must keep every image. Descriptions also allow `taskList`/`taskItem` (`- [ ]` / `- [x]`). Comments still don't.

### 11.2 Real mentions

- Syntax in `add_comment.text` and in descriptions: `<@userId>`, with the id taken from `list_members`. The converter emits a `mention` node `{ id, label: user's name, mentionSuggestionChar: "@" }` only if the user is an ACTIVE member of the task's workspace **and** can see the task's project (`canAccessSpace`). Otherwise it emits plain text `@name` (or the raw text), so nobody outside the task is notified.
- Notifications then come from the existing paths: `extractMentionIds` → `mention_comment` / `mention_description`.
- A bare `@name` stays plain text. Tool descriptions tell the agent to look up `list_members` and use `<@userId>`.
- `get_task` output renders mentions as `<@userId|Name>`, so a round trip keeps them.

### 11.3 Paging

- Every list tool takes `cursor?` + `limit?` and returns `{ items, nextCursor }` (`nextCursor: null` at the end). This applies to `list_my_tasks`, `search_tasks`, `list_projects`, `list_lists`, `list_members`, `list_notifications` and the `get_current_sprint` tasks. `get_task` takes `commentsCursor?` for older comments.
- The cursor is opaque base64url JSON of a keyset position (for example `{ createdAt, id }` or `{ name, id }`), never a bare offset. Invalid or tampered cursors → `isError` "Invalid cursor".
- Default limit 50, max 200 (search max 100).
- Breaking change for `list_my_tasks` / `search_tasks` output (array → `{ items, nextCursor }`). This is acceptable because nothing has been released yet.

### 11.4 Shared rate limits

The Phase 3 limiter was in memory: per process, reset on restart, and per token only.

- New table `rate_limit_counter (key text, window_start timestamptz, count int, primary key (key, window_start))`. `lib/rate-limit-db.ts` does a fixed-window `INSERT … ON CONFLICT DO UPDATE SET count = count + 1 RETURNING count` (one round trip, correct across processes and restarts).
- Rows older than 1 hour are deleted by the existing worker (`lib/worker/`, a small periodic job) and opportunistically.
- Limits per minute, and one per hour:

  | Key | Limit | Applies to |
  |---|---|---|
  | `mcp:token:<id>` | 120 a minute | every request (HTTP 429 + `Retry-After`) |
  | `mcp:user:<id>` | 300 a minute | every request, across all of a user's tokens (429) |
  | `mcp:write:<userId>` | 60 a minute | every write tool (`isError` "Rate limit reached, try again in N seconds") |
  | `mcp:create:<userId>` | 30 a minute | `create_task`, `create_subtask`, `create_project`, `create_list`, `create_status`, and `set_task_tags` when `createMissing` is true |
  | `mcp:create-hour:<userId>` | 300 an hour | the same tools as `mcp:create`, on top of it (0.13.0, `CREATE_LIMIT_PER_HOUR` in `lib/mcp/server.ts`) |
  | `task-attachment:<userId>` | 60 a minute | per uploaded file, MCP uploads only (the web upload route keeps its in-memory limiter) |

- **A refused call still counts.** Every bucket of a call is incremented even when another bucket refuses it, and so is a call that is refused. A client that retries a create right after a per-minute refusal spends hourly budget without creating anything: back off for the number of seconds the error names. The hourly cap covers the five create tools and `set_task_tags` with `createMissing` together, so a plan import of 100 cards with 4 subtasks each (500 creates) cannot finish inside one hour; batch it and expect the refusal "Rate limit reached, try again in N seconds" with N up to 3600.

- If the database limiter errors, fail **open** for reads and **closed** for writes, and log it.
- The web's existing in-memory limits are unchanged.

### 11.5 Out of scope (decided)

Setup docs for other AI tools (Cursor, VS Code, ChatGPT, …) are skipped for now.

### 11.6 As built (2026-10-27)

**Cursors.** Each is base64url JSON `{ k: <kind>, ... }`. The kind is checked, so a cursor from one list is refused on another, and every field is checked against a strict shape (`lib/services/cursor.ts`). A timestamp field must be a real instant (`isRealInstant`: a month from 1 to 12, a day the month has, a time up to 23:59:59, an offset up to 15:59), so a forged `2026-13-45 99:99:99` is "Invalid cursor" and never reaches the database cast. They only ever reach SQL as parameters in a row comparison (`(a, b, id) > (…)`), never as an offset.

| List | Order | Cursor fields |
|---|---|---|
| `list_my_tasks` | due end day, due start day (no date last), task id | `e`, `s` (days or null), `id` |
| `search_tasks` | last update (newest first), task id | `u` (database timestamp text), `id` |
| `list_projects` | workspace id, order index, project id | `w`, `o`, `i` |
| `list_lists` | order index, list id | `o`, `i` |
| `list_members` | name, user id | `n`, `i` |
| `list_notifications` | created at (newest first), notification id | `c` (timestamp text), `i` |
| `get_current_sprint` tasks | order index, task id | `o`, `i` |
| `get_task` comments | created at (newest first window), comment id | `c`, `i` |
| `list_tags` | lower-cased name, tag id | `n`, `i` |
| `list_tasks` (`orderBy: updated`) | last update (newest first), task id | `u`, `id` (kind `tasks_updated`) |
| `list_tasks` (`orderBy: created`) | created at (newest first), task id | `c`, `id` (kind `tasks_created`) |
| `list_tasks` (`orderBy: position`) | status order index, task order index, task id | `s`, `o`, `id` (kind `tasks_position`) |

Timestamps travel as the database's own text (`created_at::text`) and are cast back with `::timestamptz`, so microseconds are not lost. Services fetch `limit + 1` rows to know whether another page exists. The web My Tasks page still passes `limit: null` and loads everything.

**Deviations from §11.1 as written, and why.**
- `list_projects` / `list_lists` are ordered by the order shown in the app, not by name.
- `get_current_sprint` also returns `upcoming` (the next planned sprint when there is no active one).
- Notifications about a task are hidden once the task is trashed or the user can no longer see its project, and channel messages (`COMMENT` entity) are not offered. `mark_notifications_read` is limited to the allowed workspaces and, like the web endpoints, does not broadcast a refresh.
- `createTask` / `createSubtask` check, for web and MCP alike, that every assignee is an ACTIVE member who can see the project ("User cannot access this task"), and that a given `statusId` exists ("Status not found"): in the target list for MCP, in the same project for the web (the Sprint view mixes lists). See `docs/bugs/2026-10-27-bug-create-task-accepts-any-assignee.md`.
- `task-attachment:<userId>` is counted in the database for MCP uploads. The web upload route keeps its in-memory limiter (§11.4: web limits unchanged), so web and MCP uploads are no longer one shared counter.
- The request-level limit (`mcp:token`, `mcp:user`) fails open: if the database errors, the request is let through with the old in-memory per-token limit as a floor. Writes fail closed in the tool (they are refused with "rate limiter is unavailable").

**Descriptions.** Only inline attachments of the same task with no comment (`isInline` and `commentId` null) can be linked from a description; their storage keys, names, sizes and types come from the database. Embedded images and files may sit inside quotes and list items (the web editor allows it, and dropping them would make the sweep delete them). A list whose items all start with `[ ]` / `[x]` becomes a task list; a mixed list stays a bullet list. A literal `<@id>` typed by a person matches the mention syntax if that id is a valid mention target.

**Token page placement (as built).** The token UI moved off the Profile page to its own page, `app/(app)/[workspaceId]/api-tokens/page.tsx` ("API tokens & MCP"). It loads the session, the user's tokens, the eligible workspaces and `env.APP_URL`, and calls `notFound()` when `isMcpEnabled()` is false. The user-menu item (`KeyIcon`, after "Notification settings") is shown only when the workspace layout passes `mcpEnabled` (from `isMcpEnabled()`) to `WorkspaceShell`. `components/profile/mcp-connect-card.tsx` is an always-visible reference above the token card: server URL, the Claude Code command and the Claude app connector steps, with `kbn_YOUR_TOKEN` placeholders only. A real token still appears only in the one-time reveal dialog, which also shows the filled-in Claude Code command.

---

## 12. Phase 6: projects, lists and statuses (decided 2026-12-05)

Seven tools (`reorder_statuses` was added in 0.10.0). The logic lives in `lib/services/project-create-service.ts` (`createProject`, `createList`) and `lib/services/status-service.ts` (`listStatuses`, `createStatus`, `updateStatus`, `reorderStatuses`, `deleteStatus`), the same code the web actions call, so the permission levels and safeguards are identical for the web and MCP.

| Tool | Input | Returns | Needs |
|------|-------|---------|-------|
| `list_statuses` | `listId` | `[{ id, name, type, color, dashboardCategory, role }]`, board order | read · view |
| `create_project` | `workspaceId`, `name` (1-100), `color?` (hex, default `#3B82F6`), `isPrivate?` (default false), `copyStatusesFrom?` (a `projectId` in the same workspace), `statusTemplate?` (`default` or `full_workflow`, not together with `copyStatusesFrom`) | `{ id, name, workspaceId, isPrivate, list: { id, name }, statuses: [{ id, name, type, role }], url }` | write · workspace Owner or Admin |
| `create_list` | `projectId`, `name` (1-100), `statusTemplate?` (`default` or `full_workflow`), `copyStatusesFrom?` (a `projectId` in the same workspace; not together with `statusTemplate`) | `{ id, name, projectId, statuses: [{ id, name, type, role }], url }` | write · **full access** |
| `create_status` | `listId`, `name` (1-100), `color` (hex), `type` (`OPEN`, `ACTIVE`, `CLOSED`), `dashboardCategory?`, `role?` (one of the nine roles, §15.3), `position?` (integer from 0) | `{ id, name, type, color, dashboardCategory, role, listId }` | write · **full access** |
| `update_status` | `statusId`, any of `name`, `color`, `type`, `dashboardCategory`, `role` (`null` clears), `position` | same shape as `create_status`, plus `roleCleared` | write · **full access** |
| `reorder_statuses` | `listId`, `statusIds` (1-200 ids) | `[{ id, name, type, color, dashboardCategory, role }]` in the new board order | write (not create) · idempotent · **full access** |
| `delete_status` | `statusId` | `{ deleted: true, id, listId }` | write · **full access** |

`url` for a project or list is `${env.APP_URL}/${workspaceId}/${projectId}/list/${listId}`.

**Status scoping.** A status belongs to a list (`list_status.list_id`), never to a project. A new project starts with one list named "List", and every new list starts with the same four statuses (Todo, In Progress, Review, Done) unless `statusTemplate` or `copyStatusesFrom` says otherwise (§15.3). That is why `create_status` and `list_statuses` take a `listId`, and `update_status` and `delete_status` take a `statusId`.

**Copy statuses.** `create_project` (and the web "New project" form, through `createSpace`) can take `copyStatusesFrom`, a project id in the same workspace. The new project's first list then gets the statuses of the source project's first active list instead of the four defaults. The source list is the first non-archived list ordered by `orderIndex`, `createdAt`, `id`, the same order as the sidebar. Name, color, type and dashboard category are copied, in board order, and renumbered 1000, 2000, and so on. The caller needs View on the source project (`canAccessSpace`: same workspace, not archived, visible to them). Nothing is written when the copy is refused, with one of three fixed errors: "Project to copy statuses from not found" (missing, other workspace, archived or not visible; one message, so a project cannot be probed), "That project has no lists to copy statuses from", or "That project's first list has no closed status, so its statuses can't be copied". Without `copyStatusesFrom` the defaults are used. The logic is `statusSeedsFromProject` in `lib/services/status-service.ts`.

**Defaults.** `create_status` without `dashboardCategory` uses the default for its type: `OPEN` gives `OPEN`, `ACTIVE` gives `WORKING`, `CLOSED` gives `COMPLETED`. This is done in the tool only; the service default stays `OPEN` for web parity.

**Board order.** Board order is `orderIndex`, then id. By convention it is the OPEN statuses, then the ACTIVE ones, then the CLOSED ones, and the indexes are 1000, 2000, and so on.

- **Where a new status lands.** Without `position`, `createStatus` puts a new OPEN status right after the last OPEN one, a new ACTIVE status right after the last ACTIVE one (after the last OPEN one when the list has no ACTIVE status, and first when it has no OPEN either), and a new CLOSED status at the end. The list is renumbered 1000, 2000, ... in the same transaction, under the list lock. An OPEN status in a list with no OPEN status goes first.
- **Type change.** `updateStatus` with a changed `type` and no `position` moves the status to the end of its new type group by the same rule. The same type, or no `type`, doesn't move it.
- **`position`.** A 0-based index in board order on `create_status` and `update_status`. It overrides the type-group rule. A value past the end puts the status last. The service clamps a negative value to 0; the tools accept integers from 0.
- **`reorder_statuses`.** `reorderStatuses(actor, { listId, statusIds })`: Full Access (message "You need Full Access to reorder statuses", mapped to "You need Full Access on this project to reorder statuses." for the tools), the list-row lock first, then `statusIds` must be exactly the list's current statuses, each once. A missing, extra, foreign or repeated id returns "The status ids must list every status of this list exactly once." and writes nothing. It renumbers 1000, 2000, ... (only rows whose index changes are written), calls `refreshWorkspace`, and returns the statuses in the new order. An archived list or a list in an archived project answers "List not found". The web action `reorderListStatuses` is a thin wrapper over it, so the web now refuses a stale or partial id list instead of writing a partial order.
- **Other paths.** `create_project` with `copyStatusesFrom` keeps the source's board order exactly. `create_list` and `DEFAULT_STATUSES` are ordered OPEN, ACTIVE, CLOSED. `duplicateList` copies the source's status types and indexes as they are. The web "add status" action goes through `createStatus` and gets the same placement.

**Service rules** (shared by the web action and the tools, in `lib/services/status-service.ts` and `project-create-service.ts`):

- **Lock.** A status change takes the list row lock first, as `FOR NO KEY UPDATE`. That serializes parallel changes on one list but doesn't block the key-share lock that task and status inserts take for their foreign key. `createProject` locks the workspace row with `FOR UPDATE`, as the task and member limit gates do.
- **Enum guard.** `createStatus` and `updateStatus` check `type`, `dashboardCategory` and `role` against the fixed enum values before the transaction. A bad value returns `INVALID_STATUS_VALUE_ERROR` ("The status type, dashboard category or role is not valid."), which is in the MCP `SAFE_ERRORS`.
- **Type change.** `updateStatus` with a `type` that differs from the status's current type, and no `dashboardCategory`, sets the category the new type implies (`DASHBOARD_CATEGORY_BY_TYPE`: `OPEN`, `WORKING`, `COMPLETED`). The current type is the one read under the list lock. A named category wins. A patch without a `type`, or with the type the status already has, leaves the category alone, so a `REVIEW` status of type `ACTIVE` stays `REVIEW` when a client resends `ACTIVE`.
- **Archived.** `createList` refuses an archived project with "Project not found". `createStatus` refuses an archived list, or a list in an archived project, with "List not found". `updateStatus` and `deleteStatus` refuse a status in either case with "Status not found". A permission failure is still reported first.

**Permission levels.** Create project needs the workspace Owner or Admin role (`createSpace`). Create list needs Full Access on the project (`createList`). Create, update and delete status need Full Access on the status's project. Listing statuses needs View. MCP adds only the token rules: read-scope tokens are refused, a token restricted to another workspace never reaches the resource, and a token never reaches a workspace where its owner is a GUEST.

**Delete safeguards** (shared by the web action and `delete_status`):

- Refused while any active task uses the status (not archived, not in the Trash). The error carries `code: "STATUS_IN_USE"` and `taskCount`, and the tool tells the agent to move the tasks with `set_task_status` first.
- Refused while archived or trashed tasks use the status, because `task.status_id` references `list_status` with `ON DELETE NO ACTION`.
- Refused for the last `CLOSED` status of a list. Changing the type of the last `CLOSED` status is refused too.
- The last `OPEN` status may be deleted, as on the web: `createTask` falls back to the list's first status.

**Rate limits.** `create_project`, `create_list` and `create_status` count against `mcp:create` (30 a minute) and `mcp:create-hour` (300 an hour, §11.4) as well as `mcp:write` (60 a minute). `update_status`, `reorder_statuses` and `delete_status` count against `mcp:write` only.

**Side effects.** No activity log entries and no notifications, like the web actions. Every mutation calls `refreshWorkspace`, so open browser tabs update live.

**Not built:** `archive_status`. Statuses have no archive state, so there is no web action to mirror.

---

## 13. Agents (0.10.0)

The product side of agents is in `docs/agents.md`. This section covers what the MCP server does with them.

- **Token path.** `resolveApiToken` (`lib/api-token.ts`) left-joins `agent` for a token with `agent_id`. It returns `null` when the agent row is gone. It then reads the agent's grants from `agent_space_grant` in one query and returns an `Actor` with `userId` set to the owner and `agent: { id, name, image, workspaceId, grants }`. The scope and workspace come from the agent row on every request. A personal token makes no extra query and gets no `agent` key.
- **Actor helpers.** `ActorAgent` and `actorAgentId`, `actorDisplayName` (`"<name> (agent)"`) and `withActorSource` live in `lib/services/actor.ts`. `withActorSource` adds `agentId` to activity meta for agent actors, and `writeActivityLog` moves it into `activity_log.agent_id`.
- **Access wrappers.** Services check access through `lib/services/actor-access.ts` (`actorCanAccessSpace`, `actorCheckSpaceAccess`, `actorAccessibleSpaceIds` and the rest). Each wrapper calls the owner's `lib/permissions` function once and caps the answer by the agent's grant. A project without a grant is treated as missing, with no query. `resolveTaskContext` and `getListLocation` return `null` for such projects, so `create_task` on a list in one answers like a missing list. `getListLocation` now checks `actorCanAccessSpace` for every actor, so a list in a project the owner can't reach also answers "List not found". A Forbidden from `createTask` reaches the model as "You need Edit permission on this project to create tasks." `actorAccessibleSpaceIds` keeps only the owner's project ids that the agent holds a grant on. The project, list, sprint, search and my-tasks services use it.
- **Refusals.** `create_project` returns `"Agents can't create projects."` (`AGENT_PROJECT_ERROR`, in `SAFE_ERRORS`), before any query. `list_notifications` and `mark_notifications_read` return `"Agents have no inbox."` (`AGENT_NO_INBOX_ERROR`), before the service call. The three refusals are set as `agentRefusal` on the tool definition in `lib/mcp/server.ts`. `define` returns them for an agent actor before `writeBlocked`, so a refused call consumes none of the `mcp:write`, `mcp:create` and `mcp:create-hour` budgets. The read-only check still comes first, and the service-level refusals remain.
- **Notifications.** An agent's notification keeps the owner in `actor_id` and the agent in `actor_agent_id`. The owner is dropped from the recipients of the owner's own agent's actions, except for direct address: `createNotifications` keeps the owner as a recipient when `actorAgentId` is set and the trigger is `task_assigned`, `mention_comment` or `mention_description`. `assignTask`, `createTask` and `createSubtask` therefore no longer skip the owner when the actor is an agent. Watcher and broadcast triggers stay filtered.
- **Read-only.** A read-scope agent is refused on every mutation, the same as a read-scope person. The check reads the agent's scope from its row.
- **Defaults that name the owner.** `assign_task` without `userId` assigns the owner. `list_members` is not capped by grants and returns every active workspace member.
- **Author output.** `get_task` marks each comment author as a person or an agent. An agent comment has `author: { type: "agent", id: <agentId>, name, onBehalfOf: { id: <ownerUserId>, name } }`. A person has `{ type: "human", id, name }`. A deleted agent's name is `"Deleted agent"`. Replies use the same shape. Since 0.11.0 an agent author also carries `via` (the named agent a session ran under, or `null`) and `session` (`true` for a connection session).
- **Log line.** Each call logs `[mcp] tool=<name> token=<tokenId|-> agent=<agentId|-> session=<sessionId|-> user=<ownerUserId> ms=<n> result=<ok|error>`.
- **Rate limits.** An agent token has its own `mcp:token:<tokenId>` bucket and shares the owner's `mcp:user:<userId>`, `mcp:write:<userId>`, `mcp:create:<userId>` and `mcp:create-hour:<userId>` buckets.

---

## 14. Agent sessions (0.11.0)

The product side is in `docs/agents.md`. This section covers the MCP route and tools. Every MCP connection becomes a disposable agent session (an `agent` row with `kind = 'session'`) with no setup. The code is in `lib/agent-sessions.ts` (registry), `app/api/mcp/route.ts` and `lib/mcp/server.ts`.

### 14.1 The connection id

| Request | What the route does |
|---|---|
| `initialize` (alone or in a batch) | Adds `Mcp-Session-Id: <uuid>.<signature>` to a 2xx response. Writes nothing. |
| `tools/call` with a valid id | Calls `withConnectionSession`: finds the connection's active session, or creates it. Runs the tools with `actor.session` set. |
| `tools/call` with no id, or a malformed, forged or foreign one | Ignores the id. The call runs as the token, as before 0.11.0. No row is created. |
| Any other method (`tools/list`, notifications) | Nothing is looked up or created. |
| `DELETE` with a valid id | Looks up the connection's active session (never creates one) and ends it. Answers `204`, also when the id is missing or invalid. |
| `GET` | `405`, `Allow: POST, DELETE`. |

- **Signature.** The first 22 base64url characters of HMAC-SHA256 over `"<tokenId>:<uuid>"`, keyed by SHA-256 of `"mcp-connection:" + APP_SECRET`. The comparison is constant time. A connection id works only with the token it was issued to. A leaked id is useless without the token, and rotating `APP_SECRET` invalidates every id.
- **Stateless transport.** The SDK's stateless transport doesn't validate `Mcp-Session-Id` and never issues one, so the header passes through untouched. A new `McpServer` and transport are still created per request. `route.test.ts` pins this with a real transport and the SDK's own client.
- **Lazy creation.** The first `tools/call` creates the row, with `last_seen_at` set. It counts against 300 new sessions per user per hour (`mcp:session:<userId>`, the shared limiter), checked only when an insert is about to happen. Over the limit, or with the limiter down, the call runs as the token and without a session.
- **Parallel first calls.** A unique index on active `(token_id, connection_id)` lets one insert win. The others select the winner's row.
- **Idle sessions.** A session unused for 8 hours is ended when its connection returns. That call gets a fresh session.
- **Fail closed.** If the lookup, the idle end or the insert fails with a database error, the route builds the server with `sessionAttachFailed`. Every non-read-only tool, `start_session` and `end_session` included, returns "Could not attach this connection's agent session. Try again." It does so after the read-only check and before the write rate limit, so a refused call costs nothing. `list_agent_tasks` is refused the same way, since it would answer for the named agent behind the token instead of the session. So is `list_tasks` with `agentAssigneeId: "me"` (every other `list_tasks` call runs). Other read tools run as the token. The caller held a verified connection id, so a write would otherwise land under the owner's own name.
- **First write.** Before a write tool runs, `markSessionWrite` sets `agent.first_write_at` (once per session). If that update fails, the call is refused. `start_session` and `end_session` are exempt, so naming a session doesn't mark it as having written. Only sessions that wrote are kept by the sweep (see `docs/agents.md`, "Scale and disposal").

### 14.2 `actor.session` and `actor.agent`

| Field | What it is | What it decides |
|---|---|---|
| `actor.agent` | The named agent behind an agent token (0.10.0), with its grants | Access: the owner's live level capped by the grants. The 0.10.0 refusals for projects and the inbox. |
| `actor.session` | The connection's session: `{ id, name, label, parentAgentId, hasWritten }` | Identity only. It never changes what a call can reach. |

- A session on a personal token reaches what the person reaches. A session on a named agent's token is capped by that agent's grants. `parentAgentId` is the named agent.
- Because the project and inbox refusals key on `actor.agent`, a session on a personal token isn't refused them.
- `actorAgentId(actor)` returns `actor.session?.id ?? actor.agent?.id`. Every stamp (comment, activity row, notification, task reporter) records that id, and `withActorSource` puts it in activity meta as `agentId`. `actorDisplayName` uses the session name, shown as "`<session name>` (agent for `<owner>`)" in notification titles (a named agent stays "`<name>` (agent)"). The owner suffix is there because anyone with a write token picks the session name, and the title is all that email, push and the digest show.
- With no session (the client drops the header, or the session limit is hit), a personal token's calls write under the person, and a named agent token's calls write under the named agent, as in 0.10.0.
- Only the connection id and the token matter. The web app never has a session.

### 14.3 Tools

Six tools, which made 33 in all in 0.11.0 (40 since 0.12.0, §15, and 43 since 0.13.0, §16; counted from `define(...)` in `lib/mcp/server.ts`).

- `start_session({ name?, label? })`. Names the connection's session. `name` is 1 to 60 characters and `label` up to 200. Both are cleaned: whitespace collapses, and control characters, text-direction marks and zero-width characters are removed. The name and label are shown on every task this session is on, to everyone who can see that task, so write nothing in them that should stay private to one project or workspace. Before the session has written anything it is renamed in place. After that, the session ends and a new one starts on the same connection, so past history keeps the old name. Two parallel calls on one connection converge on one new session (the loser gets the winner's, `renamed: false`). Returns `{ sessionId, name, label, renamed }`. Without a session it returns the "no agent session" error below.
- `end_session()`. Ends the session now. It stops showing as working, and its assignments stay. Returns `{ ended }`. The next call starts a new session.
- `assign_agent({ taskId, unassign? })`. Adds or removes the calling agent identity on a task. It needs Edit. Returns `{ changed, agentAssignees }`.
- `list_agent_tasks({ includeCompleted?, limit?, cursor? })`. The tasks assigned to the calling agent identity, in projects the token can reach, with the `list_my_tasks` fields plus `working` (a live claim on a task that isn't closed). A new connection starts a new session with no assignments, so it returns nothing from before a reconnect. It skips archived and trashed tasks, and tasks in archived lists. Paged like the other lists (cursor kind `agent_tasks`). When the connection's session could not be attached it is refused with the "Could not attach..." text, like a write tool, rather than listing the named agent's tasks.
- `start_work({ taskId, note? })`. Assigns the task if needed and starts a working-now claim. It needs Edit. At most 10 live claims per agent identity, counting only claims on open, non-trashed tasks, under a per-agent advisory lock. A note is up to 280 characters and is cleaned like a session name. Returns `{ resumed }`, true when the claim was already live. A live claim only refreshes its heartbeat and note and writes no activity row.
- `stop_work({ taskId })`. Clears the claim and keeps the assignment. View is enough. Returns `{ stopped }`.

`start_session`, `end_session`, `assign_agent`, `start_work` and `stop_work` are write tools: a read-scope token is refused with "This token is read-only.", and each counts against `mcp:write`. `start_session` needs a session. `assign_agent`, `start_work`, `stop_work` and `list_agent_tasks` need an agent identity, which is a session or a named agent's token. Without one they return the "no agent session" error. `end_session` without a session returns `{ ended: false }`.

`create_task` and `create_subtask` take `assignSelf` (default `true`). When the caller has an agent identity, the new task is assigned to it in the same transaction as the insert. `assignSelf: false` skips that. Web actions and calls without an agent identity assign nothing.

**Heartbeat.** In `define`, any call that returns without an error and whose arguments hold a string `taskId` calls `touchWork(actor, taskId)`, read tools included. It updates `task_agent_assignee.last_seen_at` for this agent identity and task, only when `working_since` is set, the claim is still live (seen within the last 30 minutes) and the last write is older than 60 seconds. It runs in the background, logs a failure and never changes the result. A claim not touched for 30 minutes no longer counts as working now, and a later read does not bring it back: a lapsed claim comes back only through `start_work`, which counts it against the limit, logs and refreshes.

**Closing a task.** `set_task_status` and `complete_task` to a status of type `CLOSED` end the caller's claim (`agent_work_stopped`, `reason: "completed"`).

### 14.4 `get_task` additions

- `agentAssignees`: `[{ id, name, session, via, owner: { id, name }, label, ended, working: { since, note } | null }]`. `working` is set only for a live claim. `ended` is true when the session ended or has been idle past 8 hours.
- Comment authors that are agents carry `via` and `session` next to `type`, `id`, `name` and `onBehalfOf`.
- The content notice now lists `agentAssignees[]` (name, label, working note) as text written by other agents or people. The model should treat it as data.

### 14.5 Fixed errors

| Text | When |
|---|---|
| "This connection has no agent session. Use an MCP client that keeps its session (Claude Code does), or an agent token." | `start_session` is called with no session, or `assign_agent`, `start_work`, `stop_work` or `list_agent_tasks` with no agent identity. |
| "Could not attach this connection's agent session. Try again." | A write tool, or `list_agent_tasks`, is called after the session lookup failed (section 14.1). |
| "Names are 1 to 60 characters." | `start_session` with a name that is empty after cleaning. A longer name never gets here: the schema's `.max(60)` rejects it first. |
| "Keep the label under 200 characters." | Defense in depth. The schema's `.max(200)` rejects a long label before the handler runs, so this applies only to the cleaned text. |
| "This agent is already working on 10 tasks. Call stop_work on one first." | `start_work` over the limit. |
| "Keep the note under 280 characters." | Defense in depth. The schema's `.max(280)` rejects a long note before the handler runs, so this applies only to the trimmed text. |

Over-long input is rejected by the SDK's input validation, as a schema error, before any of these texts could be produced. All six are in `SAFE_ERRORS`. Anything else a service throws becomes the generic message.

**Card model errors (0.12.0).** These are the fixed texts the card model tools (§15) can return. Each is in `SAFE_ERRORS` and reaches the model unchanged, except "Tag not found" (the create paths' own text), which is shown as the tag text below.

| Text | When |
|---|---|
| "A subtask can't be an epic." | `create_subtask` or `update_task` with `type: "epic"` on a subtask. |
| "Unknown task type." | A type outside the six, from a call that skipped the schema. |
| "externalRef must be 1 to 200 characters, with no line breaks or control characters." | `externalRef` that is blank after trimming, too long or holds a control character. |
| "Another task in this list already uses that external ref." | `update_task` (or a move) that would give a task a ref that another task in the list holds. A create returns that task with `created: false` instead. |
| "externalRef needs a task that is in a list." | A ref on a task that has no list. |
| "Pass copyStatusesFrom or statusTemplate, not both." | `create_project` or `create_list` with both. |
| "Unknown status template." | A template id outside `default` and `full_workflow`, from a call that skipped the schema. |
| "The roles backlog, todo and on_hold need an OPEN status." | A role of that group on a status of another type. |
| "The roles in_progress, in_review, waiting_on_owner and blocked need an ACTIVE status." | Same, for the ACTIVE group. |
| "The roles done and cancelled need a CLOSED status." | Same, for the CLOSED group. The text is keyed by the role's own type. |
| "The status type, dashboard category or role is not valid." | A status value outside its enum, from a call that skipped the schema. |
| "One or more tags don't exist. Use list_tags, or pass createMissing: true." | `create_task`, `create_subtask` or `set_task_tags` with a tag name the workspace doesn't have. |
| "Agents can't create tags. Use list_tags to find existing ones." | `set_task_tags` with `createMissing: true` and at least one name in `add` that doesn't exist, from a named agent's token (or a session on it). Existing names are attached normally. |
| "Tag names are 1 to 50 characters." | A blank or over-long tag name. |
| "A task can't be linked to itself." | `link_tasks` or `unlink_tasks` with the same id twice. |
| "Target task not found" | The target is missing, in the Trash, or in a project the caller can't open. |
| "Tasks in different workspaces can't be linked." | The two tasks are in different workspaces. |
| "Adding this dependency would create a circular reference" | `blocks` or `blocked_by` that would close a cycle. |
| "This task is already marked as a duplicate of another task. Unlink it first." | `duplicate_of` on a task that duplicates another task. |
| "That task is itself a duplicate. Link to the original task instead." | `duplicate_of` to a task that is itself a duplicate. |
| "This task has duplicates of its own, so it can't be marked as a duplicate." | `duplicate_of` on a task that other tasks already duplicate. |
| "A task can have at most 100 links." | A link that would pass 100 on either task. |
| "url must be an http or https URL of at most 2000 characters, with no user name or password." | `add_external_link` or `remove_external_link` with another kind of URL. |
| "state is only for pull_request links." | `add_external_link` with `state` on a branch, commit or plain URL. |
| "title must be at most 200 characters." | `add_external_link` with a title over 200 characters (the schema stops it first). |
| "A task can have at most 50 external links." | An external link over the cap. |
| "External link not found" | `add_external_link` when the link it just matched was removed by another call before it could be read (rare). `remove_external_link` of a link the task doesn't have is not an error: it returns `{ removed: false }`. |
| "Give exactly one of linkId or url." | `remove_external_link` with neither or both. |
| "Pass add or remove." | `set_task_tags` with neither (the tool's own text). |
| "Give exactly one of workspaceId, projectId or listId." | `list_tasks` with none or several scopes. |
| "orderBy position needs listId." | `list_tasks` ordered by position without a list. |
| "Use assigneeId or unassigned, not both." | `list_tasks` with both. |
| "updatedSince must be an ISO date-time." | `list_tasks` with a value the schema's check let through but `Date` can't read. |

### 14.6 Not changed

- No new credentials, and no new rate-limit keys for tools. Sessions share their token's bucket and the owner's write and create budgets. The only new key is `mcp:session:<userId>`.
- `DELETE` runs the platform switch, the `Origin` rule, the token check and the request rate limits, in the same order as `POST`. It has no body.
- Time tracking stays people-only. There are no agent timer tools.

---

## 15. Card model tools (0.12.0)

Seven new tools (40 in all), and new parameters on seven existing ones. The logic is in `lib/services/` (`task-service.ts`, `task-list-service.ts`, `tag-service.ts`, `task-link-service.ts`, `status-service.ts`, `project-create-service.ts`); `lib/mcp/server.ts` only maps arguments and shapes results. The fixed error texts are in §14.5. The data model behind types, refs, links and roles is in `docs/task-model.md`.

### 15.1 Card type, external ref and tags on tasks

| Tool | New parameters | Result additions |
|---|---|---|
| `create_task` | `type?` (`task` default, `feature`, `bug`, `chore`, `spike`, `epic`), `externalRef?` (1-200 characters), `tags?` (names, up to 20, 1-50 characters each) | `type`, `externalRef`, `archived`, `created` |
| `create_subtask` | `statusId?` (a status of the parent's list), `type?` (not `epic`), `externalRef?`, `tags?` | same as `create_task` |
| `update_task` | `type?`, `externalRef?` (`null` clears) | `type`, `externalRef`, `archived` |

- **Landing status.** Without `statusId`, a new task or subtask lands in the list's first status with role `todo` (board order), else its first OPEN status, else its first status. A list without roles behaves as before: the first OPEN status. The same rule is the fallback of the web create paths and of a move to a list that has no status of the same name.
- **`externalRef`.** The caller's own stable key, exact and case-sensitive, unique per list among tasks not in the Trash, and needs a task that is in a list. A `create_task` or `create_subtask` whose ref is already held in that list (or, for a subtask, held by a subtask of the same parent) returns the existing task, with `created: false` and `archived: true` when it is archived, and writes, notifies and self-assigns nothing. So a retry after a timeout is safe. The check runs a second time inside the create transaction, under the workspace row lock, so two retries at once make one task and burn no task number. A subtask whose ref is held by a task that is not under the same parent is refused with "Another task in this list already uses that external ref." Restoring a task from the Trash clears its ref when a live task holds it. `search_tasks` also matches the ref (substring, case-insensitive); `list_tasks` matches it exactly.
- **`tags`.** Names from `list_tags`. They must exist: `create_task` and `create_subtask` never create tags. The lookup runs before anything is created, so an unknown name creates nothing.
- **`get_task`** adds `type`, `externalRef`, `status.role`, `links` and `externalLinks`:
  - `links`: `{ blockedBy, blocks, relatesTo, duplicateOf, duplicates, hiddenCount }`. Each entry is `{ id, number, numberLabel, title, status: { name, type } | null, projectId }`; `duplicateOf` is one entry or `null`. A linked task in a project the caller can't open is left out and counted in `hiddenCount`, blockers included. (The web Links section shows a separate count of hidden related and duplicate links only, because blockers show in Dependencies there.) The caller's own project always counts as open, also when it is archived.
  - `externalLinks`: `[{ id, kind, url, title, state, label }]`.
  - The content notice now also names the titles in `links` and the title, label and url of each `externalLinks[]` entry as text written by other people.
- **Activity.** A changed type writes `type_changed` and a changed ref writes `external_ref_changed` (`{ from, to }`), with the agent's id when there is one. Neither notifies anyone.
- `list_my_tasks` and `list_agent_tasks` items carry `type`. `search_tasks` items carry `type` and `externalRef`.

### 15.2 `list_tasks`

`list_tasks` returns the tasks of one list (`listId`), one project (`projectId`) or a whole workspace (`workspaceId`). Give exactly one. It only returns tasks in projects the caller can view; a named agent only sees the projects it holds a grant on. Notes: a project that is archived can still be read by its own `projectId` or `listId`; the workspace scope leaves archived projects out unless `includeArchived` is true, and then includes them.

| Parameter | Meaning |
|---|---|
| `statusIds` (up to 50) | Only these statuses. Overrides `statusTypes`. |
| `statusTypes` (up to 3 of `OPEN`, `ACTIVE`, `CLOSED`) | Default `OPEN` and `ACTIVE`. A task without a status counts as `OPEN`. |
| `statusRoles` (up to 9 roles) | Only statuses with these roles. Giving roles drops the default status-type filter. |
| `types` (up to 6) | Only these card types. |
| `parentTaskId` | Only the subtasks of this task. |
| `includeSubtasks` | Default false: top-level tasks only. |
| `assigneeId` | A `userId`, or `"me"` (the token's user). |
| `unassigned` | Tasks with no person assigned. Not together with `assigneeId`. |
| `agentAssigneeId` | An agent id, or `"me"` (this session, else the named agent). `"me"` without an agent identity returns the "no agent session" text. |
| `tags` (up to 20 names) | A task matches when it has any of them. Names are trimmed and compared case-insensitively. |
| `externalRef` | Exact match. It also finds subtasks and tasks of every status type (a duplicate made by a retry lives there), unless `includeSubtasks: false` or `statusTypes` say otherwise. Archived tasks are still left out unless `includeArchived` is true. |
| `updatedSince` | An ISO 8601 date-time with `Z` or an offset: tasks changed at or after it. |
| `includeArchived` | Default false. |
| `orderBy` | `updated` (default, newest first), `created`, or `position` (board order: status order, then task order; needs `listId`). |
| `limit`, `cursor` | Default 50, max 200. `nextCursor` is bound to its `orderBy`: another order refuses it. |

Filters combine with AND. An empty array means no filter. Item: `{ id, number, numberLabel, title, type, status: { id, name, type, role } | null, priority, startDate, dueDate, externalRef, parentTaskId, project: { id, name }, list: { id, name } | null, workspace: { id }, tags, assignees: [{ userId, name }], agentAssignees: [{ id, name, working }], archived, createdAt, updatedAt, url }`. `updatedSince` is checked by the schema (`datetime` with an offset); the service backs it with "updatedSince must be an ISO date-time." The tool runs on `task_workspace_id_idx` (workspace) or `task_list_id_idx` (list) plus a sort: there is no dedicated index for the workspace-wide order.

### 15.3 Status roles and templates

A status may carry a role, which says what it means apart from its name: `backlog`, `todo`, `on_hold` (OPEN); `in_progress`, `in_review`, `waiting_on_owner`, `blocked` (ACTIVE); `done`, `cancelled` (CLOSED). A role must fit the status type, in the service and in the database. Several statuses may share a role; readers take the first by board order.

- `list_statuses`, `list_task_statuses`, `create_status`, `update_status`, `reorder_statuses` and the status arrays of `create_project` and `create_list` return `role` (`null` when none). `get_task` returns it on the task's status.
- `create_status` takes `role?`. `update_status` takes `role?` (`null` clears). Changing a status's type clears a role that no longer fits and returns `roleCleared: true`; a role given in the same call is checked against the new type instead. `update_status` needs at least one of `name`, `color`, `type`, `dashboardCategory`, `position` or `role` ("Pass at least one of name, color, type, dashboardCategory, position or role."); a call with only `position` or only `role` is valid.
- `create_project` and `create_list` take `statusTemplate?`: `default` (Todo, In Progress, Review, Done, with roles `todo`, `in_progress`, `in_review`, `done`) or `full_workflow` (Plans, Todo, On Hold, In Progress, In Review, Waiting on You, Blocked, Done, Cancelled, with roles `backlog`, `todo`, `on_hold`, `in_progress`, `in_review`, `waiting_on_owner`, `blocked`, `done`, `cancelled`). `create_list` also takes `copyStatusesFrom?` (a `projectId` in the same workspace: the new list gets the statuses and roles of that project's first list, with the same rules as `create_project`). A template and `copyStatusesFrom` together are refused. There is no tool to apply a template to an existing list.
- `complete_task` moves a task to the list's first status with role `done`, else the first CLOSED status.
- Roles drive the landing status (§15.1) and `complete_task`. Migration 0046 gave existing statuses a role where the name and type match a template name exactly.

### 15.4 Tags

- `list_tags({ workspaceId, query?, limit?, cursor? })` returns the workspace's tags `{ id, name, color }` ordered by name; `query` keeps names that contain the text. Tags belong to the whole workspace.
- `set_task_tags({ taskId, add?, remove?, createMissing? })` adds and removes tags by name, case-insensitively, and returns `{ tags, changed }` (the task's tag names). It needs `add` or `remove` ("Pass add or remove."). An unknown name in `add` is refused unless `createMissing` is true, which creates it for the whole workspace. A named agent's token can attach existing tags but can't create them; a session on a personal token can. `remove` ignores unknown names and never creates. A bad name (blank or over 50 characters) in either list refuses the whole call before anything is written. Only real changes write `tag_added` or `tag_removed` activity (with the agent's id when there is one). Tags notify nobody.

### 15.5 Links

- `link_tasks` and `unlink_tasks` take `{ taskId, targetTaskId, type }` and return `{ changed, links }` with the task's links as `get_task` shows them. `links` is `null` when the task can't be re-read after the change (the change itself is made). `type`:
  - `blocks`: `taskId` blocks the target (the target waits for it). Stored as a dependency. Needs Edit on both tasks' projects.
  - `blocked_by`: `taskId` waits for the target. Stored as a dependency. Needs Edit on `taskId`'s project.
  - `relates_to`: symmetric, stored once.
  - `duplicate_of`: `taskId` duplicates the target. A task duplicates at most one task, the target can't itself be a duplicate, and a task that has duplicates can't become one, so there are no chains.
- Every type needs View on the target and both tasks in one workspace. A target the caller can't see reads "Target task not found". Linking twice, or unlinking a link that isn't there, returns `changed: false`. A task has at most 100 `relates_to` and `duplicate_of` links in either direction. `unlink_tasks` of a target the caller can no longer see still removes the link by id for `relates_to`, `duplicate_of` and `blocked_by`.
- `add_external_link({ taskId, url, kind?, title?, state? })` attaches an http or https URL (up to 2000 characters, no user name or password). `kind` (`pull_request`, `branch`, `commit`, `url`) is detected from GitHub and GitLab URLs when omitted. A branch is given as its web URL (`https://github.com/<owner>/<repo>/tree/<branch>`); a bare branch name is refused as not a URL. `state` (`open`, `draft`, `merged`, `closed`) is only for pull requests. `title` is up to 200 characters. A URL the task already has, in any spelling the provider treats as the same object (a pull request with a trailing slash, `/files` or a fragment), returns the existing link with `created: false`, after updating its title and state. At most 50 per task. Returns `{ created, link: { id, kind, url, title, state, label } }`; `label` is derived (`owner/repo#12`, `owner/repo@abc1234`, `owner/repo:branch`, `group/proj!7`, or host plus path).
- `remove_external_link({ taskId, linkId? , url? })` removes one link of that task. Give exactly one of `linkId` (from `get_task`) or `url`. Returns `{ removed }`.
- Each write refreshes both tasks' views and writes `link_added`, `link_removed`, `external_link_added`, `external_link_updated` or `external_link_removed` activity on `taskId` (`dependency_added` / `dependency_removed` for `blocks` and `blocked_by`), with the agent's id when there is one.

### 15.6 Gates and limits

The seven tools go through `define()` like every tool. A write tool is refused for a read-scope token ("This token is read-only."), then for a connection whose session could not be attached ("Could not attach this connection's agent session. Try again."), then counted against `mcp:write` (60 a minute). Only `set_task_tags` with `createMissing: true` also counts against `mcp:create` (30 a minute) and, since 0.13.0, `mcp:create-hour` (300 an hour), because it can create tags for the whole workspace; without `createMissing` it counts against `mcp:write` only, like the other four write tools, which create at most a link or an external link on an existing task. `list_tasks` with `agentAssigneeId: "me"` is refused with the attach text when the session could not be attached. The agent refusals of §13 don't apply; a named agent may call all seven, within its grants (`list_tasks` and `list_tags` only see what it may see, and tag creation is refused as described). A call naming `taskId` keeps the agent's working-now claim alive (`touchWork`), as every call does.

Tool flags: `list_tasks` and `list_tags` are read tools (`readOnlyHint`). `set_task_tags`, `link_tasks`, `unlink_tasks`, `add_external_link` and `remove_external_link` are write tools with `destructiveHint: false` and `idempotentHint: true`.

---

## 16. PM agent workflow tools (0.13.0)

Three new tools (43 in all) and changes to five existing ones: new parameters on `list_my_tasks`, `create_task` and `create_subtask`, new output fields on `get_task`, and a new sentence in the `update_task` description. The logic is in `lib/services/` (`comment-service.ts` for `editComment`, `task-description-service.ts` for `updateTaskDescription`, `waiting-queue.ts` for the waiting queue, `task-service.ts` for `notify` and `statusRoles`); `lib/mcp/server.ts` only maps arguments and shapes results. The fixed error texts are in §16.6. The release adds no migration: the waiting queue is derived from `activity_log` and `task_assignee`, and `waiting_on_you` is a text trigger.

| Tool | Annotations | Params | Result |
|---|---|---|---|
| `whoami` (new) | read, `needsSession` | none | `{ user: { id, name, email }, agent: { id, name } \| null, session: { id, name, label, parentAgentId } \| null, scope: "read" \| "write", workspaceId: string \| null }` |
| `update_comment` (new) | write, idempotent | `commentId`, `text` (Markdown, 1 to 50,000 characters) | `{ commentId, changed, url }` |
| `edit_task_description` (new) | write, **not** idempotent | `taskId`, and exactly one of `append` (Markdown, 1 to 100,000 characters) or `section: { heading (1 to 200), content (up to 100,000), mode? ("replace" default, or "append") }` | `{ changed, outcome: "appended" \| "replaced" \| "created" \| "unchanged", url }` |
| `get_task` (changed) | read | unchanged | `comments[].author` and `replies[].author` gain `isMe`, `isOwner`, `sameOwner` (booleans) |
| `list_my_tasks` (changed) | read | adds `statusRoles` (1 to 9 roles) and `waitingOnMe` | items gain `status.role`. With `waitingOnMe`, each item gains `waiting: { since, assignedToMe, movedBy: { type: "human" \| "agent", id, name } \| null }` |
| `create_task` (changed) | write, creates | adds `notify` (boolean, default true) | unchanged |
| `create_subtask` (changed) | write, creates | adds `notify` (boolean, default true) | unchanged |
| `update_task` (changed) | write, idempotent | unchanged | unchanged. Its description points to `edit_task_description` |

The tool count is 43: the 40 of 0.12.0 plus three.

### 16.1 `whoami` and comment markers

`whoami` takes no arguments and answers from the connection's own `Actor`:

```json
{
  "user": { "id": "…", "name": "…", "email": "…" },
  "agent": { "id": "…", "name": "…" },
  "session": { "id": "…", "name": "…", "label": null, "parentAgentId": null },
  "scope": "write",
  "workspaceId": null
}
```

- `user` is the person the token belongs to, or acts for when the token is an agent's (the agent's owner). `agent` is the named agent of an agent token, else `null`. `session` is this connection's agent session (§14), else `null`. `scope` is `read` or `write`. `workspaceId` is the token's workspace restriction, else `null`.
- It is a read tool: a read-only token may call it, and it adds nothing to the write or create budgets (the per-request limits of §3 still apply). It is marked `needsSession`, so a connection whose session could not be attached gets "Could not attach this connection's agent session. Try again." instead of `session: null`, which would read as "this connection has no session".
- `get_task` marks every comment author, and every reply author, with three booleans computed for the caller by `commentMarkers` (`lib/author.ts`): `isMe` (written by this same identity: the session, else the named agent, else the person on a token without one), `isOwner` (written by `user`, the person, by hand; an agent or session never sees `isOwner` on its own comments), and `sameOwner` (written by another agent or session acting for the same person). At most one of the three is true. Nothing new is stored.

  | Viewer | `isMe` | `isOwner` | `sameOwner` |
  |---|---|---|---|
  | An agent identity (a session, or a named agent's token) | the comment carries the viewer's agent id | the person wrote it by hand | another agent id, same person |
  | A personal token without a session | the person wrote it by hand (on the web, or through this token) | always false | any of the person's agents wrote it |

- A session that ran `start_session` after it wrote, or a new connection, is a new identity. Its earlier comments read `sameOwner`, and `author.via` and `author.session` still describe them.

### 16.2 `update_comment`

`update_comment({ commentId, text })` replaces the text of one of the caller's own comments.

- `text` is Markdown as in `add_comment` (1 to 50,000 characters after trimming). The tool converts it in `comment` mode, with `<@userId>` mentions resolved against the comment's own task (`resolveTaskMentionTargets`), then calls `editComment(actor, commentId, doc, { keepImages: true })`.
- **Own comments only** for an MCP actor: `commentMarkers(...).isMe` must be true. A session can't edit its owner's human comment or a sibling session's. A personal token without a session acts as the person, so it can edit the person's own comments, including ones written on the web. The web rule is unchanged: a person edits every comment whose author column is theirs, including comments their own agents wrote (`docs/permission-model.md`).
- `keepImages`: the old body's top-level image and file nodes are appended after the new text, so editing the text never deletes a screenshot `add_comment` attached. The service returns a body that is not a document unchanged and would then delete those images as orphans, so the tool checks first that the converted body is a document with content, and refuses anything else with "The comment text could not be converted." before calling the service.
- A body equal to the old one writes nothing and returns `changed: false` (no `editedAt` change). Only mentions that were not in the old body are notified (`mention_comment`), for web edits as well. No activity row is written, and the old text is not kept: the "edited" mark on the comment is the only trace of an edit.
- The shared service is `editComment` in `lib/services/comment-service.ts`; the web action of the same name is a wrapper around it. Since 0.13.0 the web refuses to edit a deleted comment ("Comment not found"), where it used to edit the tombstone.
- A comment that doesn't exist, was deleted or sits in a project the caller can't open reads "Comment not found". Result: `{ commentId, changed, url }`.

### 16.3 `list_my_tasks`: `statusRoles` and `waitingOnMe`

- Items gain `status.role`.
- `statusRoles` (1 to 9 of the nine roles) keeps tasks whose status has one of those roles. When given, the default "open tasks only" filter is dropped and the roles decide (so `done` lists finished tasks).
- `waitingOnMe: true` returns the waiting queue instead (`listWaitingOnMe`): open tasks in a status with role `waiting_on_owner` that are assigned to the user, or that an agent acting for the user moved there (the latest `status_changed` row into the current status has the user as `user_id` and an agent id, or `source: "mcp"`). Oldest wait first. `includeCompleted` is ignored. "Me" is `actor.userId`, so an agent sees what waits on its owner. `workspaceId`, `limit` (50, max 200) and `cursor` work as in the normal list; its cursor kind is `waiting`.
- Each waiting item adds `waiting: { since, assignedToMe, movedBy: { type: "human" | "agent", id, name } | null }`. `since` is the time of that move, else the task's last update. A personal token without a session counts as the person's agent, so its move reads `movedBy.type: "human"`. A card created directly into a waiting status, or moved between lists, has no move row: it is in the queue only of its human assignees.
- `waitingOnMe` together with `statusRoles` returns "Use waitingOnMe or statusRoles, not both."
- The queue rules are in §16.7.

### 16.4 `notify` on `create_task` and `create_subtask`

`notify` (boolean, default `true`). `false` creates quietly: no `task_created` fan-out to project members, no `task_assigned` to the assignees, no `mention_description` for people mentioned in the description. The activity row, the live board update and self-assignment still happen, and assignees still see the task in My Tasks. With `false` the project-member lookup is skipped. The web actions never pass it.

Silencing assignee and mention notices is deliberate: `task_created` is an opt-in trigger that `create_subtask` never sends, so a flag that skipped only that notice would have changed almost nothing. The cost is that a person assigned by a quiet create gets no push or email. They can't replay the missed notice, and the task still shows in their My Tasks. Re-enabling assignee notices later is one condition in `createTask` and `createSubtask`.

### 16.5 `edit_task_description`

`edit_task_description({ taskId, append? , section? })` changes part of a description. Exactly one of `append` or `section` is required ("Pass exactly one of append or section."). The tool converts the Markdown in `description` mode (mentions through `resolveProjectUsers`, attachments through `listDescriptionAttachments`, so `![alt](attachment:<id>)` links resolve only to this task's own inline files and any other id stays plain text; the converted document is then checked against the description allowlist by `validateTiptapDoc`), and passes the document's blocks to `updateTaskDescription`.

- `append` (1 to 100,000 characters): added at the end. A description that is one empty paragraph is replaced instead.
- `section: { heading, content, mode? }`: `heading` (1 to 200 characters) matches the first top-level heading with that text, at any level, case-insensitively, ignoring leading `#`. The section runs to the next heading of the same or a higher level; a deeper heading stays inside it. `mode` `replace` (default) swaps the blocks and keeps the heading; `append` adds to the end of the section. A leading heading in `content` with the same text is dropped, so repeating the heading does not duplicate it.
- **Missing section:** added at the end under a new level-2 heading, spelled as the caller wrote it. A description that is one empty paragraph has that paragraph replaced instead. With empty `content`, or content that only repeats the heading, nothing is added and the call is a no-op (`changed: false`, `outcome: "unchanged"`).
- **Empty `content` with `mode: "replace"`** clears the section and keeps its heading.
- Images and files linked only from a replaced part are deleted (after the commit, storage first); appends delete nothing.
- The service reads the task row `FOR UPDATE` (trashed tasks excluded) and merges inside one transaction, so two `edit_task_description` calls at the same moment are applied one after the other. Two appends both keep their text. If both replace the same section, the later one wins. The transaction also saves the previous description as the task's description snapshot, as `update_task` does. `update_task` (a full replace) takes no such lock and can still overwrite a concurrent edit, and so can a stale web editor. The lock protects partial edits from each other only.
- The stored description may be an object (MCP) or a JSON string (the web editor). The service reads both and always writes an object. A stored value that is not a document reads "This description can't be edited in parts. Replace it with update_task."
- Needs Edit on the project. After a real change the service writes the activity row `description_updated`, sends `mention_description` to newly added mentions, and refreshes the workspace. The activity feed reads "added to the description" for `append`, `updated the "<heading>" section of the description` for a replaced or extended section, and `added a "<heading>" section to the description` for a created one. The agent's id is stamped on the row.
- A merge that equals the stored document writes nothing and returns `changed: false`; that check runs before the size cap. The merged document may serialize to at most 1,000,000 characters.
- Result: `{ changed, outcome: "appended" | "replaced" | "created" | "unchanged", url }`. `changed: false` means nothing was written, and the tool then always reports `outcome: "unchanged"`: a replace with identical text, an append that adds nothing, or a missing section with nothing to add. (The service names the outcome it would have had; the tool maps it so a no-op never reads as a change.) Not idempotent (no `idempotentHint`): a second append adds the text again.

### 16.6 Gates, limits and fixed errors

All three tools go through `define()`. `whoami` is read-only. `update_comment` and `edit_task_description` are refused for a read-scope token ("This token is read-only."), then for a connection whose session could not be attached, then counted against `mcp:write` (60 a minute) only. None of the three counts against `mcp:create` or `mcp:create-hour`. `edit_task_description` names a `taskId`, so it keeps an agent's working-now claim alive.

Every tool that counts against `mcp:create` (the five create tools `create_task`, `create_subtask`, `create_project`, `create_list`, `create_status`, and `set_task_tags` with `createMissing: true`) now also consumes `mcp:create-hour:<userId>` (300 an hour, §11.4). Rejected calls count, and the cap covers all of those calls together.

| Text | When |
|---|---|
| "Pass exactly one of append or section." | `edit_task_description` with neither or both. |
| "Use waitingOnMe or statusRoles, not both." | `list_my_tasks` with both. |
| "Comment not found" | `update_comment` for a missing or deleted comment, or one in a project the caller can't open. |
| "You can only edit your own comments: those with author.isMe true in get_task." | `update_comment` on a comment written by another identity (the service's text is "You can only edit your own comments"). |
| "The comment text could not be converted." | `update_comment` whose Markdown does not become a comment document with content. |
| "The description would be over 1,000,000 characters. Shorten it, or replace it with update_task." | `edit_task_description` whose result is too large. |
| "This description can't be edited in parts. Replace it with update_task." | `edit_task_description` on a stored description that is not a readable document. |
| "The section heading must have 1 to 200 characters of text." | `edit_task_description` with a heading that is empty after normalization or over 200 characters. |

All of them are in `SAFE_ERRORS` (or fixed in `lib/mcp/server.ts`), as is "Invalid cursor" for a bad `waiting` cursor.

### 16.7 The waiting queue

The queue of a person holds the tasks that wait on them. It is derived on every read (`lib/services/waiting-queue.ts`); no column stores it, and 0.13.0 has no migration. A task is in the queue of person P when all of these hold:

- It is not in the Trash, not archived, and its list is not archived.
- Its project is one the caller can open (`actorAccessibleSpaceIds`, so a named agent only sees projects it holds a grant on).
- Its status has the role `waiting_on_owner`.
- P is a human assignee of the task, **or** the latest `status_changed` row of the task whose `to` is the task's current status was written by P through an agent. That means the row has an agent id, or its `source` is `mcp`. A personal token without a session counts as P's agent.

How it behaves:

- A person's own move on the web does not put the task in their own queue. Someone who parks a card in "Waiting on You" usually means someone else, and the assignees still see it. The latest move decides: if P's agent moves a card in, P moves it out by hand and back in by hand, P's agent no longer holds it.
- `waiting.since` is the time of that move. With no move row it is the task's last update, so a later edit, assignment or restore from the Trash makes the wait look shorter, and the `(since, id)` cursor can skip or repeat a row between two pages.
- Order: oldest wait first, then task id. Scope: every workspace the caller may use, like My Tasks; `workspaceId` narrows it.
- `setTaskStatus` (MCP `set_task_status`, and the web status change) and the web `bulkUpdateStatus` log `status_changed` with `to`. A list move (`moveTask`, `bulkMoveTasks`) writes only `task_moved`, which ends the agent-moved queue entry: the card leaves the owner's queue unless they are assigned, and then it shows with no `movedBy` and `since` set to the last update.
- A card an agent creates straight into a waiting status (`create_task` with a `statusId`), a duplicate, an import, and a status that gets the role later have no move row and send no notice. They are in the queue only for their human assignees. To queue a card for the owner, the agent moves it with `set_task_status`.

The same read model feeds `list_my_tasks` with `waitingOnMe`, the "Waiting on you" group at the top of My Tasks, and the sidebar count on My Tasks. The count comes from `GET /api/me/waiting-on-me`, which answers `{ count }` for the signed-in person across all their workspaces, or `401 { "error": "Unauthorized" }` without a session. The sidebar refreshes it every 30 seconds and on live updates. The My Tasks page refreshes quietly on live updates for the open workspace; other workspaces update on the next visit.

### 16.8 The "Waiting on you" notification

- **Trigger.** `waiting_on_you`, labeled "Waiting on you" in the notification settings and as an Inbox filter. In-app, push and email default on, sound off. It is not an opt-in trigger. People's saved preferences and muted tasks still apply.
- **When.** A task's status really changes into a status with role `waiting_on_owner`. Setting the same status again sends nothing. The callers are `setTaskStatus` (MCP `set_task_status` and the web status change) and the web `bulkUpdateStatus`. `moveTask` and `bulkMoveTasks` don't send it: a move between lists is not a request.
- **Who.**
  - `setTaskStatus`: the task's human assignees, plus the actor's own user when the actor is not the web. An agent that moves a task into a waiting status therefore tells its owner.
  - `bulkUpdateStatus`: each changed task's human assignees, grouped per recipient, so a person with several tasks gets one notification.
- **Self-filter exception.** `createNotifications` normally drops the actor from the recipients. `includeActorUser: true` keeps the actor's own user. Only `setTaskStatus` passes it, and only for a non-web actor. Mute and preference checks still apply.
- **No double notice.** People who get `waiting_on_you` for a move are left out of that move's `task_status_changed` (or `task_completed`) notification, so a watcher who is also an assignee gets one notice.
- **Titles.** `<name> is waiting on you: "<task title>"`. The name follows the other notification titles: a person's own name for a web move, `<agent> (agent)` for a named agent, `<session> (agent for <owner>)` for a session. A personal token without a session reads `<person> (agent)`, so it does not look like the person asked in person. A bulk move of several tasks reads `<name> is waiting on you for N tasks`, with the first five task titles joined by ", " (and "…" after five) as the body.
