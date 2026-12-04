# Solution: configurable trusted client-IP source for auth rate limiting

**What changed**
- Better Auth 1.7.15 offers `advanced.ipAddress.ipAddressHeaders` (which headers
  to read), `trustedProxies` (IPs/CIDRs skipped when walking a forwarded chain),
  `ipv6Subnet` and `disableIpTracking`. Two optional env vars now map onto the
  first two:
  - `CLIENT_IP_HEADER` -> `ipAddressHeaders: [<lowercased header>]`
  - `TRUSTED_PROXY_IPS` -> `trustedProxies: [...]` (comma-separated IPs/CIDRs)
- `lib/client-ip.ts` holds the zod schemas and `buildIpAddressConfig()`. It is
  pure, so it is unit tested without booting the app. `lib/env.ts` uses the
  schemas, and `lib/auth.ts` passes the result as `advanced: { ipAddress }`.
- Invalid values stop the app at startup (a bad CIDR would otherwise be dropped
  by Better Auth with only a log warning).
- `disableIpTracking` is never set: it would switch rate limiting off.
- `.env.example` and `DEPLOYMENT.md` document the nginx setup (overwrite
  `X-Forwarded-For` and `X-Real-IP` with `$remote_addr`), a Caddy snippet
  (`header_up X-Real-IP {remote_host}`), loopback binding, and the matching env
  setting. `docker-compose.yml` keeps its published port and gains a comment
  showing `127.0.0.1:3000:3000`.

**Default when both are unset:** unchanged Better Auth behaviour. Rate limiting
stays on, nobody is locked out. The trade-off: a client that reaches the app
without a header-overwriting proxy can still rotate a single-address
`X-Forwarded-For`, and a proxy that appends to the header puts all users into one
shared bucket per endpoint. No library option fixes both without knowing the
proxy setup, so the docs tell self-hosters to set one of the variables. A default
that trusted no header would put every user in one bucket, and one that disabled
tracking would turn limiting off, so neither was chosen.

**Tests:** `lib/client-ip.test.ts` (schema parsing and the config mapping),
`lib/auth-client-ip.test.ts` (the real `auth` handler: a rotating fake
`X-Forwarded-For` is ignored with `CLIENT_IP_HEADER`, a fake leftmost hop is
ignored with `TRUSTED_PROXY_IPS`, distinct clients keep separate buckets, bad
values fail startup, and the unset default is pinned).

**Why it works:** The rate-limit key now comes from a header the operator knows
the proxy overwrites, or from the first address in the forwarded chain that is not
one of the operator's own proxies. Anything a client adds further left is never
read.
