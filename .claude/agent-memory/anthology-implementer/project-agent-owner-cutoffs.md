---
name: 'Owner cut-offs end agent claims in the same transaction'
description: 'removeMember, changeMemberRole (to GUEST) and purgeUser clear working claims through lib/agent-owner-cleanup.ts, then refresh'
metadata:
  type: project
  modified: 2026-12-05
---

clearOwnedAgentClaims (workspace-scoped when given a workspace id) returns the distinct workspace ids it cleared (via returning); endOwnedSessions ends sessions. removeMember (claims only), changeMemberRole when a member becomes GUEST (claims only, after the role write, refresh after commit) and purgeUser (sessions end, claims of every owned agent clear, refresh once per returned workspace after commit) call them in the same transaction. The owned-agent subquery is built with drizzle QueryBuilder so it needs no db call and does not consume the shared db mock select queue. Why: agent tokens are revoked, deleted or the owner loses the access, so nothing would ever clear the claims, and they would keep showing under Working now for up to 30 minutes. How to apply: any new path that removes a user access (ban cleanup) should reuse these helpers and refresh the returned workspaces; mocks of tx.update need a where() that also offers returning(); the removeMember test lists the exact write order, so a new write there needs that list updated.
