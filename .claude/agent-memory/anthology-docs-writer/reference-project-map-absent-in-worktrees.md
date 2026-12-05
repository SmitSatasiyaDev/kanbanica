---
name: 'Project map file is not in agent worktrees'
description: 'reference-project-map.md is not present in agent worktrees, so map lines go in the report'
metadata:
  type: reference
  modified: 2026-12-05
---

Reads of .claude/memory/reference-project-map.md from an agent worktree fail with "No such file or directory" (seen in the agents-as-authors task reports). The lead applies map lines from the report under Worth remembering. Check once with a Read; if it fails, quote the error and list the map lines in the report.
