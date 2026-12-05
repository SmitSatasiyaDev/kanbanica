---
name: 'Local app check: remote stack and task panel quirks'
description: 'Running the throwaway stack on the remote build host, opening the task panel, and headless combobox clicks'
metadata:
  type: reference
  modified: 2026-12-06
---

The throwaway compose stack can run on the remote build host: sync the worktree with the remote-run script, keep the compose file in a separate stack folder on the host, reuse the per-worktree node_modules volume as external, forward the port with ssh -N -L and browse a name.localhost host. After a code change, rsync again and HMR picks it up. List rows open the full task page, not the panel: TaskDetailPanel renders only inline in the Inbox (seed a notification row by SQL: workspace_id, recipient_id, trigger_type, entity_type TASK, entity_id, title, expires_at). Headless UI combobox options ignore a DOM element click: use page.click(ref) from a snapshot. A facet option click via evaluateInPage works for FacetFilter buttons inside [data-state=open]. Saved view prefs apply one render after load, so read rows after a short wait. Why: each cost a detour during the Task 10 epic UI check.
