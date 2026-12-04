# Bug: auth rate limiting keys on a client-controlled X-Forwarded-For

**Symptom:** Login and password-reset throttling could be skipped by sending a
different fake `X-Forwarded-For` on every request, which allowed unlimited
password guessing. Separately, behind the nginx example in `DEPLOYMENT.md`,
every user shared one rate-limit bucket.

**Where:** `lib/auth.ts` (`rateLimit` with no `advanced.ipAddress`), and the
reverse-proxy section of `DEPLOYMENT.md`.

**Root cause:** Better Auth keys its rate limiter on the client IP it reads from
`X-Forwarded-For` by default, and accepts the header when it holds a single
address. Next.js only fills that header from the socket when the request did not
already carry one, so a direct client chooses its own rate-limit key. The app
had no way to say which header, or which proxies, to trust.

The nginx example set no `X-Forwarded-For`, so Next.js filled in the proxy's own
address and every user landed in the same bucket. The usual fix people reach
for, `$proxy_add_x_forwarded_for`, appends to the client's value. That gives a
multi-address header, which Better Auth refuses to guess from, so all users fall
into one shared per-endpoint bucket instead.

**How it was reproduced:** `lib/auth-client-ip.test.ts` builds the real `auth`
instance and posts six sign-up requests, each with a different single-address
`X-Forwarded-For`. None is throttled with the default configuration, while six
requests from one address are.
