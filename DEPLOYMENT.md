# Deploying Kanbanica (Self-Hosting for Teams)

This guide runs Kanbanica in **production on your own server** so your team can use it. It's the production counterpart to [SETUP.md](./SETUP.md) (which covers local development).

> **Two ways to run Kanbanica:**
> - **Local development** — contributors use `pnpm db:local` + `pnpm dev` (see [SETUP.md](./SETUP.md)). Unchanged.
> - **Self-hosting** — teams use **Docker Compose** (this guide). This is an *additional* option, not a replacement.

The stack runs as three long-lived services plus a one-shot migration step:

| Service | Command | What it does |
|---------|---------|--------------|
| **postgres** | — | The database (with a persistent volume). |
| **migrate** | `pnpm db:migrate:prod` | Applies pending DB migrations, then exits. Runs automatically on `up`. |
| **app** | `pnpm start` | The web server on port 3000. `pnpm start` runs `node server.mjs`, which wraps Next.js and works out each visitor's IP address (see [Client IP and rate limiting](#client-ip-and-rate-limiting)). |
| **worker** | `pnpm worker:start` | Background jobs: email, notification digests, due-date reminders, sprint auto-close. **Run exactly one.** |

`migrate`, `app` and `worker` are **the same image** with a different `command:` — see [Why one image](#why-one-image). You never build or pull a second one.

> **Deploying on a platform that runs the image once** (Dokploy, Coolify, CapRover, a bare `docker run`)? You don't have to split it up. Given **no** command, the image migrates and then runs the web server *and* the worker in that one container — see [Platforms that aren't Docker Compose](#platforms-that-arent-docker-compose).

Three compose files, and you use exactly one as the base:

| File | When |
|---|---|
| `docker-compose.yml` | **The normal one.** Bundled Postgres, pulls the published image. |
| `docker-compose.build.yml` | Building from source, because you changed the code. |
| `docker-compose.external-db.yml` | An *overlay* for your own Postgres. Layers onto either of the above. |

---

## 1. Prerequisites

- A Linux server with **Docker** and the **Docker Compose plugin** (`docker compose version`).
- A **domain** pointed at the server (e.g. `tasks.yourcompany.com`).
- **An authentication provider** — SMTP, Google OAuth, or `ALLOW_PASSWORD_SIGNUP=true`, configured either in `.env` (see step 3) **or from inside the app** after first boot (Settings → Integrations, or the `/setup` wizard's "Configure services" step — see [docs/integrations.md](./docs/integrations.md)). At least one is needed for anyone besides the first admin to sign in. Nothing checks for a provider at startup, so the app boots with no authentication provider configured, and `/setup` is always reachable.

---

## 2. Get the compose file and create `.env`

The published image means you don't need the repository — two files are enough:

```bash
mkdir kanbanica && cd kanbanica
curl -O https://raw.githubusercontent.com/stack256org/kanbanica/main/docker-compose.yml
curl -o .env https://raw.githubusercontent.com/stack256org/kanbanica/main/.env.example
```

Building from source instead (you're changing the code, or you want the image built on your own hardware)? Clone the repo and use `docker-compose.build.yml` everywhere this guide says `docker compose`:

```bash
git clone https://github.com/stack256org/kanbanica.git kanbanica
cd kanbanica
cp .env.example .env
```

---

## 3. Configure `.env` for production

Edit `.env` and set the following.

### Required

```bash
# Point at the bundled Postgres service (note host = "postgres", port 5432):
DATABASE_URL=postgresql://kanbanica:CHANGE_ME@postgres:5432/kanbanica

# A strong secret (generate one):  openssl rand -hex 32
APP_SECRET=<32+ random characters>

# Your real public URL (HTTPS). Read at runtime — no rebuild if it changes.
APP_URL=https://tasks.yourcompany.com

# Postgres provisioning (must match DATABASE_URL above):
POSTGRES_USER=kanbanica
POSTGRES_PASSWORD=CHANGE_ME
POSTGRES_DB=kanbanica
```

> Bringing your own database instead? See [Using an external PostgreSQL](#using-an-external-postgresql) — you set `DATABASE_URL` and skip the three `POSTGRES_*` variables entirely.

### At least one authentication provider (recommended — `.env` or in-app)

> **Registration is invite-only unless you open it.** Setting `ALLOW_PASSWORD_SIGNUP=true` (or turning on the sign-up switch in Orbit → Settings → Authentication) lets **anyone** create an account, by every method (password, magic link and Google), not only at `/signup`. Leave it off to keep the instance invite-only. Existing password accounts need nothing in order to sign in.

> SMTP, Google OAuth, and object storage no longer need to live in `.env` at
> all — set them once here to bring the instance up, or skip them and
> configure everything from the browser after your first boot (`/setup`'s
> "Configure services" step, or Settings → Integrations at any time after).
> Database-stored config takes priority over `.env`; `.env` remains the
> fallback for existing deployments and advanced setups. See
> [docs/integrations.md](./docs/integrations.md).

**Option A — SMTP** (enables magic-link login). See
[Production email (SMTP)](#production-email-smtp) below for provider choices and
DNS. Minimal shape:

```bash
SMTP_HOST=smtp.yourprovider.com
SMTP_PORT=587                      # 587 (STARTTLS) for most providers; some use 465
SMTP_USER=...
SMTP_PASS=...
EMAIL_FROM=noreply@yourdomain.com  # must be on a domain you've verified (SPF/DKIM)
```

**Option B — Google OAuth** (login without email):

```bash
GOOGLE_CLIENT_ID=...
GOOGLE_CLIENT_SECRET=...
```

Full walkthrough (Google Cloud Console, exact redirect URI, common mistakes): [docs/integrations.md](./docs/integrations.md#google-oauth).

**Option C — Email + password** (no external service at all): set `ALLOW_PASSWORD_SIGNUP=true`. This opens account creation to anyone, by every method, not just password (see the note above). Existing password accounts need nothing in order to sign in.

> If you configure **none of the three** anywhere (`.env` or in-app), nothing warns and nothing stops the app from starting. Your admin account still works, but nobody new can join except by invitation or invite link.

### Optional

- **File storage** — defaults to `STORAGE_DRIVER=local` (persisted in the `uploads` Docker volume). For object storage set `STORAGE_DRIVER=s3` (or `r2`) and the `S3_*` variables, or configure it in-app via Settings → Integrations. Details: [docs/integrations.md](./docs/integrations.md#file-storage-local-s3-r2).
- **Web Push (browser/desktop notifications)** — set the runtime `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` / `VAPID_SUBJECT` (`npx web-push generate-vapid-keys`) on the **app and worker**. That's all — the client fetches the public key at runtime from `/api/push/vapid-public-key`, so it works on **any** deployment (bare `pnpm build && pnpm start`, PM2, Vercel/Railway/Render/Coolify, Docker) with **no build-time key and no rebuild when keys rotate**. `NEXT_PUBLIC_VAPID_PUBLIC_KEY` is optional/legacy (a build-time fallback). Requires HTTPS (behind Cloudflare, use SSL mode **Full (strict)**); `/sw.js` is served `no-cache` so CDNs/browsers never keep a stale service worker. Details: [docs/integrations.md](./docs/integrations.md#web-push-vapid).

### Environment variable reference

Complete list of variables. Most are validated by `lib/env.ts`; `NEXT_PUBLIC_SHOW_LANDING_PAGE` and the Docker-only `POSTGRES_*`/`APP_PORT`/`APP_BIND` vars are read directly (`config/platform.ts`, `docker-compose.yml`) and aren't part of that schema. "Client" means it's inlined into the browser bundle at build time (`NEXT_PUBLIC_*`).

| Variable | Required? | Default | Purpose |
|----------|-----------|---------|---------|
| `DATABASE_URL` | ✅ always | — | PostgreSQL connection string (Docker: host `postgres`, port `5432`). |
| `APP_SECRET` | ✅ always | — | Better Auth signing secret; 32+ chars (`openssl rand -hex 32`). Also keys the encryption of secrets saved in Settings → Integrations; rotating it signs everyone out and makes those unreadable. Decryption then throws, and the Orbit Integrations page and `/login` fail, so you can't just re-enter them in the UI. Restore the old `APP_SECRET`, or clear the encrypted columns with SQL and then re-enter the values in Orbit (SQL in [docs/integrations.md](./docs/integrations.md#5-secrets-and-app_secret)). A production server warns when it is shorter than 32 characters. |
| `APP_URL` | ✅ always | — | Public URL; used for auth, invite links, email content, file URLs. **Runtime** — change it and restart, no rebuild. (`NEXT_PUBLIC_APP_URL` is the deprecated old name and still works.) |
| `NODE_ENV` | — | `development` | Set to `production` in prod (compose/images already do). |
| `SMTP_HOST` / `SMTP_PORT` / `SMTP_USER` / `SMTP_PASS` / `EMAIL_FROM` | optional | `SMTP_PORT=587` | Magic-link + notification email. When SMTP is unconfigured, emails are logged to the server console instead of sent, in production too, and the logged text contains working sign-in, reset and invite links. Treat worker logs as sensitive. **Also switches signup email-verification on** — see [Authentication](#authentication). Configurable in-app instead (Settings → Integrations); a saved in-app value there takes priority and applies with no restart. |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | optional | — | Optional Google OAuth login. Configurable in-app instead (Settings → Integrations); a saved in-app value there takes priority but needs a restart to activate. |
| `ALLOW_PASSWORD_SIGNUP` | optional | `false` | Opens account creation to anyone, by every method (password, magic link and Google), not only `/signup`. Off = invite-only: a new account needs a workspace invitation or invite link. Existing users always sign in. A value saved in Orbit → Settings → Authentication wins over this variable; this one only applies while that switch has never been saved. |
| `GITHUB_WEBHOOKS_ENABLED` | optional | `false` | Lets workspace Owners and Admins connect GitHub repositories (Settings → Integrations) so pull requests and branches link to cards. Off = the webhook receiver answers 404 and the Integrations page is hidden; saved repositories are kept. A value saved in Orbit → Settings → GitHub webhooks wins over this variable; this one only applies while that switch has never been saved. Webhooks need a public `APP_URL` that GitHub can reach and a proxy that passes POST bodies up to 2 MiB. |
| `AUTO_PROMOTE_FIRST_ADMIN` | optional | `false` | Promotes the first user created through Better Auth's create hook to platform admin. On an empty instance there is no UI path to that, because every sign-in page redirects to `/setup` — see [§5 Create your first admin](#5-create-your-first-admin). |
| `EMAIL_WEBHOOK_SECRET` | optional | — | Auth for the SMTP provider delivery webhook. |
| `STORAGE_DRIVER` | optional | `local` | `local` (./uploads volume) or `s3` / `r2`. Configurable in-app instead (Settings → Integrations); a saved in-app value there takes priority and applies with no restart. |
| `S3_ENDPOINT` / `S3_REGION` / `S3_BUCKET` / `S3_ACCESS_KEY_ID` / `S3_SECRET_ACCESS_KEY` | needed if `STORAGE_DRIVER=s3\|r2` and not configured in-app | MinIO-style defaults | Object-storage credentials. `S3_ENDPOINT` for R2/MinIO; omit for AWS S3. |
| `S3_PUBLIC_URL` | optional | — | CDN/public origin for serving stored files. |
| `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` / `VAPID_SUBJECT` / `NEXT_PUBLIC_VAPID_PUBLIC_KEY` | optional | — | Web Push (`npx web-push generate-vapid-keys`). |
| `NEXT_PUBLIC_SUPPORT_EMAIL` | optional | `support@kanbanica.com` | Override the support email shown in the UI. **Client.** |
| `NEXT_PUBLIC_MARKETING_DOMAIN` | optional | `kanbanica.com` | Override the marketing domain shown in the UI. **Client.** |
| `NEXT_PUBLIC_SHOW_LANDING_PAGE` | optional | `false` | Serve the marketing landing page at `/` for logged-out visitors. Unset (default) redirects `/` → `/login` — the usual choice for a self-hosted instance. **Client.** |
| `POSTGRES_USER` / `POSTGRES_PASSWORD` / `POSTGRES_DB` | Docker only | `kanbanica` | Provision the bundled Postgres; must match `DATABASE_URL`. |
| `APP_PORT` | Docker only | `3000` | Host port mapped to the app container. |
| `APP_BIND` | Docker only | `127.0.0.1` | Host address the app port is published on. The default makes the app reachable from the host only (your reverse proxy). Set `0.0.0.0` to reach it directly from the network. IPv4 only; an IPv6 address must be in brackets (`[::1]`). See [Docker](#docker). |

### Using an external PostgreSQL

By default the stack runs a bundled `postgres` container. If you already have a
database — a company cluster, or a managed one — point `DATABASE_URL` at it and
add the overlay file, which skips the bundled container:

```bash
# Bundled Postgres (default, unchanged)
docker compose up -d

# Your own Postgres
docker compose -f docker-compose.yml -f docker-compose.external-db.yml up -d
```

The overlay only *subtracts*: it stops the `postgres` service from being created
and removes the "wait for postgres" dependency. Everything else — the app, the
worker, and the one-shot `migrate` job — is unchanged, so **migrations still run
automatically before the app starts**. `scripts/migrate.ts` waits for the
database itself (retrying with backoff up to ~2 min) instead of relying on a
container healthcheck, and takes a `pg_advisory_lock` so two concurrent deploys
can't apply the same migration twice.

Requires **Docker Compose ≥ 2.20** (for `depends_on.<service>.required`). Check
with `docker compose version`.

There is nothing provider-specific in Kanbanica: **any PostgreSQL 16+ reachable
over the network works.** Some example `DATABASE_URL`s:

```bash
# Self-managed / company cluster
DATABASE_URL=postgresql://kanbanica:pass@db.internal:5432/kanbanica

# Managed providers generally require TLS
DATABASE_URL=postgresql://user:pass@ep-xyz.neon.tech/kanbanica?sslmode=require
DATABASE_URL=postgresql://user:pass@xyz.rds.amazonaws.com:5432/kanbanica?sslmode=require

# Behind a transaction-mode pooler (pgbouncer)
DATABASE_URL=postgresql://user:pass@pooler.example.com:6543/kanbanica?sslmode=require&pgbouncer=true
```

**TLS.** `?sslmode=require` encrypts the connection without verifying the
server's certificate. Use `?sslmode=verify-full` to also verify it against the
system CA store — note this fails for providers that use a private CA (such as
AWS RDS's own root) unless that CA is installed in the image.

**Poolers.** Append `?pgbouncer=true` when connecting through a transaction-mode
pooler. Kanbanica then disables prepared statements, which pgbouncer cannot
support in that mode.

**A database on the Docker host** is not reachable as `localhost` from inside a
container. Use `host.docker.internal` and uncomment the `extra_hosts` block at
the bottom of `docker-compose.external-db.yml`.

**Connections.** The app, worker and migrate containers each open their own pool
(the app allows up to 20 connections). On small managed tiers with low
connection caps, keep that in mind when sizing.

**Copy-pasted URLs are normalised for you.** Connection strings from managed
providers often carry client-only parameters (`channel_binding`, `pgbouncer`,
`sslmode`, …). Kanbanica uses two different PostgreSQL drivers internally, and
they disagree about those parameters, so `lib/pg-connection.ts` strips them and
resolves TLS once for both. You can paste a provider's URL as-is.

### Authentication

Kanbanica ships three login methods. They all create the same session and the same
`user` row — one account per email address, no matter how someone signs in.

| Method | What it needs | Enabled when |
|--------|---------------|--------------|
| **Magic link** | SMTP (in production) | SMTP is configured, or the app is not in production (the link is then logged to the console) |
| **Google OAuth** | `GOOGLE_CLIENT_ID` + `GOOGLE_CLIENT_SECRET` | both are set |
| **Email + password** | nothing | sign-**in** is always accepted, and the login form always shows the password field. Sign-**up** needs the "Open sign-up" switch on (`ALLOW_PASSWORD_SIGNUP=true`, or Orbit → Settings → Authentication, which wins). |

"Who can create an account" follows the same switch. Off = invite-only for every method: a new account (password, magic link or Google) needs a workspace invitation or invite link. Existing users always sign in. On = open registration by every method.

Magic links and sign-in codes expire after 10 minutes.

#### Signup behaviour depends on SMTP

This surprises people, so it's worth stating plainly. **Configuring SMTP turns on email
verification for password signups.** The switch-over happens without a restart: the next
signup after you save SMTP settings gets the verification email.

| SMTP | What happens at `/signup` |
|------|---------------------------|
| **not configured** | Account is created and the user is signed in **immediately**. No verification email (there'd be no way to deliver it). |
| **configured** | A verification email is sent. The user **cannot sign in** until they click the link. |

Two consequences of the SMTP-configured path worth knowing:

- Only a **verified** account can later link Google to the same email. Better Auth refuses
  to attach an OAuth account to an unverified user, so an unverified password account that
  clicks "Continue with Google" gets an *account not linked* error. Verification is what
  flips that bit.
- Duplicate signups return a generic response instead of "user already exists", so the
  signup form doesn't leak which emails are registered.

Invitations are auto-accepted at sign-in only for a verified email. An unverified password
account (for example, one created while SMTP is off) joins through the workspace invite link
instead.

Password rules: **8–128 characters**, enforced server-side. `/forgot-password` only exists
when SMTP is configured, because without a mail path the reset link could never be delivered. The sign-up switch plays no part. "Forgot password?" shows on the login form whenever SMTP is configured. Without SMTP in production the form tells people to ask an admin, and an admin sets a new password in Orbit → Users → the user → "Set password" (it signs the user out everywhere and is audited as `orbit.user_password_set`). A forgotten admin password: another admin demotes the account, sets the password and promotes it again, or you run `pnpm create:admin <email> --password-stdin` (the only admin can't be demoted, so use the command for them).

Failed password sign-ins are limited per account: 10 failures per account and client address, and 100 per account across all addresses, in each 15-minute window. Past that, `/sign-in/email` answers 429 `TOO_MANY_SIGN_IN_ATTEMPTS` with a `Retry-After` header, and the login form says how many minutes to wait. Magic link, the sign-in code and Google are not affected. If someone is locked out and can't wait for the window to end, clear their counters in the database (the SQL is in [`docs/authentication.md`](./docs/authentication.md) § 9, "Failed password sign-ins, per account").

Full reference: [`docs/authentication.md`](./docs/authentication.md).

### Production email (SMTP)

Kanbanica sends magic-link and notification emails over **standard SMTP via
Nodemailer**, so it works with **any SMTP provider** — you bring the credentials.
Swapping providers is an **environment-variable change only**; no code changes.

Pick whichever fits your deployment:

| Provider | Free tier | Notes |
|----------|-----------|-------|
| **Resend** (recommended) | ~3,000/mo (100/day) | Best developer experience; great docs. Requires a verified domain. |
| **Brevo** | ~300/day | Generous free tier; can start without owning a domain. |
| **SMTP2GO** | ~1,000/mo | Very simple SMTP setup. |
| **Postmark** | 100/mo then paid | Best transactional deliverability. |
| **Amazon SES** | pay-as-you-go | Cheapest at scale; more setup (sandbox → production request). |

Typical settings (check your provider's dashboard for exact values):

```bash
# Example — Resend
SMTP_HOST=smtp.resend.com
SMTP_PORT=587
SMTP_USER=resend
SMTP_PASS=<your-api-key>
EMAIL_FROM="Kanbanica <noreply@yourdomain.com>"
```

**DNS / deliverability (required):** in your provider's dashboard, add and verify
your sending domain, then create the DNS records it gives you — **SPF** and
**DKIM** at minimum, plus a **DMARC** policy. `EMAIL_FROM` must be an address on
that verified domain, or mail is rejected or spam-filtered. Use port **587
(STARTTLS)** unless the provider specifies **465** (implicit TLS).

**Multiple deployments:** each instance (your hosted demo, and every self-hosted
install) sets its **own** `SMTP_*`/`EMAIL_FROM` in its own environment. Secrets
are never committed — the repo ships only an empty `.env.example`.

Local development needs **no SMTP**: magic links print to the terminal (see
[SETUP.md](./SETUP.md)).

Full details: [docs/integrations.md](./docs/integrations.md#smtp).

---

## 4. Bring it up

```bash
docker compose up -d
```

This pulls the image, starts Postgres, runs migrations (the `migrate` service) to completion, then starts `app` and `worker`.

Pin a version in production — `latest` moves with every release:

```bash
IMAGE_TAG=0.1.0 docker compose up -d
```

Building from source instead: `docker compose -f docker-compose.build.yml up -d --build`. On a small server, `next build` may need more heap than the default — prefix the build with `NODE_OPTIONS=--max-old-space-size=2048`.

Check status and health:

```bash
docker compose ps
curl -f http://localhost:3000/api/health     # → {"ok":true,"db":"connected"}
```

---

## 5. Create your first admin

**First-run setup (recommended):** open the app in a browser right after deploying. On a brand-new install (empty user table) every entry point redirects to the **`/setup` wizard** — enter a name, email, and password and you get the platform (Orbit) admin account, signed straight in. After that you sign in at `/login` with the same email and password, like every other user. No environment flag, no terminal step. The page disappears the moment the first user exists, so it can't be used to create a second admin.

### Advanced / recovery options

Not needed for a normal first launch — use these only if you prefer a different bootstrap or an instance ends up with zero admins.

- **`AUTO_PROMOTE_FIRST_ADMIN=true`**: promotes the first user created through Better Auth's create hook to admin, and only while that user is the only one in the table. It has **no UI path on an empty instance**: while no user exists, `/`, `/login`, `/signup` and `/post-auth` all redirect to `/setup`, and the `/setup` wizard inserts the admin directly, so the flag never runs. It only applies to a user created directly through the auth API. Use the `/setup` wizard or the CLI scripts below instead.
- **CLI scripts** — the recovery path if the sole admin was removed:

```bash
docker compose exec app pnpm make:admin you@yourcompany.com
```

> Any of the three containers can run this — they're the same image, and it ships the real `scripts/` directory plus `pnpm`. Use `exec worker` instead if you'd rather not touch the serving container.

| Script | Use when |
|---|---|
| `scripts/make-admin.ts <email>` | The user **already signed in** — promotes that existing account. |
| `scripts/create-admin.ts <email> --password-stdin [name]` | No account exists — creates one with a password that can sign in at `/login`. If the account already exists, it is promoted to admin, gets the new password, and is signed out everywhere. |

Pipe the password in so it never lands in your shell history or the process list:

```bash
IFS= read -rs PW && printf '%s' "$PW" | docker compose exec -T app pnpm create:admin you@yourcompany.com --password-stdin "Your Name"
```

The old form, `create-admin.ts <email> <password> [name]`, still works but is deprecated: it prints a warning because the password is visible in `ps` and shell history. The script lowercases the email, and it finds an existing account whatever its capitalization (fixing the stored case). If two accounts differ only by case, it stops and changes nothing.

---

## 6. HTTPS / reverse proxy

Run a reverse proxy in front of the app on port 3000 to terminate TLS on your domain.

The proxy should be the only way in. `docker-compose.yml` publishes the app port on `127.0.0.1` by default, so only a proxy on the same host can reach it. A bare `pnpm start` (no Docker) listens on all interfaces and has no bind-address setting, so firewall port 3000 so that only the proxy can reach it. Why this matters for rate limiting: see [Client IP and rate limiting](#client-ip-and-rate-limiting).

**Caddy** (automatic HTTPS) — `Caddyfile`:

```
tasks.yourcompany.com {
    reverse_proxy localhost:3000
}
```

Caddy needs no extra header settings.

**Nginx** — key points:

```nginx
server {
    server_name tasks.yourcompany.com;
    # nginx's default is 1 MB, which breaks attachment uploads (10 MB each).
    # The MCP endpoint (/api/mcp) accepts request bodies up to 40 MB, so allow a bit more.
    client_max_body_size 45m;
    location / {
        proxy_pass http://localhost:3000;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header X-Forwarded-Host $host;
        # Required: the app finds the visitor's IP from this header.
        # Without this line, visitors can fake their IP address.
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    }
    # Real-time (SSE): do not buffer this endpoint, or live updates lag/stall.
    location /api/me/notifications/stream {
        proxy_pass http://localhost:3000;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header Connection '';
        proxy_http_version 1.1;
        proxy_buffering off;
        proxy_cache off;
        proxy_read_timeout 24h;
    }
}
```

**Upload size limits.** The MCP endpoint (`/api/mcp`) accepts up to 40 MB per request (images and files travel as base64), so the proxy must allow it: `client_max_body_size 45m;` for nginx as above. Caddy has no request body limit by default. If the site is behind Cloudflare, note that its request body limit is 100 MB, so 40 MB fits.

Make sure `APP_URL` matches the public HTTPS URL. Auth uses it for secure cookies and callback/magic-link URLs.

### Client IP and rate limiting

Sign-in, sign-up, password-reset and magic-link requests are throttled per client IP, and each session records the IP it was created from. The app works out that IP by itself. There is nothing to configure.

#### How the app finds the visitor

`pnpm start` runs `node server.mjs`, a small server in front of Next.js. For every request it does this:

1. It takes the address of the TCP connection (the "peer"). A client cannot fake this one.
2. If the peer is a **trusted hop**, it moves one entry to the left in the `X-Forwarded-For` header and checks that address next. It repeats this while the current address is a trusted hop.
3. The first address that is not a trusted hop is the visitor.

Trusted hops are loopback (`127.0.0.0/8`, `::1`), private ranges (`10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`), link-local (`169.254.0.0/16`, `fe80::/10`), `fc00::/7`, and [Cloudflare's published ranges](#cloudflare). Everything else is not trusted, including `100.64.0.0/10` (Tailscale, carrier-grade NAT).

A visitor who connects straight to the app has a public peer address, so every header they send is ignored.

Some details:

- The `CF-Connecting-IP` header is used only when the walk stands on a Cloudflare address.
- `X-Real-IP`, `Forwarded` and `True-Client-IP` are never read.
- If an entry in the chain is malformed, or after 20 trusted hops have been walked, the app falls back to the last address that passed the trusted check. That is a proxy address (possibly taken from `X-Forwarded-For`), never an unchecked header value. Everyone behind that address then shares one rate-limit bucket. That is safe, but one user's burst can throttle the others.
- Better Auth reads the result from an internal header only. The server gives that header a random name for each process and deletes any copy a client sends. A client's own `X-Forwarded-For` never reaches the rate limiter directly.
- If the app is started without `server.mjs` (for example plain `next start`), it cannot see the connection. All auth rate limits then share one bucket, and a warning is logged when the auth module first loads. Start it with `pnpm start`.

#### Supported setups

| Setup | Works with no extra settings? | What to do |
|---|---|---|
| App reached directly (`APP_BIND=0.0.0.0`) | Yes | Nothing. The peer is the visitor. |
| Caddy | Yes | Nothing. Caddy replaces `X-Forwarded-For` when a client is not one of its trusted proxies, which is the default. |
| Traefik | Yes | Nothing. Traefik drops client-sent `X-Forwarded-*` headers and sets its own, which is the default. |
| nginx | Only with one line | Add `proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;` (or `$remote_addr`). nginx forwards client headers untouched unless you set this. |
| Load balancer or ingress that passes the client's `X-Forwarded-For` through unchanged (L4 balancer, Docker Swarm ingress, Kubernetes Service with SNAT) | **No** | These reach the app from a private address, so the app trusts the header and visitors can fake their IP. Not safe unless it overwrites `X-Forwarded-For`, or sits behind a proxy that does (Caddy, Traefik, or nginx with the line above). |
| Cloudflare, straight to the app | Partly | Visitor IPs are found correctly, but the Worker gap stays open (see [Cloudflare](#cloudflare)). The app speaks plain HTTP and cannot check an Authenticated Origin Pulls certificate. To close the gap, put Caddy or nginx in front to terminate TLS and verify the certificate (your own certificate, zone-level or per-hostname), or use [Cloudflare Tunnel](#cloudflare-tunnel) instead. Firewall the app to Cloudflare as well. |
| Cloudflare, then nginx / Caddy / Traefik | Yes | Same proxy rule as above, plus [Cloudflare](#cloudflare). |
| Cloudflare Tunnel | Yes | See [Cloudflare Tunnel](#cloudflare-tunnel). |

**nginx without the line is the one setup that fails.** The app then reads whatever `X-Forwarded-For` the visitor sent, so visitors can invent their own IP address and avoid the rate limit. If no header arrives at all, everyone shares the proxy's address instead. Both are fixed by the line above.

#### Cloudflare

The app trusts Cloudflare's published address ranges, so it can see through the Cloudflare edge to the visitor. Cloudflare's edge sets `CF-Connecting-IP` to the visitor's IP, and the app reads it only when the walk stands on a Cloudflare address.

What to know:

- **Visitor-sent copies.** If a visitor sends their own `CF-Connecting-IP`, Cloudflare rejected the request with error 1000 in our tests. Cloudflare lists this as one cause of that error but does not promise it, so the app does not rely on it.
- **"Remove visitor IP headers".** This Cloudflare managed transform deletes `CF-Connecting-IP`. The app then falls back to the Cloudflare edge address, and all your users share one rate-limit bucket. Leave it off.
- **Pseudo IPv4.** When this Cloudflare feature is on, `CF-Connecting-IP` can hold an address in `240.0.0.0/4`. The app treats it as the visitor address.
- **`True-Client-IP`.** Enterprise plans only, and not read by the app.
- **Workers.** A Worker in the same zone sends `CF-Connecting-IP` with the value of the `x-real-ip` header the Worker set. A Worker in another zone sends `2a06:98c0:3600::103`, so those requests share one bucket. A Worker that calls an origin outside Cloudflare controls the client IP headers. A foreign Worker gets in by calling your origin directly (by IP address or a non-proxied hostname). Requests through your proxied hostname carry Cloudflare's own value (see Workers above).
- **The range list.** The app ships with a bundled copy and refreshes it every 24 hours from `api.cloudflare.com`. That is one outbound HTTPS request a day. A server with no internet access keeps the bundled list. A downloaded list is rejected unless every entry is a public range no wider than /12 (IPv4) or /24 (IPv6), outside private, reserved, documentation and IPv6 transition ranges (6to4, Teredo). It also needs at most 500 entries and a response of at most 64 KiB. On any failure the app keeps the last valid list.

> **Trusting Cloudflare's address ranges does not prove that traffic comes from your Cloudflare account.** Another Cloudflare customer can run a Worker that calls your origin. That request arrives from a Cloudflare address with a `CF-Connecting-IP` value the other customer chose. This affects IP-based rate limiting and the IP address shown in a user's session list. To close the gap, use [Cloudflare Tunnel](#cloudflare-tunnel), or use Authenticated Origin Pulls with your own certificate (zone-level or per-hostname) **together with** a firewall that admits only Cloudflare (or only the tunnel). The shared Cloudflare certificate for Authenticated Origin Pulls is not enough, because all accounts use it. The app itself cannot check the certificate, so a TLS-terminating proxy in front of it has to: nginx with `ssl_verify_client on`, or Caddy with `tls { client_auth { ... } }`. Turning Authenticated Origin Pulls on in the Cloudflare dashboard and firewalling to Cloudflare, with no such proxy, does not close the gap. The test file `lib/client-ip/resolve.test.ts` proves the limitation (see "accepted limitation: Cloudflare Worker forgery").

A firewall rule is easy to get wrong with Docker. When Docker publishes the app port (`APP_BIND=0.0.0.0`), host firewall rules such as UFW are bypassed. A "Cloudflare only" rule must go in the `DOCKER-USER` iptables chain, or be enforced at the proxy or on a cloud firewall.

#### Cloudflare Tunnel

`cloudflared` adds no `X-Forwarded-For`, `CF-Connecting-IP`, `X-Real-IP` or `Forwarded` header. It passes on the headers from the Cloudflare edge unchanged. The edge adds the visitor's address to `X-Forwarded-For`. The app's peer is `cloudflared`, on loopback or the Docker network, which is a trusted hop. So the app steps one entry left and finds the visitor. `CF-Connecting-IP` is normally not needed here.

This is the safest Cloudflare setup, because the origin accepts connections only from the tunnel, as long as the app port is not published to the network (the compose default binds it to `127.0.0.1`). Keep untrusted programs off the network that `cloudflared` shares with the app.

#### Docker

- **Loopback by default.** `docker-compose.yml` publishes the app as `"${APP_BIND:-127.0.0.1}:${APP_PORT:-3000}:3000"`. Only the host itself can reach the app, so your reverse proxy is the only way in. Docker also publishes ports past UFW, so a plain `3000:3000` would be open to the whole internet whatever your firewall says.
- **Direct access.** To reach the app on port 3000 from the network without a proxy, set `APP_BIND=0.0.0.0` in `.env`. This is IPv4 only. An explicit IPv4 bind opens no IPv6 listener, and that is intended. Without an explicit bind, Docker serves IPv6 visitors through its userland proxy and the app sees them as the private Docker gateway address, which counts as a trusted hop, so those visitors can fake their IP. If you want IPv6, enable IPv6 on the Docker network (`enable_ipv6: true`), add an IPv6 publish line (for example `"[::]:3000:3000"`), and run `docker compose down` and `up` to recreate the network. An IPv6 bind address must be in brackets, for example `APP_BIND=[::1]`.
- **Dokploy, Coolify, Traefik.** These route to the container over a Docker network, not through the published port. Routing is unaffected by the loopback default.
- **Docker version.** Use Docker 28.0.0 or later. Before 28, machines on the same network segment could reach ports published on `127.0.0.1`.
- **Rootless Docker.** With the defaults, every visitor appears as the Docker gateway address. All users then share one rate limit, and visitors can fake their IP. Rootless Docker is safe only with RootlessKit 3.0 or later (Docker 29.5 or later) and `userland-proxy` set to `false`.
- **Docker Desktop.** Every visitor appears as `192.168.65.1`. Use it for development only.

#### Remaining risks

- **The local network.** Private addresses are trusted hops. Anyone who reaches the app, or your proxy, from a private address (a LAN, a VPC, a VPN, office users through NAT loopback, VPN users who open the public hostname) can send their own `X-Forwarded-For` and choose the IP the app records. The proxy appends their private address, which counts as a trusted hop. Never publish the app port on a network-facing interface without a proxy in front.
- **Shared container networks.** Anything on a Docker network shared with the app (Dokploy's `dokploy-network`, Coolify's predefined network) can reach port 3000 directly and fake its IP. Put the app and its proxy on a network of their own.
- **A proxy at a non-trusted address.** A proxy that reaches the app from `100.64.0.0/10` (Tailscale, carrier-grade NAT) or a public address is treated as the visitor. All users then share one bucket.
- **nginx without the `X-Forwarded-For` line**, as above.
- **Load balancers and ingresses that pass the client's `X-Forwarded-For` through unchanged** (an L4 balancer, Docker Swarm ingress, a Kubernetes Service with SNAT). They reach the app from a private address, so visitors can fake their IP. Not safe unless it overwrites `X-Forwarded-For`, or sits behind a proxy that does (Caddy, Traefik, or nginx with the line above).
- **Proxies that write `ip:port` into `X-Forwarded-For`** (for example Azure Application Gateway). Every visitor then shares the gateway's rate-limit bucket. That is safe but strict. Load balancers that connect from public addresses (for example GCP external load balancers) are treated as the visitor. Use a proxy that writes plain addresses, or put Caddy, nginx or Traefik in front.
- **Cloudflare Workers**, as above.

#### Upgrading from `CLIENT_IP_HEADER` and `TRUSTED_PROXY_IPS`

Both variables are gone. If either is still set, the app logs a one-time warning that it is no longer used and ignores it. Nothing else is required, and the app starts as usual. You can remove them from `.env`. Then check three things:

1. **Start command.** Production now runs `node server.mjs` (`pnpm start`) instead of `next start`. The Docker image does this for you. If you start the app yourself (PM2, systemd), change the command.
2. **nginx.** Make sure the location block has `proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;` (or `$remote_addr`).
3. **Docker Compose.** The app port is now published on `127.0.0.1`. If you reach the app directly on `:3000` from another machine, or your proxy runs elsewhere and connects to this host's IP, set `APP_BIND=0.0.0.0` in `.env`.

---

## 7. Backups & Restore

### Database backup

```bash
docker compose exec postgres pg_dump -U ${POSTGRES_USER:-kanbanica} ${POSTGRES_DB:-kanbanica} > backup-$(date +%F).sql
```

Automate this with cron on the host (outside the container) for regular, unattended backups:

```bash
# /etc/cron.d/kanbanica-backup — daily at 2am, keep 14 days
0 2 * * * cd /path/to/kanbanica && docker compose exec -T postgres pg_dump -U kanbanica kanbanica | gzip > /path/to/backups/kanbanica-$(date +\%F).sql.gz && find /path/to/backups -name 'kanbanica-*.sql.gz' -mtime +14 -delete
```

Using an [external PostgreSQL](#using-an-external-postgresql) instead of the bundled container? Use your provider's own backup/snapshot mechanism (most managed Postgres providers — RDS, Neon, Supabase, Railway, Render — take automated daily snapshots) in addition to, or instead of, `pg_dump`.

### Database restore

```bash
# Stop the app and worker so nothing writes during restore (leave postgres running)
docker compose stop app worker

# Restore into a fresh database (drops and recreates first — see db/reset.ts for the same logic)
docker compose exec -T postgres psql -U ${POSTGRES_USER:-kanbanica} -d ${POSTGRES_DB:-kanbanica} -c "DROP SCHEMA public CASCADE; CREATE SCHEMA public;"
docker compose exec -T postgres psql -U ${POSTGRES_USER:-kanbanica} -d ${POSTGRES_DB:-kanbanica} < backup-2026-07-01.sql

# Bring the app back up — the migrate service is a no-op if the restored dump is already current
docker compose up -d
```

If the backup predates a migration that's since been applied, run `docker compose up -d migrate` (or `pnpm db:migrate:prod`) after restoring, before starting `app`/`worker`, to bring the schema up to date.

### Uploaded files backup

- **`STORAGE_DRIVER=local`** (default): files live in the `uploads` Docker volume — back it up as a filesystem copy, e.g. `docker run --rm -v kanbanica_uploads:/data -v $(pwd):/backup alpine tar czf /backup/uploads-$(date +%F).tar.gz -C /data .` (adjust the volume name to match `docker compose config --volumes`). Restore by extracting the tarball back into the same named volume.
- **`STORAGE_DRIVER=s3` or `r2`**: files live in your S3/R2 bucket, not on this host. Your provider's durability (S3: 11 nines; R2: comparable) covers hardware failure, but **does not protect against accidental deletion from the app** (e.g. a bug that deletes the wrong key). For that, enable your bucket's own versioning/lifecycle rules (S3 bucket versioning, R2's equivalent) or a periodic bucket-to-bucket sync (`aws s3 sync` / `rclone`) to a second bucket — Kanbanica does not manage this for you.

### What's NOT covered by `pg_dump` alone

The database dump captures every table (tasks, workspaces, custom fields, time entries, etc.) but **not** the files referenced by `file_url` / `image` / attachment columns — those are storage keys, not blobs, so a DB-only restore leaves the app pointing at files that must be restored separately (see above). Back up both together and restore both together to avoid orphaned references.

### Disaster recovery checklist

1. Provision a fresh host/container with the same `docker-compose.yml` (or external DB target).
2. Restore the database (see above).
3. Restore uploads (local volume tarball, or confirm the S3/R2 bucket is intact/replicated).
4. Copy `.env` (or recreate it — see [step 3](#3-configure-env-for-production)) with the same `APP_SECRET` (rotating it invalidates all existing sessions and any encrypted data keyed on it).
5. `docker compose up -d` and verify `/api/health` returns 200.
6. Spot-check: sign in, open a workspace, confirm attachments/avatars render (proves storage wiring, not just DB restore).

There is currently no automated backup verification (e.g. periodic restore-to-scratch-DB drills) — treat backups as unverified until you've done a manual restore test at least once.

---

## 8. Updating

```bash
docker compose pull
docker compose up -d
```

The `migrate` service applies any new migrations automatically before the app starts. Building from source: `git pull && docker compose -f docker-compose.build.yml up -d --build`.

Pinning a version? Bump `IMAGE_TAG` and re-run those two commands. Because `app`, `worker` and `migrate` all resolve to the same `${IMAGE_TAG}`, there is no way to end up running an app against a schema its worker never migrated to.

### Upgrading to the hardening release (migrations 0042 and 0043)

Run migrations before starting the new app. The compose `migrate` service already does this; on other platforms follow [Platforms that aren't Docker Compose](#platforms-that-arent-docker-compose). Take a database backup first ([Backups & Restore](#7-backups--restore)): `0043` deletes rows.

- **`0042` adds three indexes** (`session.user_id`, `account.user_id`, `verification.identifier`). The migration runs in one transaction, so it can't use `CREATE INDEX CONCURRENTLY`. Writes to those tables wait while the indexes build, which takes seconds on a normal instance. Sign-ins block briefly; reads are unaffected.
- **`0043` removes orphaned project and channel memberships.** These are `space_member` and `channel_member` rows of people who are no longer active members of the workspace that owns the project or channel. They grant nothing today, so little visible changes: removed people stop appearing in a project's **Members** settings page, and someone removed and later re-invited now starts without their old project and channel access. Before deleting, the migration copies the rows into two backup tables.
- **Sessions end immediately when revoked.** The session cookie cache is gone, so a revoked, banned or deleted session stops working at once, and an open notification stream closes within 60 seconds. People who are signed in at upgrade time stay signed in.

#### The 0043 backup tables

| Table | Holds |
|---|---|
| `space_member_orphans_backup_0043` | The deleted `space_member` rows (`id`, `space_id`, `user_id`, `permission`, `created_at`, `updated_at`). |
| `channel_member_orphans_backup_0043` | The deleted `channel_member` rows (`channel_id`, `user_id`, `role`, `joined_at`). |

Three things to know:

- They are **not in the Drizzle schema**. `pnpm db:push` (a development command) offers to drop them. Don't use `db:push` against a database that still has them.
- They **keep user ids**, and account deletion does not clear them. Don't keep them longer than you need.
- Migrations never touch them again, so nothing drops them for you.

**Restore (only if someone needs the old access back).** Don't use a positional `INSERT ... SELECT *`: it fails on conflicts and breaks if a column is added later. Name the columns, skip rows that already exist, and skip rows whose project or channel is gone:

```sql
INSERT INTO space_member (id, space_id, user_id, permission, created_at, updated_at)
SELECT b.id, b.space_id, b.user_id, b.permission, b.created_at, b.updated_at
FROM space_member_orphans_backup_0043 b
WHERE EXISTS (SELECT 1 FROM space s WHERE s.id = b.space_id)
ON CONFLICT DO NOTHING;

INSERT INTO channel_member (channel_id, user_id, role, joined_at)
SELECT b.channel_id, b.user_id, b.role, b.joined_at
FROM channel_member_orphans_backup_0043 b
WHERE EXISTS (SELECT 1 FROM channel c WHERE c.id = b.channel_id)
ON CONFLICT DO NOTHING;
```

Restored rows grant access only to people who are active workspace members again. To restore one person only, add `AND b.user_id = '<user id>'` to each query.

**Drop** the tables once you've confirmed the release works and nobody needs old access restored. A few weeks is a sensible wait, and the sooner the better because they hold user ids. Dropping loses the backup for good; take a `pg_dump` first if you want to keep one:

```bash
docker compose exec -T postgres psql -U ${POSTGRES_USER:-kanbanica} -d ${POSTGRES_DB:-kanbanica} -c 'DROP TABLE IF EXISTS space_member_orphans_backup_0043, channel_member_orphans_backup_0043;'
```

### Upgrading to 0.11.0 (migration 0045, agent sessions)

Run migrations before starting the new app, as above. The compose `migrate` service does this. On other platforms, run `pnpm db:migrate:prod` with the new image first. The worker must be running: it schedules the `agents.session-sweep` job (every 15 minutes) that ends idle agent sessions and deletes the ones that never wrote anything.

Migration `0045_agents_view_and_sessions` deletes no rows and needs no backup beyond your normal one. What to expect while it runs:

- It limits its own lock waits. The first statement is `SET LOCAL lock_timeout = '5s'`. If a lock on a table can't be taken within 5 seconds, the statement fails, the migration rolls back and nothing is half applied. Run it again at a quieter time. The setting lasts until the end of the migration transaction. The migrator applies all pending migrations in one transaction, so when you skip several releases, the migrations after 0045 get the same 5-second limit.
- It builds five indexes first, before taking any lock on the `agent` table: two on `activity_log`, and one each on `comment`, `notification` and `task`. All five are partial and cover only rows that name an agent, so on a 0.10.0 database they are small. Each index build takes a lock that makes writes to its table wait (reads are not blocked), and the migration runs in one transaction, so it can't use `CREATE INDEX CONCURRENTLY`. Those locks are held until the whole transaction ends, not only while the index builds. The foreign keys added to `task_agent_assignee` also take a `SHARE ROW EXCLUSIVE` lock on `task` and `workspace` for the same time. The window for writes is therefore the time it takes to run the whole file, which is short because 0045 is small. On a test table with 1 million `activity_log` rows, the largest index built in about a quarter of a second. A much larger `activity_log` waits proportionally longer, so schedule the upgrade for a quiet period.
- The `agent` table changes are metadata only. `kind` is added with a default (`'agent'`), `workspace_id` becomes nullable, and the unique name index is rebuilt as a partial index in the same transaction. Every existing agent keeps working. The table holds at most 25 rows per workspace, so the lock is short.
- A new table, `task_agent_assignee`, records which agents are on which tasks.

A local development database that applied an earlier draft of 0045 must be reset (`pnpm db:reset`), because the migration was edited after it first ran.

### Upgrading to 0.12.0 (migration 0046, card model)

Back up first, as in § 7. Migration `0046_pm_card_model` deletes no rows, but it rewrites the constraints on `task` and `list_status`, and a backup is the only way back if you want to return to 0.11.0. The migration runs automatically on start: the compose `migrate` service does this. On other platforms, run `pnpm db:migrate:prod` with the new image before starting the app. What to expect while it runs:

- It limits its own lock waits. The first statement is `SET LOCAL lock_timeout = '5s'`. If a lock can't be taken within 5 seconds, the statement fails, the migration rolls back and nothing is half applied. Run it again at a quieter time, or stop the app first. The setting lasts until the end of the migration transaction. The migrator applies all pending migrations in one transaction, so when you skip several releases, the migrations after 0046 get the same 5-second limit.
- What it adds to `task`: `type` (text, default `task`, not null) and `external_ref` (text, nullable), the partial unique index `task_list_external_ref_unique` on (`list_id`, `external_ref`) for rows that have a ref and are not in the Trash, and the `task_type_check` constraint. It adds no workspace-wide `task` indexes.
- What it adds to `list_status`: a nullable `role` column and two CHECK constraints (`list_status_role_check` and `list_status_role_type_check`, which ties each role to a status type). It then sets a role on every status whose name and type match a template name exactly: Plans, Todo, On Hold, In Progress, In Review, Review, Waiting on You, Blocked, Done and Cancelled. A renamed status keeps no role.
- Two new tables, `task_link` (relates-to and duplicate-of links) and `task_external_link` (pull request, branch, commit and URL links), with their foreign keys and indexes. Both start empty.
- Locks. The migration runs in one transaction, so every lock it takes on `task` and `list_status` is held until the whole file finishes, not only while the statement runs. Adding the columns and the CHECK constraints takes an `ACCESS EXCLUSIVE` lock, so reads and writes on those two tables wait. Building the unique index and checking `task_type_check` scan every row of `task`, and the foreign keys on the new tables take a `SHARE ROW EXCLUSIVE` lock on `task` and `workspace`. The pause is therefore the time the whole file takes, which grows with the number of rows in `task`. It is short on most instances. Schedule the upgrade for a quiet period if you have a very large `task` table.

One behavior changes for boards that kept the old default statuses. Because the backfill gives the status named "Todo" the `todo` role, new tasks now land in Todo instead of the first Open status. On a board that has an Open status before Todo (for example Backlog, then Todo), that is a change. To get the old landing back, clear the role of that status in the project's status settings. `complete_task` and "Complete" likewise go to the status with the `done` role. See `docs/task-model.md`.

A local development database that applied an earlier draft of 0046 must be reset (`pnpm db:reset`, which deletes local data), because the migration was edited after it first ran. It gained `task_external_link_task_external_id_unique` and no longer creates the two workspace-wide `task` indexes. Installs that never ran a pre-release 0046 are not affected.

### Upgrading to 0.13.0 (no migration)

Back up as usual (§ 7). Release 0.13.0 has no schema change, so there is no migration to wait for and no new lock: `pnpm db:migrate:prod` finds nothing to apply. The worker must be running. A few things to know:

- The new "Waiting on you" notification has defaults for people who never saved a preference for it: in-app, push and email are on, sound is off. Anyone who is assigned to a task, or whose agent moves a task into a status with the role Waiting on You, gets an email unless they turn it off in their notification settings (or you turn off notification emails platform-wide in Orbit → Settings → Notifications).
- The daily `trash.auto-purge` job now also retries the files of deleted comments. When a comment is deleted and a file can't be removed from storage, its attachment row is kept (and hidden) instead of being lost, and the next daily run tries that file again, up to 500 per run. Nothing to configure. If your storage is down, expect failed-delete lines in the worker log each day until it is back.
- MCP create tools are now capped at 300 per hour per user, on top of the 30 per minute. See `docs/mcp.md`.

### Upgrading to 0.14.0 (migration 0047, PM integrations)

Back up first, as in § 7. Migration `0047_pm_integrations` deletes no rows and changes no existing value, but it adds a column and a constraint to `task`. It runs automatically on start: the compose `migrate` service does this. On other platforms, run `pnpm db:migrate:prod` with the new image before starting the app. The worker must be running: it schedules the daily `git.delivery-prune` job. What to expect while it runs:

- It limits its own lock waits. The first statement is `SET LOCAL lock_timeout = '5s'`. If a lock can't be taken within 5 seconds, the statement fails, the migration rolls back and nothing is half applied. Run it again at a quieter time, or stop the app first. The setting lasts until the end of the migration transaction. The migrator applies all pending migrations in one transaction, so when you skip several releases, the migrations after 0047 get the same 5-second limit.
- What it adds to `task`: the nullable `epic_id` column, a partial index on it, a self foreign key (`ON DELETE SET NULL`) and a CHECK that a task is not its own epic.
- Locks. The `ADD COLUMN` takes an `ACCESS EXCLUSIVE` lock on `task`, and the migration holds it until the whole file finishes, so reads and writes on `task` wait for that time. In that time the file makes three passes over the table: it builds the index on `epic_id`, validates the self foreign key and validates the CHECK constraint. The pause therefore grows with the number of rows in `task`. It is short on most instances. Run the upgrade with the app stopped, and if it fails with a lock timeout, run it again.
- What else it adds: `workspace.card_key_prefix` (nullable, with a CHECK), `integration_settings.github_webhooks_enabled` (nullable) and three empty tables, `task_template`, `git_repository_link` and `git_webhook_delivery`. No backfill.

What changes for people on the instance:

- Tokens and agents keep what they could do. A token that was Read only stays Read only, and Read and write is now called Full access. New tokens default to "Read and edit tasks".
- Card templates start empty, so nothing changes for card creation until an admin saves a template with Enforce on.
- GitHub webhooks are off. An instance admin turns them on in Orbit → Settings → GitHub webhooks, or sets `GITHUB_WEBHOOKS_ENABLED=true` while the switch has never been saved. `APP_URL` must be reachable from GitHub, and the proxy must pass POST bodies up to 2 MiB (the nginx example's `client_max_body_size 45m;` is enough). The webhook's per-IP failure limit needs the client IP header of § 6 ("Client IP and rate limiting"); without it that limit is skipped, and the per-repository limit still applies.
- Rotating `APP_SECRET` also makes each repository's webhook secret unreadable. The webhook answers 503 until you open Workspace Settings → Integrations and choose "Regenerate secret" for each repository, then paste the new secret into GitHub. See `docs/integrations.md` § 5.

A local development database that applied an earlier draft of 0047 must be reset (`pnpm db:reset`, which deletes local data), because the migration was edited after it first ran.

### Upgrading to 0.15.0 (migration 0048, channel uploads)

Back up the database first, as always (§ 7). Migration `0048_channel_attachment_pending` deletes no rows and changes no existing value. It runs automatically on start: the compose `migrate` service does this. On other platforms, run `pnpm db:migrate:prod` with the new image before starting the app. The worker must be running. The file has two statements:

- `SET LOCAL lock_timeout = '5s'`. If the lock on `channel_message_attachment` can't be taken within 5 seconds, the statement fails, the migration rolls back and nothing is half applied. Run it again at a quieter time. The migrator applies all pending migrations in one transaction, so when you skip several releases, the migrations after 0048 get the same 5-second limit.
- `ALTER TABLE "channel_message_attachment" ALTER COLUMN "message_id" DROP NOT NULL`. This is a metadata change with no table rewrite. Nothing else changes in the schema.

Why: attaching a file in a channel never worked, because the upload inserted a placeholder message id that the foreign key rejected. A channel upload now waits with a null `message_id` until the message is sent. The worker's daily `trash.auto-purge` job deletes uploads that were never sent after 24 hours, and the files of deleted channel messages that could not be deleted at the time, files first. Nothing to configure; its log line `[trash-auto-purge] channel attachments` shows counts only. A person can have 20 unsent uploads at once.

What changes for you and your users:

- **`/admin` is gone and its URLs redirect.** Every `/admin/*` URL answers a 307 redirect to its Orbit page (`/admin/users` goes to `/orbit/users`, and anything unmapped goes to `/orbit`). `/admin/login` goes to `/login`, and it brings an old bookmark to Orbit after sign-in. `/api/admin/**` is not redirected. A reverse-proxy rule that special-cased `/admin` can be removed. Admins use Orbit at `/orbit`, which you reach from "Admin Console" in the app's sidebar.
- **The password field is always on `/login`.** Everyone, admins included, sees email and password first. "Email me a magic link instead" shows when SMTP is configured or the app is not running in production. Who may create an account is unchanged: it is still the sign-up switch, now labeled "Open sign-up" in Orbit → Settings → Authentication, and the login form never creates an account.
- **"Forgot password?" now shows whenever SMTP is configured**, whether or not sign-up is open. `/forgot-password` and `/reset-password` return 404 without SMTP.
- **Signed-out visits to Orbit return to where they were.** A request to `/orbit` with no session cookie goes to `/login?next=<that page>`, and an admin lands back on it after sign-in. The redirect is built on `APP_URL`, so the proxy needs no change, but `APP_URL` must be the address people use. In development with `APP_URL` unset it points at `http://localhost:3000`.
- **Impersonation starts from Orbit → Users → a user**, and "Exit impersonation" returns to that user's page.
- **Removed admin API routes.** `GET /api/admin/dashboard`, `GET /api/admin/analytics/feature-usage` and the user routes `GET /api/admin/users`, `GET` and `DELETE /api/admin/users/[id]`, and `POST .../ban` and `.../unban` no longer exist. Only a browser session ever called them. Use Orbit.
- **Better Auth's admin HTTP endpoints answer 404.** `/api/auth/admin/set-role`, `ban-user`, `remove-user`, `impersonate-user`, `list-user-sessions` and the other admin routes are switched off, so a script that called them stops working. `stop-impersonating` and `has-permission` stay. Use Orbit. If a reverse proxy or monitor probes `/api/auth/admin/*`, expect 404.
- **Deleting a workspace removes its files first.** The Orbit force delete needs the workspace name in the request. The owner's "Delete forever" is now a permanent delete at once: it used to mark the workspace `DELETING` and leave every row and file in place. Both set the workspace to `DELETING` and delete its stored files (task attachments, inline images, channel files and agent avatars) before its rows, and both remove its unsent channel uploads. The owner's delete writes the audit entry `workspace_deleted` before it removes the workspace (Orbit → Audit log), is refused while an admin is impersonating the owner, and refreshes the members' open tabs. A channel upload to a workspace that isn't active is refused. If a file can't be deleted, the force delete answers 502 and the owner's delete returns an error, and either leaves the workspace `DELETING` and hidden. The owner can press the button again while the dialog is open. After a reload the workspace is hidden from its members, and you finish it with the force delete in Orbit → Workspaces (the list shows its status). The delete runs in one request, so a very large workspace can hit the proxy or server time limit and end up the same way; the files already deleted are skipped on the next try. No background job finishes a `DELETING` workspace. A workspace an owner deleted before this release stays `DELETING` with its rows; finish it the same way.
- **Deleting a channel or a channel message removes its files first.** A channel with a file that can't be deleted stays until you retry.
- **The last admin is protected.** Orbit refuses to demote, ban or delete the only active admin, and so does "Delete account" on the Profile page.
- **Orbit can set a user's password.** Orbit → Users → a user → "Set password" is the answer to "Ask your admin to reset it" on an instance with no SMTP. It refuses your own account, banned users and admins, ends all of the user's sessions and writes the audit entry `orbit.user_password_set`. See § 3, "Authentication".
- **Password sign-in is limited per account.** 10 failed attempts per account and client address, and 100 per account across all addresses, in each 15-minute window, then a 429. The counters live in the database (`rate_limit_counter`), so they survive restarts. The recovery SQL is in `docs/authentication.md` § 9. Behind a reverse proxy that doesn't pass the client address (see "Client IP and rate limiting" in § 6), every visitor counts as one address, so the first limit then applies to the account as a whole.
- **`/dashboard` no longer lists email subjects.** The instance-wide "Recent Email Outbox" panel is gone from that page. Admins still see the outbox in Orbit → Email.

---

## 9. Operational notes & limits

- **Run exactly one worker.** Do **not** `docker compose up --scale worker=N`. Jobs are durable in Postgres, but multiple workers can double-process.
- **Single app instance (for now).** Real-time updates and in-app notifications use an in-memory registry per process. Running **2+ app instances** behind a load balancer would drop cross-instance events — that needs a shared Redis pub/sub, which isn't implemented yet. One app instance is fine for typical team use.
- **Database connections.** The pool is `max: 20` (`lib/db.ts`). Tune for your Postgres if needed.
- **Changing the domain** is a restart, not a rebuild: edit `APP_URL` in `.env`, then `docker compose up -d`. Nothing deployment-specific is baked into the image.

### Why one image

`app`, `worker` and `migrate` are the same image with a different `command:`. That's deliberate, and it's why the image ships the real source tree instead of Next's `output: "standalone"` bundle:

- The worker executes TypeScript through `tsx` (`scripts/worker.ts`), so it needs `scripts/` and `lib/` on disk.
- `scripts/migrate.ts` reads the `.sql` files in `db/migrations` at runtime.
- The admin-recovery scripts have to be runnable inside a live container.
- Two images means two tags to keep in lockstep. One image makes app/worker schema drift impossible.

What it is *not* is the whole dev environment. Runtime `node_modules` is a `--prod` install, so `drizzle-kit`, `typescript`, `vitest` and `embedded-postgres` (a Postgres server binary per platform) stay out. The practical consequence: inside a container use **`pnpm db:migrate:prod`**, never `pnpm db:migrate` — the latter is `drizzle-kit`, which is a devDependency and isn't there. Generating a new migration is a development task, not a production one.

### Platforms that aren't Docker Compose

**Dokploy, Coolify, CapRover, Portainer, Kubernetes, Swarm, ECS.** You have two options.

#### Option A — one container (simplest)

Point the platform at the image, set the env vars, **add a persistent volume for uploads** (see [Persistent storage](#persistent-storage-uploads) — required, not optional), and **leave the command blank**. With no command, the image's entrypoint applies pending migrations and then runs the web server *and* exactly one worker inside that container. This is the path a Dokploy "Docker (registry image)" deployment takes by default.

It supervises both processes: if either one dies the container exits, so your platform's restart policy brings the pair back together. That is deliberate — a container still answering `/api/health` with a dead worker would look healthy while every queued email and reminder piled up unsent.

Two environment variables tune it, and neither is normally needed:

| Variable | Default | What it does |
|---|---|---|
| `KANBANICA_ROLE` | `all` | `all` = migrate + web + worker. Or pick one role: `app`, `worker`, `migrate`. Lets you split the roles on a platform where setting env vars is easier than overriding the command. |
| `KANBANICA_RUN_MIGRATIONS` | `true` for `all`/`migrate`, else `false` | Set `false` if your database user may not run DDL and you apply migrations out-of-band. |

An explicit command always wins: anything you *do* set is run verbatim, which is exactly how the three Compose services select their role.

#### Option B — three services (recommended for production)

Deploy the published image three times with the commands in the table at the top of this guide. It costs more setup but the roles restart independently, the worker can't take the web server down with it, and you can give each one its own resource limits. Two things to get right:

- **The `migrate` step must finish before `app` and `worker` start.** Compose expresses this with `depends_on: {migrate: {condition: service_completed_successfully}}`. If your platform has no equivalent, deploying this repo's `docker-compose.yml` *as a Compose stack* (Dokploy and Coolify both support that) is the easiest way to get the ordering for free. Otherwise run the migration yourself on each upgrade: `docker compose run --rm migrate`, or `pnpm db:migrate:prod` in any container of the new image, before the new app serves traffic.
- **Don't skip the worker.** Magic-link emails are enqueued through pg-boss, so with no worker running nobody can sign in by email. (Option A exists precisely because this was easy to miss.)
- **Still run exactly one worker** — see [Operational notes](#9-operational-notes--limits).

#### Persistent storage (uploads)

> **Required on any platform that runs the image once.** The image does **not** create a persistent volume. Without a mount at `/app/uploads`, uploaded files (task images, attachments, avatars) are written to the container's own disk: they work right after upload and **disappear on the next redeploy**. (`docker-compose.yml` already mounts one; platforms deploying a bare image do not.) The container logs a `[entrypoint] WARNING: /app/uploads is not a mounted volume` at boot when this is missing.

Pick one:

- **Mount a volume at `/app/uploads`** (default `STORAGE_DRIVER=local`):
  - **Dokploy** — your app → **Advanced → Volumes / Mounts → Add** → type **Volume**, name `kanbanica-uploads`, mount path `/app/uploads` → save and redeploy.
  - **Coolify** — resource → **Persistent Storage → Add** → destination path `/app/uploads`.
  - **docker run** — `-v kanbanica-uploads:/app/uploads`.
  - Kubernetes / Swarm / ECS — a PersistentVolumeClaim / named volume / EFS mount at `/app/uploads`.
  - The files must be writable by uid/gid `1001` (the image's user; a fresh named volume inherits this). Back the volume up — it's the only copy.
- **Use S3 / R2** — set `STORAGE_DRIVER=s3|r2` and credentials (or Settings → Integrations). No volume needed, and files survive losing the server.

If you deploy a Compose stack, check that your platform keeps volume names stable across redeploys — some don't (observed with Dokploy), which silently creates a new empty volume and orphans the old one instead of erroring. That's why the volumes in `docker-compose.yml` are pinned to literal names.

---

## 10. Troubleshooting

| Symptom | Cause / fix |
|---------|-------------|
| `unrecognized configuration parameter "channel_binding"` (or `"pgbouncer"`) | You're on a build predating connection-string normalisation. Pull latest; Kanbanica now strips client-only URL params. |
| `self-signed certificate in certificate chain` connecting to a managed DB | Your provider uses a private CA. Use `?sslmode=require` rather than `?sslmode=verify-full`, or install the provider's CA in the image. |
| `migrate` exits 1: database unreachable after 10 attempts | The external DB isn't reachable from the container. Check firewall/VPC rules, and use `host.docker.internal` (not `localhost`) if it runs on the Docker host. |
| Using an external DB but a `postgres` container still starts | You forgot `-f docker-compose.external-db.yml`. Both `-f` flags are required, in that order. |
| `pnpm db:migrate` in a container: "drizzle-kit: not found" | Expected — it's a devDependency and the image is a `--prod` install. Use `pnpm db:migrate:prod`, which runs `scripts/migrate.ts`. |
| Single container on Dokploy/Coolify: no worker running, can't log in, schema missing | You're on a build predating the role-dispatching entrypoint, or you set an explicit command (e.g. `pnpm start`), which overrides it. Pull latest and clear the command field — with none set, one container now migrates and runs web + worker. See [Platforms that aren't Docker Compose](#platforms-that-arent-docker-compose). |
| Single container logs `unknown KANBANICA_ROLE` and exits 64 | Typo in `KANBANICA_ROLE`. Valid values: `all` (default), `app`, `worker`, `migrate`. |
| Single container is reachable but the platform reports it unhealthy | You set `PORT` to something other than 3000. The image's `HEALTHCHECK` probes `:3000` inside the container. Leave `PORT` alone and map the port externally instead. |
| Single container restarts in a loop right after `[worker] pg-boss started` | In the combined role, either process dying takes the container down by design. Read the logs *above* the restart — it's the worker or the web server failing, not the entrypoint. |
| `depends_on` error mentioning `required` | Docker Compose is older than 2.20. Upgrade, or run `docker compose up -d app worker`. |
| Users never receive the magic-link email | SMTP misconfigured or DNS (SPF/DKIM) failing. Check `docker compose logs worker`. |
| New password signups can't log in ("Email not verified") | Expected once SMTP is set — they must click the verification link. See [Authentication](#authentication). |
| Password user gets "account not linked" on Google sign-in | Their email isn't verified yet. Verification is what allows linking Google to an existing account. |
| `/signup` returns 404 | The sign-up switch is off: either in Orbit → Settings → Authentication, or in `.env` (`ALLOW_PASSWORD_SIGNUP` is not `true`) when the switch was never saved. The instance is invite-only by design. |
| New user sees "You need an invitation to create an account here" | Expected while password sign-up is off (invite-only). Invite their email from Workspace Settings → Members, or share the workspace invite link, then have them sign in again. |
| A user is told "Too many failed sign-in attempts for this account" | Expected after 10 wrong passwords from one address, or 100 across all addresses, in 15 minutes. It clears when the window ends. To clear it earlier, delete the counters (SQL in [`docs/authentication.md`](./docs/authentication.md) § 9). |
| "Sign in again" when deleting an account | Account deletion needs a sign-in within the last 10 minutes. |
| `/api/health` returns 503 | App can't reach Postgres — check `DATABASE_URL` host is `postgres` and the DB is healthy (`docker compose ps`). |
| Real-time updates lag or don't appear | Reverse proxy is buffering `/api/me/notifications/stream` (see step 6), or you're running multiple app instances (step 9). |
| Uploaded files disappear after redeploy (new uploads work, old ones 404) | No persistent volume at `/app/uploads` (image-URL deploys on Dokploy/Coolify/etc. get none), or the platform created a new empty one. Add the mount — see [Persistent storage](#persistent-storage-uploads) — or switch to S3/R2. Check the boot log for `[entrypoint] WARNING: /app/uploads is not a mounted volume`. |
| Migrations didn't run | Check `docker compose logs migrate` — it must exit 0 before app/worker start. |

---

Questions or issues? Open a GitHub issue. Happy self-hosting. 🚀
