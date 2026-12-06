---
name: 'Commit the .superpowers folder'
description: 'Owner 2026-12-05: plans and SDD ledgers in .superpowers go to GitHub on the feature branch; scrub home paths and private host names first'
metadata:
  type: feedback
  modified: 2026-12-05
---

Owner instruction, 2026-12-05: the .superpowers folder (plans/ and sdd/ ledgers, briefs, reports, review packages) must be committed and pushed, not left as git-ignored scratch. **Why:** the owner wants the planning and review record on GitHub. **How to apply:** commit each plan and its sdd workspace on that feature's branch (chore(superpowers): ...). The sdd-workspace script writes .superpowers/sdd/.gitignore with '*'; delete it. Before committing, replace absolute home paths with repo-relative ones and private server names with a generic name, because the repo is public. Do not delete the plan workspace at the end of a run.
