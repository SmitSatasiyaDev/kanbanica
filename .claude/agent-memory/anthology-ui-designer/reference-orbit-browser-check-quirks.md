---
name: 'Orbit render-check quirks'
description: 'Session cookie collisions on 127.0.0.1, waitForText misses, fresh-DB ticket sequence gap when rendering Orbit support pages'
metadata:
  type: reference
  modified: 2026-12-06
---

Another agent stack on any 127.0.0.1 port overwrites the session cookie within seconds: start every run script with goto /login, fetch POST /api/auth/sign-in/email, then goto the target, and keep each scenario inside one run. page.waitForText returns matched false instead of throwing, and it does not match placeholder text, so check the returned value. A run over 60 s times out: split flows into several runs and reuse refs from one snapshot. On a fresh database support_ticket_sequence has no row, so POST /api/support/tickets answers 500 until `insert into support_ticket_sequence (id, value) values (1, 0)` is run. Why: each cost a retry while checking the Orbit tickets and help center pages.
