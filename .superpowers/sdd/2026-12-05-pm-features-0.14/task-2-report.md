# Task 2 report: token scope ladder

Branch `wt-14-task2`. No push.

## Base note (read this first)

The task base `00ebf83` (feat/pm-integrations with Task 1) holds 40 MCP tools, not 43: `whoami`, `update_comment` and `edit_task_description` (0.13.0) are on `feat/pm-agent-workflow`, which had moved on. To cover the 43 tools of PF-02/PF-19 (and to own `whoami` per PF-11), commit `9d5b137` merges `feat/pm-agent-workflow` (at `c19a00d`) into this branch. The merge was clean (no conflicts). When the lead merges this branch into feat/pm-integrations, the 0.13.0 history comes with it. If 0.13.0 tools change after `c19a00d`, any new tool needs a `minScope`, or typecheck fails (it is a required field).

## Result

- `lib/token-scopes.ts` (pure, client-safe) with the ladder `read < comment < tasks < write`.
- `define` in `lib/mcp/server.ts` gates on `scopeAllows(actor.scope, def.minScope)` first, before the agent refusal, session check and rate limits. A `read` token still gets `This token is read-only.`; others get `This token's scope doesn't allow this tool.`
- All 43 tools carry `minScope` (placed on the line after `define("name", {`), literal map below. `readOnly` stays; a test keeps `readOnly <=> minScope === "read"`.
- `Actor.scope` is `TokenScope`; `resolveApiToken` and `lib/agents.ts` use `parseTokenScope` (unknown, null, `admin` become `read`); both actions use `z.enum(TOKEN_SCOPES)`.
- `whoami`: output scope is the actor's `TokenScope`; description says "scope is read, comment, tasks or write" (PF-11). The conditional `creates` function (0.13.0 `set_task_tags`) is untouched and works with `minScope`.
- UI: token dialog and agent dialog list the four labels, each with its help line as option description; new tokens default to `tasks`, agents keep `write`; token and agent rows show the label (an old `write` row now reads "Full access", an old `read` row "Read only").

## Exact exports

`lib/token-scopes.ts`
```ts
export const TOKEN_SCOPES = ["read", "comment", "tasks", "write"] as const;
export type TokenScope = (typeof TOKEN_SCOPES)[number];
export function parseTokenScope(value: unknown): TokenScope;
export function scopeAllows(have: TokenScope, need: TokenScope): boolean;
export const TOKEN_SCOPE_LABELS: Record<TokenScope, string>;
export const TOKEN_SCOPE_HELP: Record<TokenScope, string>;
export const SCOPE_ERROR = "This token's scope doesn't allow this tool.";
```
- `lib/api-token.ts` re-exports `TOKEN_SCOPES` and `TokenScope`.
- `ToolDef` in `lib/mcp/server.ts` has a required `minScope: TokenScope`. `SAFE_ERRORS` has `[SCOPE_ERROR, SCOPE_ERROR]`.
- `components/ui/select.tsx`: `SelectItem` takes an optional `description` (a muted second line in the list; the trigger shows the label only). Not in the brief's file list, but the "option description" needs it.

## Scope map for the 43 base tools (Task 9 extends it to 49)

The literal map is `TOOL_SCOPES` in `lib/mcp/server.test.ts` ("token scope ladder" describe). Task 9 adds its six tools there; the invariant and tier tests run on whatever is registered.
- `read` (16): list_workspaces, list_my_tasks, list_agent_tasks, search_tasks, get_task, get_attachment, list_task_statuses, list_statuses, list_projects, list_lists, list_members, list_notifications, get_current_sprint, list_tasks, list_tags, whoami.
- `comment` (5): add_comment, update_comment, start_session, end_session, mark_notifications_read.
- `tasks` (16): set_task_status, complete_task, assign_task, assign_agent, start_work, stop_work, upload_attachment, create_task, create_subtask, update_task, edit_task_description, set_task_tags, link_tasks, unlink_tasks, add_external_link, remove_external_link.
- `write` (6): create_project, create_list, create_status, update_status, reorder_statuses, delete_status.
- Total 16 + 5 + 16 + 6 = 43.

Task 9's six tools per Ruling 17: `list_custom_fields`, `list_card_templates` read; `mark_duplicate`, `archive_task`, `unarchive_task`, `set_custom_field` tasks.

## Labels and help (Ruling 17, PF-29)

- read: "Read only" / "See workspaces, projects, tasks, comments and files. Changes nothing."
- comment: "Read and comment" / "Also post comments (including screenshots on its comments), mark its own notifications read and name its agent session."
- tasks: "Read and edit tasks" / "Also create and change tasks: status, assignees, tags, links, custom fields, files and archive."
- write: "Full access" / "Also create projects and lists and manage statuses."

Note for Task 13 (docs): `add_comment` accepts up to five images (stored attachments) at the `comment` tier while `upload_attachment` is `tasks`, so a `comment` token can store files up to the existing upload limit. Say so in `docs/permission-model.md` and the `docs/mcp.md` scope table (PF-29). `docs/mcp.md` §16 `whoami` text and `docs/mcp-user-guide.md` (it still says "Read & write" in lines 14, 29, 228) need the four labels.

## TDD evidence

- RED (first run, before any production code): `pnpm vitest run lib/token-scopes.test.ts lib/api-token.test.ts lib/mcp/server.test.ts` gave 3 files failed (token-scopes and server.test fail on the missing module import), plus `api-token.test.ts`: "comment and tasks tokens resolve to their scope" expected 'comment', received 'read'; "an agent's scope comes from its row" same.
- RED for the actions: with the two `z.enum` lines temporarily restored to `["read","write"]`, `app/actions/api-token.test.ts` and `app/actions/agent.test.ts` failed 4 tests ("accepts the comment scope", "... tasks scope", and the two agent equivalents). Restored after.
- GREEN: same files plus `lib/agents.test.ts` and the two action tests: 6 files, 699 tests passed.

