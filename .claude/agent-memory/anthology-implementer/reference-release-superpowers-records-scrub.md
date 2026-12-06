---
name: 'Scrubbing .superpowers records before a release commit'
description: 'Commit-privacy hook blocks emails in .superpowers diffs; cp -Rn keeps newer tracked reports; the brief grep is case-insensitive and hits app routes; server-name grep also hits pg-boss'
metadata:
  type: reference
  modified: 2026-12-06
---

Release branches copy the lead checkout .superpowers plan and sdd folder into the branch. Use cp -Rn (never overwrite): files already tracked on the branch are newer than the lead copy, and cp -Rn exits 1 when it skips them, which is fine. Compare with diff -rq afterwards. The commit-privacy hook rejects the commit when a saved git log header holds the author email (review diffs named merge-*-cc.diff carry an Author line): replace that line with a neutral one. A scrub grep for the home prefix also matches the release brief text that spells out the grep, so reword that brief line. The brief grep for the home prefix is case-insensitive, so it also matches the app routes under orbit/users and admin/users (hundreds of lines): run the home prefix case-sensitively plus the user name instead. The server-name word also matches the pg-boss import in saved diffs and the pg-boss library mention in agent memory notes; those are code, not the host. Edit tool replace_all on the home prefix per file is enough (Read one line of the file first), no sed. Why: each cost a failed commit, a stale overwrite or a false alarm during the 0.13.0, 0.14.0 and 0.15.0 releases.
