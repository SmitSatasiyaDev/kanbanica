---
name: 'Scrubbing .superpowers records before a release commit'
description: 'The commit-privacy hook blocks emails in .superpowers diffs; cp -n keeps newer tracked reports; the server-name grep also hits worker queue code'
metadata:
  type: reference
  modified: 2026-12-06
---

Release branches copy the lead checkout .superpowers plan and sdd folder into the branch. Use cp -Rn (never overwrite): files already tracked on the branch are newer than the lead copy, and cp -Rn exits 1 when it skips them, which is fine. The commit-privacy hook rejects the commit when a saved git log header holds the author email (review diffs named merge-*-cc.diff carry an Author line): replace that line with a neutral one. A scrub grep for the home prefix also matches the release brief text that spells out the grep, so reword that line. The server-name word in the grep also matches the pg-boss queue code in saved diffs and reports (the worker queue file name and its schedule and send calls); those are code, not the host, so leave them and say so in the report. Edit tool replace_all on the home prefix per file is enough, no sed needed. Why: each cost a failed commit, a stale overwrite or a false alarm during the 0.13.0 and 0.14.0 releases.