## Tests added

- `lib/token-scopes.test.ts` (6): all 16 `scopeAllows` pairs, `parseTokenScope` (unknown, null, admin, wrong case), labels and help, error text.
- `lib/api-token.test.ts` (3 new): unknown stored scope, comment and tasks tokens, agent scope from its row (incl. an unknown agent scope).
- `app/actions/api-token.test.ts`, `app/actions/agent.test.ts`: each accepts `comment` and `tasks`.
- `lib/mcp/server.test.ts`: "the scope map matches Ruling 17" (literal 43-tool map equals the registered names, tier lists), "every tool declares minScope, and readOnly tools exactly are read", per-write-tool "refused one tier below its minScope and runs at it" (27 cases, `consumeRateLimits` and `markSessionWrite` not called on refusal), "a comment token is refused tasks tools before any rate limit", scope refusal before the session-attach check, "a read token still gets This token is read-only.", "a tasks token is refused create_project with the scope message", "a write token runs every tool tier", "a comment token can still read", `whoami` with a tasks and a comment token. The `writes` list was hoisted to module scope so both the read-only and the ladder tests share it. The `whoami` description assertion now expects "read, comment, tasks or write".

## Verification

- Docker on the remote build host, whole worktree: `pnpm typecheck` clean, `pnpm lint:tokens` clean, `pnpm test` 211 files passed (1 skipped), 3966 tests passed (1 skipped).
- Biome (`check --linter-enabled=false`, so formatting and import order) clean on every touched source file. The full lint has the repo's pre-existing findings in these files; none were added by the scope code.
- Manual check on a preview stack (BrowserOS Neo, dark at 1728 wide; light via the `dark` class off at 390 and 1440 in same-origin frames):
  - Created a "Read and comment" token. Over MCP: `list_workspaces` ok, `mark_notifications_read` ok, `add_comment` passes the gate (answers "Task not found" for a made-up id), `create_task` and `create_project` return "This token's scope doesn't allow this tool."
  - Created an agent "Read and edit tasks": `create_list` returns the scope message; `create_task` and `set_task_status` get past the gate.
  - Token dialog default is "Read and edit tasks"; the list with descriptions renders on a dark and a light surface; the token and agent rows show the label.
  - The agent dialog's select list has `min-w-72` so the help lines do not wrap into four short lines inside the half-width column.
- Preview stack, tunnel and remote copies were removed. A few anonymous Docker volumes from the throwaway Postgres container may remain on the build host; I could not tell mine apart from others', so I left them.

## Self-review and concerns

- `scopeAllows` is only used in `define`; services keep their `actor.scope === "read"` refusals as depth, per Ruling 17.
- Existing 0.13.0 test assertion for the `whoami` description was updated, as PF-11 requires.
- `upload_attachment` stays `tasks`; `add_comment` with images is `comment` (PF-29 accepted cost).
- Browser tip for later UI tasks: `localhost:<port>` shares cookies across all previews, so another agent's sign-in logs yours out. Use `http://<name>.localhost:<port>` (and set `APP_URL` to it). `127.0.0.1` blocks Next dev resources from a `localhost` APP_URL origin mismatch and the page never hydrates.

## Fix round 1

Review finding: in `SelectItem` the description sat inside `role="option"`, so a screen reader read label and help as one long name.

- `components/ui/select.tsx`: `SelectItem` gets two `React.useId()` ids. With a `description`, the label span has the first id and the help span the second; the option sets `aria-labelledby` (label) and `aria-describedby` (help), so the accessible name stays the short label. Without a description neither attribute nor id is rendered. Both attributes sit before `{...props}`, so a caller can still override them.
- Test `components/ui/select.test.ts` (new, 2 tests, `renderToStaticMarkup`): "names the option by its label and describes it by the help line" and "adds no aria naming attributes without a description". RED first: with `aria-labelledby` removed, the first test failed ("expected undefined to be truthy"); restored, both pass.
- Verification (Docker on the build host): `pnpm typecheck` clean, `pnpm lint:tokens` clean, `pnpm vitest run components` 7 files, 39 tests passed. Biome ignores `components/ui/` in this repo, so there is nothing to check there.

Task 13 docs items:
- The default scope for a new token is now `tasks` ("Read and edit tasks"), so `docs/mcp-user-guide.md` line ~228 "Prefer **Read only**, a single workspace, and an expiry." must be reworded (for example: pick the lowest scope the tool needs; Read only if it only looks, and a single workspace and an expiry).
- `docs/mcp-user-guide.md` line ~207 says a read-only token can't name a session or start work. Now: a `read` token can do neither; a `comment` token can name a session (`start_session`, `end_session`) but can't `start_work` or `stop_work` (those are `tasks`).

## Worth remembering (project map lines for the lead to apply)

- `lib/token-scopes.ts`: the pure scope ladder (`TOKEN_SCOPES`, `parseTokenScope`, `scopeAllows`, labels, help, `SCOPE_ERROR`). `define` in `lib/mcp/server.ts` gates every tool on its required `minScope`; a new tool must set `minScope` and add itself to `TOOL_SCOPES` in `lib/mcp/server.test.ts`.
- `components/ui/select.tsx` `SelectItem` takes an optional `description` line.
- CLAUDE.md "MCP Server & API Tokens" rule line "read-scope tokens are refused on every mutation" becomes: tokens have scopes `read < comment < tasks < write`; each tool declares `minScope`; below it the call is refused before any rate limit.
