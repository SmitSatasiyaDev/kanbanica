---
name: 'Owner cut-offs end agent claims in the same transaction'
description: 'removeMember and purgeUser clear working claims through lib/agent-owner-cleanup.ts; build the subquery with QueryBuilder'
metadata:
  type: project
  modified: 2026-12-05
---

clearOwnedAgentClaims (workspace-scoped when given a workspace id) and endOwnedSessions in lib/agent-owner-cleanup.ts are called inside the removeMember transaction (claims only) and the purgeUser transaction right after the apiToken delete (sessions end, claims of every owned agent clear). The owned-agent subquery is built with drizzle QueryBuilder so it needs no db call and does not consume the shared db mock select queue. Why: agent tokens are revoked or deleted at those moments, so nothing would ever clear the claims, and they would keep showing under Working now for up to 30 minutes. How to apply: any new path that removes a user access (ban cleanup, guest demotion) should reuse these helpers; the removeMember test lists the exact write order, so a new write there needs that list updated.
