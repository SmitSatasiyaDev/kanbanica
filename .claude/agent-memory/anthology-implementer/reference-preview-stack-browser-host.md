---
name: 'Preview stacks in BrowserOS need their own host name'
description: 'Several previews on localhost share one cookie jar, so sign-ins collide; use a name.localhost host'
metadata:
  type: reference
  modified: 2026-12-05
---

Open a preview stack at http://<name>.localhost:<port> and set APP_URL to the same value. Why: browser cookies are per host, not per port, so another agent's preview on localhost:<other port> overwrites the better-auth session cookie and your page is signed out mid-test (401 on every API call). 127.0.0.1 does not work either: Next dev blocks its dev resources for that origin, so the page never hydrates and buttons do nothing. How to apply: any BrowserOS check of a Next dev stack. Sign in by POSTing to /api/auth/sign-in/email from the page. Create the admin with pnpm create:admin <email> <name> --password-stdin (positional email and name; a --email flag becomes the email). Drive React dialogs with a real click_at or an in-page script that waits for the dialog; a bare element.click() right after hydration can be dropped. Same-origin iframes at 390 and 1440 wide give viewport checks, because the browser window is fixed at about 1728.
