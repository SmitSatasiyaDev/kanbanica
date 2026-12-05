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
T8 (docs): DONE 1e632ad, merged. Final-wave: assign_task tool text 'assign yourself' -> for agents assigns the owner; docs describe T6/T7 UI from plan with caveat — refresh after T7.
T7 (UI): DONE_WITH_CONCERNS 96ac4b9, merged. Not rendered. Concern: activity rows w/o user now 'Deleted User' instead of 'System' (possible regression).
T6 code review af3f7fa92f3846280; T7 code review a3497a3fcab87d5a3. #56 CI rerun watcher acfab577400d93b06; picker re-check: SHIP.
0.9.0: PR #56 MERGED 3448c95 (gh --admin). Release watcher dispatched.
Merge main->feat/agents-as-authors dispatched (implementer ad0d7e1da87e1b504, worktree on 1630639). Hold further merges into feat/agents-as-authors until it lands (T6/T7 fix rounds go on top after).
T7: complete (commits c079beb..96ac4b9, review clean; 'System' label change is a no-op — activity_log.user_id NOT NULL). Final-wave: import order task-activity-feed.tsx:52; filter not reset when agent items vanish; reporter owner name via members lookup; reporter truncate class placement; pure tests for actorAuthor/notificationAuthor
Main merged into feat/agents-as-authors: ec04b8e (conflict only in status-service doc comment); 2320 tests green
0.10.0 acceptance dispatched (a9842989fe047eb1f, worktree on ec04b8e, stack kanbanica-accept10 :3920)
T6: complete (commits e4a5ce0..a528910, review clean). Final-wave (fix now): issue-new-token always 90d (add expiry select or note); reveal dialog server name 'kanbanica' collides with personal MCP -> serverName prop e.g. kanbanica-<agent-slug>; NAME_MAX_LENGTH/GrantLevel duplication. Park: settings nav stale after MCP off; AvatarUpload {image} test.
0.11.0 card #62 (a2e862mlfudb31sd5a8k9bus) created; architect aee0efabbea88d68e planning -> .superpowers/plans/2026-12-05-agents-view-and-sessions.md
Owner 2026-12-05: fix whatever needs fixing (incl. MCP server-name collision); no workspace rename needed.
Owner 2026-12-05: no questions, no deferring, no feature compromise. Ruling: every parked item (0.9.0 parks: FOR NO KEY UPDATE, service enum guard, extra token/ADMIN/copy-refusal tests, mock-constant drift, archived project/list structure changes, status type-change completion recompute, quick-actions picker, Task-5 minors; plus all 0.10.0 final-wave items) goes into the 0.10.0 final fix wave — cost: bigger 0.10.0 diff.
Owner 2026-12-05: deploy every version to the production server and report to anthology-84. 0.9.0 deploy agent a23f04dfb5c1842b6 (waits for release run 47522766728, pg_dump backup, tag bump). Peer told.
Owner clarification for 0.11.0: agents = disposable self-registered session identities (no admin entry, no list), tasks auto-assigned to creating session, Agents page shows work. Relayed to architect aee0efabbea88d68e. Ruling: keep 0.10.0 named agents as optional; sessions reuse agent table kind='session' (architect to confirm) — cost if wrong: replan of 0.11.0 data model only.
0.10.0 acceptance: ~122 PASS, 0 product FAIL; stack kanbanica-accept10 :3920 (localhost). Notes: create_task wording differs owner-unreachable vs no-grant; Reporter row missing on /task/[id] page (pre-existing?).
0.10.0 final review dispatched (ab13bc505d337f746, package review-final-3448c95..ec04b8e-code.diff); UI review dispatched (aff800c0caf08b73d) on :3920
0.9.0 LIVE on the production server (backup taken; IMAGE_TAG in .env). Ops note with host details moved to personal memory, removed from repo agent-memory.
0.10.0 final review: no Critical. Ruling R1: agents notify owner on direct address (assign/mention) — owner wants agent handoffs visible — cost: a bit more owner notification noise. Ruling R2: dashboardCategory follows type on updateStatus without explicit category. Server fix wave list: final-fix-wave-server.md; UI wave after UI review.
UI review 0.10.0: fix first (blocker: reporter name collapsed). UI fix list final-fix-wave-ui.md. Ruling: keep '(agent)' in stored notification titles (push/email), strip in badge rows. NotificationBell unused — no change.
0.10.0 fix waves: server a241075f64465abdb, UI a5c2d2ce9a8c953f4 (both base ec04b8e)
0.10.0 UI fix wave: DONE 9df85ee (worktree-agent-a5c2d2ce9a8c953f4), all 15 items, rendered on :3920. Non-component edits: workspace-overview.ts (firstListName query), notifications/page.tsx (2 lines), lib/agent-constants.ts (reconcile with server wave). Merge after server wave.
Added item 14 to server fix wave: reorder_statuses + position (anthology request; card created). After 0.10.0 deploy: reorder Anthology list cthccfyrw95zlpmloz3z2fvm to Plans,Todo,On Hold,In Progress,In Review,Waiting on You,Blocked,Done,Cancelled. Note: anthology created the 5 statuses itself; my create attempts were refused as duplicates (no dupes).
Board rules (anthology-84, owner's request): Kanbanica list statuses — Plans kl52oyt9lhodixmjtekr4qte, Todo yuw3jzovkfidys2zlupz92kj, On Hold b71thqwsjvg96oxobsgjpm6s, In Progress u8ec4fmc2p773tvl2dp4r9vj, In Review wdsfvnmg0lb168gp7pdeir04, Waiting on You pcp2c8kriw9aswpvfowacbct, Blocked uo03d88ao76t6qgsb5ltsmls, Done arngas1i8kbvex4cv4s8z69f, Cancelled nzxxgjbuqjnoc64qovlmqxb0. Move status same turn as each change. Cards: #83 fix pass (lykvyjll6q7e9e7jv6102kmi), #84 release 0.10.0 (az12cgllip8jdn5xbcfdrc2s), #85 release 0.11.0 (nuryah9rmtu5qxyxnnhscwfv). After 0.10.0: reorder Kanbanica list fghzjq323seb32xojjuv1yqs too.
Owner via anthology: fix order NOW. Ruling: one-off SQL reorder on prod for the 2 lists after pg_dump (ops agent) — no 0.9.1 hotfix, code fix rides 0.10.0 (imminent; 0.9.1 would duplicate the in-flight server wave) — cost: 0.10.0 timing. Item 15 default placement by type sent to server wave; card created.
Prod reorder DONE: both lists Plans..Cancelled (backup kanbanica-pre-status-reorder-20261205-135436.dump).
Server fix wave: DONE ec04b8e..c00bc9f (a241075f64465abdb), items 1-15. Merged UI wave 9df85ee in its worktree -> df1ba45 (agent-constants.ts add/add: comment-only, took server side). Lead test run bklq999ai. Scoped re-review a4698ac9c95bfa46f.
Fix-wave re-review: Approved (deviations a-e accepted; drag-reorder caller sends full list). 4 Minors sent back to a241075f64465abdb (owner: no deferring): category only on real type change; archived re-check under lock; dead cast; friendly web stale-reorder toast. Then Task 9 release.
Re-review minors: bab5d89+60d3920 (2474 tests). feat/agents-as-authors -> 60d3920. Scoped review a29ee52c0b77b958a; release commit (Task 9) a302a2db41494f337.
Minors re-review: Approved. Ruling: project row stays unlocked in lockList (archive reversible; FOR SHARE adds contention; createTask doesn't lock it either) — cost: a status change may land just after a project archive.
Release commit 6bb85c2 + ledger e127b78 pushed; PR #57 opened. Ops a20d07f663e51ab15: CI, merge --admin, release, backup + production server upgrade. Board: #83 Done; #84 #57 #82 #86 In Review.
0.10.0 SHIPPED: merge ce91d4e, CI 47531182884, release 47531335998, tag v0.10.0, image :0.10.0. Prod upgraded 0.9.0->0.10.0 (backup kanbanica-pre-0.10.0-20261205-145133.dump, chmod 600). Migrate ok, version 0.10.0, 307. uploads volume mounted for app+worker (migrate warning harmless; 0 attachments/avatars). reorder_statuses smoke-tested live. Board #57 #82 #84 #86 Done. anthology-84 told with signatures.
