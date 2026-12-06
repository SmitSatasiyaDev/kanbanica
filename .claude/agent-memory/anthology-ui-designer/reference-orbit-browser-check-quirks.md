---
name: 'Orbit render-check quirks'
description: 'Session cookie collisions, sign-in page, stale .next reload loop and waitForText misses when rendering Orbit pages on a throwaway stack'
metadata:
  type: reference
  modified: 2026-12-06
---

Another agent stack on any 127.0.0.1 port overwrites the session cookie within seconds: start every run script with a fetch POST to /api/auth/sign-in/email, then goto the target, and keep each scenario inside one run. Do that fetch from a page with no redirect such as /api/auth/ok: on /login the page navigates away as soon as the session cookie is set and the evaluate fails with "Inspected target navigated or closed". page.waitForText returns matched false instead of throwing, and it does not match placeholder text, so check the returned value. A run over 60 s times out: split flows into several runs. If a dev page sits on its skeleton and the server log prints Compiled over and over, the dev server is in a reload loop on a stale .next: stop the app container, delete .next in the worktree, start it again. A scratch Postgres on the compose network can run the opt-in pg tests: docker network connect the test container to the stack network, then set the test flag and a DATABASE_URL that points at the postgres service of that network. Run biome format only on the files you touched: a folder path such as app/api also rewrites other agents files. Why: each cost a retry while checking the Orbit tickets and help center pages.
