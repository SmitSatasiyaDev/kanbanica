# SDD ledger — plan: .superpowers/plans/2026-12-05-agents-as-authors.md
Spec: Kanbanica card #57 (bvak9i0zywpvlpk7y98om80j). Owner 2026-12-05: proceed without asking; merge, release 0.10.0, deploy the production server.
Base: started on top of feat/copy-project-statuses 1f550ec (0.9.0 not yet merged) — rebase onto main after 0.9.0 merges.
Ruling: start T1 before 0.9.0 merges (start-early) — cost: possible rebase conflicts in lib/services and lib/mcp/server.ts.
T1: dispatched (implementer ac398f5a71ac9ecb3, worktree), BASE 1f550ec
T1: DONE 6d56ce0; branch feat/agents-as-authors created at it
Serial: T4 after T3 (same service files); T6 after T2; T7 after T4+T5; T8 parallel with T6/T7; T9 last
T1: review dispatched (a25f5832bfdc92351); implementer ac398f5a71ac9ecb3 kept
T2: dispatched (a5cc51e92dda1d6e1), BASE 6d56ce0
T3: dispatched (a8722072bef098dc2), BASE 6d56ce0 — told to cover 0.9.0 services/tools in the cap
T5: dispatched (ae3f5a8168129d519), BASE 6d56ce0
T1: complete (commits 1f550ec..6d56ce0, review clean). Final-wave: empty-string agentId test + comment reflow; agent.ts:7-9 purgeUser comment overstated; orphaned agents (owner deleted) still count toward 25-agent cap — decide; activity-log.test import order
T5: DONE 810a5ae, merged into feat/agents-as-authors. Note for T7: overview cache may lack actorAgent* -> treat missing as null
T5: review dispatched (a85874d2f94054d27); implementer ae3f5a8168129d519 kept
T5: complete (commits 6d56ce0..810a5ae, review clean). Final-wave: join-assert tests for 3 readers; inbox search ignores agent names (doc/T7 note); overview cache 60s -> T7 treat missing as null
T2: DONE bbbf81e, merged into feat/agents-as-authors (merge commit). Concerns: audit meta w/o name on regen/revoke/delete; token name stale on rename; 25-agent cap race
T3: DONE_WITH_CONCERNS 5fd3600, merged. Touched status-service.ts (statusSeedsFromProject cap) + route.test.ts mock. Concern: agent actor workspaceId must be agent's workspace (check in T2 review); mark_notifications_read rate-limit before refusal
T2 review a4329a3ff9e628216; T3 review a143e409b28640a84; T4 dispatched aa677fb6deafc10d9 BASE e4a5ce0; T6 (UI) dispatched a0d2f6683eeb5945b BASE e4a5ce0
T2 review: Needs fixes (Important: audit meta incomplete). Fix round 1 sent to a5cc51e92dda1d6e1 incl. minors (cap lock, agent-row lock on token issue, avatar order)
T3 review: Needs fixes (Important: getListLocation uncapped -> create_task existence leak). Fix round 1 sent to a8722072bef098dc2 (project-service.ts + tests only). attachment-service comment routed to T4. Note for docs (T8): list_members unbounded by grants (decision 9) must be documented.
T3 fix round 1: 3de4168 merged into feat/agents-as-authors
T3: complete (commits 6d56ce0..3de4168, 1 fix round, re-review Approved). Nit: persistent mockResolvedValue in task-service-write.test.ts:672/686
T4: DONE 30b405b; merge into feat/agents-as-authors CONFLICTS in lib/services/task-service-write.test.ts (vs T3 fix 3de4168) -> T4 implementer resolves in its worktree
T4 review dispatched (a095e699caa13bad3) on 30b405b
T2 fix round 1: 9c5630d merged
T4 conflict resolved a31664c; merged into feat/agents-as-authors -> c079beb
T2 re-review dispatched (ad6b1fe08f6e4243e)
T7 (UI) dispatched a609c143fa18af916 BASE c079beb; T8 (docs) dispatched ab464fbf482f14435 BASE c079beb
T2: complete (commits 6d56ce0..9c5630d, 1 fix round, re-review Approved). Final-wave: revokeAgentToken no agent lock (revoke vs regenerate race); audit name read pre-lock; orphan avatar on failed DB save
T4: complete (commits e4a5ce0..30b405b + merge a31664c, review clean). Final-wave: CONTENT_NOTICE wording 'people or agents' (server.ts:322,680); undefined keys on web inserts (style); date edits write no activity (decision 13 gap)
T6 (UI): DONE a528910, merged -> c38e3aa. Unverified: avatar upload, light theme, narrow widths, MEMBER redirect, 25-limit tooltip, token states. Needs ui-reviewer.
Owner 2026-12-05: commit .superpowers (plans + sdd) to GitHub; scrub home paths/host names first.
