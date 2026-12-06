---
name: 'Private host name for the throwaway stack (own cookie jar)'
description: 'Use t<N>.127.0.0.1.nip.io:<port> so other agents on 127.0.0.1 or localhost cannot overwrite the session cookie; plus impersonation check needs a seeded project'
metadata:
  type: reference
  modified: 2026-12-06
---

Cookies are shared by host, not port, so every other agent stack on 127.0.0.1 or localhost signs you out within seconds, which breaks multi-hop flows such as impersonation (the /post-auth hop lands on /login). Fix: set APP_URL and BETTER_AUTH_URL to http://t<N>.127.0.0.1.nip.io:<port> in the compose file, add that host to allowedDevOrigins in next.config.mjs, and open the app by that name. It resolves to IPv4 loopback, so the Docker Desktop IPv6 reset does not apply; name.localhost does not work for this (curl returns nothing) even with a [::1] port mapping. Recreate the app container (compose up -d --force-recreate app) after changing the URL. For the impersonation banner, the target user needs a workspace with a project, list and one list_status (space, list, list_status rows), otherwise the app redirects to /onboarding and the banner never shows; the banner only renders inside a workspace route. Why: cost several failed runs during the Orbit Users check.
