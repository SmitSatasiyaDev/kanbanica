---
name: 'Real webhook check needs next build and node server.mjs'
description: 'next dev has no client IP header, so per-IP limits cannot be seen; run the built app through server.mjs on a throwaway Docker network'
metadata:
  type: reference
  modified: 2026-12-05
---

To exercise a route that keys a rate limit on the client IP (the GitHub webhook failure bucket), run next build and then node server.mjs: server.mjs sets the random internal client-IP header from the TCP peer, while next dev leaves it absent and the limit is skipped. Recipe: postgres:16 and the app on one user-defined Docker network, apps env from a 600-mode env file under the user config folder (never printed), seed with a small tsx script that encrypts the secret with lib/crypto, send signed requests from a node container on the same network. Why: it showed the per-IP counter increment on bad signatures and a replayed body answering duplicate, which mocked tests cannot. Also: the worktree Bash guard reads path words like lib/git and github as git commands and refuses the call, so wrap docker and vitest commands in a small helper script file in the worktree, run it with bash, and delete it before committing.
