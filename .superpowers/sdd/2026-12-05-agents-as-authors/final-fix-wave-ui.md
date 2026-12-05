# 0.10.0 final fix wave: UI (components/** only; one agent, one pass)
Sources: the final whole-branch review (UI half) and the browser UI review on the acceptance stack. The owner's rule: defer nothing. A server agent is changing lib/**, app/** (non-component) and docs in parallel, so edit only components/** and component-local test files.

From the final review:
1. I2: components/profile/token-reveal-dialog.tsx:48 hardcodes the MCP server name `kanbanica` in `claude mcp add`. Add `serverName?: string` (default "kanbanica") and use it in the setup command. agents-settings.tsx passes `kanbanica-${slug(agentName)}`: lowercase, `[^a-z0-9]+` collapsed to "-", trimmed, falling back to "agent". Make the warning copy agent-aware with a prop: for agents, "This token lets the agent act for you within its grants…" instead of "act as you", and "issue a new token" instead of "create a new one".
2. I4: the "Issue new token" dialog (agents-settings.tsx ~360-393, ~58, ~174) gets the same expiry Select as agent-form-dialog.tsx (30 / 90 / 365 / Never), defaulting to 90 and passed as expiresInDays. Share EXPIRY_OPTIONS (export it from one place).
3. M5 client half: the server agent creates lib/agent-constants.ts (AGENT_NAME_MAX_LENGTH, AGENT_GRANT_LEVELS, GrantLevel, MAX_AGENTS_PER_WORKSPACE, with no DB import). Switch agent-form-dialog.tsx and agents-settings.tsx to import from it and delete the duplicates and the "client file can't import" comment. Until that file lands on your base, create it yourself with exactly those exports and values copied from lib/agents.ts; the lead will reconcile identical content at merge.
4. M6 UI:
   a. task-activity-feed.tsx: `useEffect(() => { if (!hasAgentItems) setAuthorFilter("all"); }, [hasAgentItems])`, and move the AuthorName import into the sorted block.
   b. task-detail-panel.tsx: use `reporterAgent.ownerName` (the server adds it) for "for <owner>", falling back to the members lookup when it's absent.
   c. Agent form: add the muted line "View still allows comments and uploads." under the grant list.
5. AvatarUpload: extract a pure `avatarPreviewUrl(data)` helper (handles `{url}` and `{image}`) with a node vitest test.
6. Quick-actions picker: pass `copySources` into components/workspace-overview/quick-actions.tsx (~289), built the same way as workspace-shell.tsx:418-425 from the projects and first lists the overview already has. If the overview payload lacks them, add the minimal data via the component's existing props/data source. Don't edit app/actions/** without telling the lead in your report.

From the browser review:
7. BLOCKER: the Reporter row in the inbox task side panel shows the agent name as 3px wide at 768/1024/1440. It comes from `className="min-w-0 flex-1 truncate text-xs"` passed into AuthorName (task-detail-panel.tsx ~1507). Fix: wrap it in a `<div className="min-w-0 flex-1">`, or give AuthorName a `wrapperClassName`, so the name truncates properly and never collapses.
8. The agents table at 1440 (622px settings shell) wraps the name and Token cells badly. Give the name cell `min-w-[12rem]` with `line-clamp-2` + `title`, and Token `whitespace-nowrap`.
9. At 390 the table scrolls sideways and hides Access, Token and the row actions. Below `sm`, render each agent as a stacked card (name + badge + actions menu on the first line, then access and token lines), or at least put the actions menu next to the name.
10. After Remove in the agent Edit dialog, the avatar shows a blank circle in the dialog and the table until reload. Fix: `key={previewUrl ?? "none"}` on Avatar in avatar-upload.tsx, or make sure the fallback initials re-render.
11. Notifications: titles say "Agent A (agent) commented…" and also show the Agent badge. Keep the stored title as is (push and email need "(agent)"). In the inbox and bell rendering, when the row has an agent actor and shows the badge, strip the exact "<agentName> (agent)" prefix to "<agentName>".
12. Agent badge: the text is 10px; make it 11px as the brief says (contrast was fine).
13. Empty agent name: show an inline error with `aria-invalid` on the field, not only a toast.
14. The "Projects" label in the agent form matches the other labels' style (uppercase like Name, Access, Token expires).
15. At 390 an activity row wraps the owner name onto its own line ("…for Olivia Owner assigned Olivia / Owner"). Keep "for <owner>" together with `whitespace-nowrap` on that span and let the sentence wrap before it.
No change: NotificationBell has no importer (existing dead component). Leave it.
