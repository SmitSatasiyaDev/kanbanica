# Integrations (service configuration)

Optional services, and a few platform switches, are configured from the browser instead of `.env`: SMTP, Google OAuth, file storage, Web Push, the password sign-up switch, the notification email master switch, the MCP switch and the GitHub webhooks switch. Only `DATABASE_URL`, `APP_SECRET` and `APP_URL` are required in `.env`.

This page describes the code as it is today. For sign-in behaviour see [`authentication.md`](./authentication.md). For provisioning, backups and the proxy see [`DEPLOYMENT.md`](../DEPLOYMENT.md).

## Contents

1. [How settings are stored and resolved](#1-how-settings-are-stored-and-resolved)
2. [Where to configure](#2-where-to-configure)
3. [Saving settings](#3-saving-settings)
4. [Services](#4-services)
5. [Secrets and `APP_SECRET`](#5-secrets-and-app_secret)
6. [What needs a restart](#6-what-needs-a-restart)
7. [Adding a setting](#7-adding-a-setting)

---

## 1. How settings are stored and resolved

All settings live in one row of the `integration_settings` table (`db/schema/integration-settings.ts`), with the fixed id `"default"`. It is a plain table with one column per field, not a generic provider registry. A fresh install, or one that only ever used `.env`, has no row at all.

**Resolution order, per field:** the database column (when set and non-empty) wins, then the matching `.env` variable, then "not configured". An `.env`-only deployment behaves exactly as it did before this table existed. There is no per-service "enabled" flag: a service counts as configured when its required fields are present.

`lib/integration-settings.ts` is the one file that reads the row. Each concern has a getter; the row is read once per request (React `cache`), so all getters in a request share one query.

| Getter | Returns | Configured when |
|---|---|---|
| `getSmtpSettings()` / `isSmtpConfigured()` | `{ host, port, user, pass, from }` or `null` | host, user, password and from-address are all present |
| `getGoogleOAuthSettings()` / `isGoogleOAuthConfigured()` | `{ clientId, clientSecret }` or `null` | both present |
| `getStorageSettings()` | `{ driver: "local" }` or the s3/r2 settings | always resolves; default driver is `local` |
| `isStorageConfiguredViaS3()` | boolean | the driver is s3 or r2 and bucket, access key ID and secret key were genuinely provided (see section 4) |
| `getWebPushSettings()` / `isWebPushConfigured()` | `{ publicKey, privateKey, subject }` or `null` | all three present |
| `areNotificationEmailsEnabled()` | boolean | `true` when the row was never written |
| `isMcpEnabled()` | boolean | `true` when the row was never written |
| `isPasswordSignupEnabled()` | boolean | database value, else `ALLOW_PASSWORD_SIGNUP`, else `false` |
| `isGithubWebhooksEnabled()` | boolean | database value, else `GITHUB_WEBHOOKS_ENABLED`, else `false` |
| `getIntegrationSettingsSummary()` | A client-safe view for the settings forms | see below |

`getIntegrationSettingsSummary()` is **database-only** for the service fields (SMTP, Google, storage, Web Push). It shows what an admin typed and saved, not what is in force. An `.env`-configured field therefore shows blank in the form instead of leaking its value into a form that would treat it as database-authoritative on the next save. The pages use the separate `is...Configured()` checks to show "Connected, using `.env`". The exceptions are `auth.passwordSignupEnabled` and `github.enabled`, which return the **effective** value (database, then `.env`) so the admin sees what is really in force. Secrets appear only as `has<Field>: boolean` (`hasPassword`, `hasClientSecret`, `hasSecretAccessKey`, `hasPrivateKey`).

---

## 2. Where to configure

| Where | Path | What |
|---|---|---|
| Orbit > Integrations | `/orbit/integrations` (`app/(orbit)/orbit/integrations/page.tsx`) | Google OAuth (group "Authentication"), SMTP ("Communication"), storage ("Storage"), Web Push ("Notifications"). One card open at a time. |
| Orbit > Settings > Authentication | `/orbit/settings/authentication` | The password sign-up switch, labeled "Open sign-up" |
| Orbit > Settings > Notifications | `/orbit/settings/notifications` | The notification email master switch |
| Orbit > Settings > API access (MCP) | `/orbit/settings/mcp` | The MCP switch |
| Orbit > Settings > GitHub webhooks | `/orbit/settings/github` | The GitHub webhooks switch |
| First-run wizard | `/setup`, step "Configure services" | SMTP, Google OAuth, file storage and Web Push cards, with "Skip for now" |

Every page and action checks for a platform admin with `requireAdmin()` (`lib/authz.ts`). The setup wizard reaches that step after creating the first admin and signing them in. Its forms are the same components as in Orbit (`components/orbit/integrations/`, all built on `IntegrationCard`), always seeded with the empty-row shape because nothing has been saved yet.

Each card shows a status badge: not configured, configured, or **Restart required** (Google only; see section 6).

---

## 3. Saving settings

### `saveIntegrationSettingsAction`

`app/actions/integrations.ts`. One server action, taking a partial body keyed by section: `smtp`, `google`, `storage`, `webPush`, `auth`, `mcp`, `notifications`, `github`. You can send one section or several.

Within a service section, each field follows three rules:

| Value sent | Effect |
|---|---|
| Key omitted (or not a string) | Column unchanged |
| `""` | Column cleared (stored as `null`), so resolution falls back to `.env` |
| Non-empty string | Saved. Plain fields are trimmed; secret fields are encrypted (section 5). |

Validation and behaviour:

- The caller must be a platform admin (`requireAdmin()`).
- SMTP port must be a number from 1 to 65535, else "Invalid SMTP port."
- Storage driver must be `local`, `s3` or `r2`, else "Invalid storage driver."
- A non-empty Web Push subject is normalized by `normalizeVapidSubject`: an `https://` URL or a `mailto:` address is kept, a bare email gets `mailto:`, anything else is rejected with "Subject must be an email address, mailto: address or https:// URL."
- `auth.passwordSignupEnabled`, `mcp.enabled`, `notifications.emailsEnabled` and `github.enabled` must be booleans. A bad `github.enabled` reads "Invalid GitHub webhooks setting." They are plain switches, not clearable: the action has no way to set `passwordSignupEnabled` or `github.enabled` back to `null` (see below).
- A body with no recognized section returns "No settings provided."
- The write is one `INSERT ... ON CONFLICT (id) DO UPDATE`, so the first save creates the row. `updatedAt` is set.
- The action writes an `audit_logs` entry `integration_settings.updated` listing the sections touched. The four switch sections also record their on/off value, for example `auth (open sign-up off)` or `github (webhooks on)`. Field values and secrets are never recorded. It then calls `revalidatePath("/orbit/integrations")`.

### Other actions in the same file

| Action | What it does |
|---|---|
| `testSmtpConnectionAction` | Opens and closes an SMTP connection (`transporter.verify()`, 8 s connect timeout) without sending mail. Uses the form's unsaved values; an empty password falls back to the saved one. |
| `testStorageConnectionAction` | Builds a client from the candidate settings, uploads a throwaway `_connection-test/<uuid>.txt` and deletes it. For the local driver this confirms `./uploads` is writable. An empty secret key falls back to the saved one. |
| `generateVapidKeysAction` | Generates a VAPID key pair on the server and saves it. See Web Push below. |

Both test actions return `{ ok: true }` or `{ error }`. The saved secret they fall back to is read on the server and never sent to the browser.

---

## 4. Services

### SMTP

Used for magic links, sign-in emails, invitations, password reset, email verification, support mail and notification emails.

| Field | Column | Env fallback | Notes |
|---|---|---|---|
| Host | `smtp_host` | `SMTP_HOST` | |
| Port | `smtp_port` | `SMTP_PORT` | Default 587 |
| Username | `smtp_user` | `SMTP_USER` | |
| Password | `smtp_pass_encrypted` | `SMTP_PASS` | Encrypted |
| From address | `email_from` | `EMAIL_FROM` | Must be on a domain you have verified (SPF/DKIM); see `DEPLOYMENT.md` |

- Configured means host, username, password and from-address are all present after resolution. Otherwise `getSmtpSettings()` returns `null`.
- Resolved on every send and on every sign-up and sign-in request. A saved change applies at once. **No restart.**
- Whether SMTP is configured also switches **email verification** on or off. `/forgot-password` and `/reset-password` exist only when SMTP is configured, and the "Forgot password?" link on `/login` follows the same rule. The password sign-up switch plays no part. See [`authentication.md`](./authentication.md#4-email-verification).
- Mail is queued in the outbox and sent by the worker (`lib/worker/handlers/email-send.ts`), through nodemailer (`lib/smtp/client.ts`). The worker reads the same database settings.
- With no SMTP configured, `sendEmailViaSmtp` does not send anything. It logs the message to the server console (`[email:dev]`) and reports status `logged`. This happens in production too. The logged `text` contains working magic-link, password-reset, verification and invite URLs, so treat worker logs as sensitive while SMTP is unconfigured.

### Google OAuth

Enables "Continue with Google" on the sign-in page.

| Field | Column | Env fallback |
|---|---|---|
| Client ID | `google_client_id` | `GOOGLE_CLIENT_ID` |
| Client secret | `google_client_secret_encrypted` | `GOOGLE_CLIENT_SECRET` |

- Redirect URI to register in Google Cloud Console: `<APP_URL>/api/auth/callback/google` (Better Auth's default callback path).
- **Restart required.** `lib/auth.ts` calls `getGoogleOAuthSettings()` with a top-level `await` once, when the module first loads in a server process, and bakes the result into the `betterAuth()` singleton. SMTP, storage and Web Push do not work this way.
- `isGoogleOAuthLive()` (`lib/auth.ts`) compares the currently saved credentials with the ones loaded at boot. The Orbit card shows "Restart required" until they match.
- The login page decides whether to show the Google button with `isGoogleOAuthConfigured()`, which reads the database fresh. Between saving and restarting, the button can therefore appear (or stay hidden after clearing) while the running server still has the old provider. Restart right after saving.
- If the lookup throws at boot (for example the database is not reachable yet), `lib/auth.ts` logs a warning and starts with Google disabled until the next restart. This also keeps `next build` from failing against a placeholder database.

### File storage (local, S3, R2)

Where avatars and attachments are stored. The app talks to storage through `lib/storage.ts` (files-sdk). `s3` and `r2` share one adapter, so they share one set of fields.

| Field | Column | Env fallback | Default when neither is set |
|---|---|---|---|
| Driver | `storage_driver` | `STORAGE_DRIVER` | `local` (`local`, `s3` or `r2` only) |
| Endpoint | `storage_endpoint` | `S3_ENDPOINT` | `http://localhost:9000` |
| Region | `storage_region` | `S3_REGION` | `auto` |
| Bucket | `storage_bucket` | `S3_BUCKET` | `kanbanica` |
| Public URL | `storage_public_url` | `S3_PUBLIC_URL` | none |
| Access key ID | `storage_access_key_id` | `S3_ACCESS_KEY_ID` | `minioadmin` |
| Secret access key | `storage_secret_access_key_encrypted` | `S3_SECRET_ACCESS_KEY` | `minioadmin` (encrypted when saved) |

- `local` needs nothing and writes to `./uploads` under the app's working directory, served through `/api/files/[...key]`. In production this logs a warning, because local files are not durable on ephemeral or multi-instance hosts.
- With a custom endpoint the client uses path-style addressing (needed by MinIO and most S3-compatible services).
- **No restart.** `lib/storage.ts` resolves settings on every call and caches the client under a signature of the resolved config, so a change rebuilds the client on next use.
- The `.env` defaults above exist so `STORAGE_DRIVER=s3` works against a local MinIO. They are why `isStorageConfiguredViaS3()` ignores resolved values and checks the database and the raw `process.env` instead: a bare driver switch with no real credentials must not read as "Connected".
- Nothing in the app copies existing files when the driver changes. Files already stored stay where they were written.
- The DB stores storage keys, never URLs (see "File Uploads" in `CLAUDE.md`).

### Web Push (VAPID)

Browser and desktop push notifications. Uses the `web-push` package (v4).

| Field | Column | Env fallback |
|---|---|---|
| Public key | `vapid_public_key` | `VAPID_PUBLIC_KEY` |
| Subject | `vapid_subject` | `VAPID_SUBJECT` |
| Private key | `vapid_private_key_encrypted` | `VAPID_PRIVATE_KEY` |

- Configured means all three are present. **No restart:** `lib/notifications/push.ts` resolves them before every send, and `GET /api/push/vapid-public-key` resolves the public key on each request (`Cache-Control: no-store`). The browser fetches the public key from that endpoint, so no build-time variable is needed. `NEXT_PUBLIC_VAPID_PUBLIC_KEY` is only a legacy client-side fallback in `hooks/use-push-subscription.ts`.
- `setVapidDetails` validates the pair and throws on a malformed one (for example the placeholders in `.env.example`). The app catches this, logs `[push] Web Push disabled - invalid VAPID key pair` and treats push as off rather than failing.
- **Generate keys** in the Orbit card runs `generateVapidKeysAction`: it creates a pair with `generateVAPIDKeys()`, saves it (private key encrypted) and, in the same transaction, **deletes every row in `push_subscription`**. Browser subscriptions made with the old key no longer work, so every user has to subscribe again. The subject defaults to the admin's email. Only the public key and subject go back to the browser.
- Browsers need HTTPS to subscribe.

### Password sign-up switch

| Setting | Column | Env fallback | Default |
|---|---|---|---|
| Email + password registration | `password_signup_enabled` (nullable boolean) | `ALLOW_PASSWORD_SIGNUP` | off |

- `null` means never set from the app, so `.env` decides. `true` or `false` overrides `.env`. Saved with `saveIntegrationSettingsAction({ auth: { passwordSignupEnabled } })`. Saving always writes a boolean, so the UI cannot return the column to `null`.
- Despite the name, this switch controls **registration for every method**, not just password. Off means invite-only. See [`authentication.md`](./authentication.md#2-sign-up-policy-invite-only-gate).
- Resolved per request by `isPasswordSignupEnabled()`. **No restart.** Sign-in is never affected, and neither is the login form: the password field is always shown.

### Notification email master switch

| Setting | Column | Env fallback | Default |
|---|---|---|---|
| Send notification emails | `notification_emails_enabled` (not null) | none | on |

- Read through `areNotificationEmailsEnabled()`. When off it blocks only **notification** email: the instant-email gate in `lib/notifications/create-notification.ts` and the digest scan and send handlers (`lib/worker/handlers/notification-digest-scan.ts`, `notification-digest-send.ts`).
- It does not gate `enqueueEmail()`. That function is shared with magic links, invitations, password reset and support mail, which must keep working. Do not add the check there.
- In-app and push notifications are unaffected. Users' own email preferences are kept; the notification settings page disables the email controls using `notificationEmailsEnabled` from `/api/me/notification-preferences`.
- **No restart.**

### MCP switch

| Setting | Column | Env fallback | Default |
|---|---|---|---|
| API access (MCP and personal API tokens) | `mcp_enabled` (not null) | none | on |

- Read per request by `isMcpEnabled()`. When off, `POST /api/mcp` answers 404 `{ "error": "Not found" }`, creating tokens is refused (`app/actions/api-token.ts`), and the user menu entry and the **API tokens and MCP** page are hidden. **No restart.**
- See [`mcp.md`](./mcp.md) and [`mcp-user-guide.md`](./mcp-user-guide.md).

### GitHub webhooks switch

| Setting | Column | Env fallback | Default |
|---|---|---|---|
| GitHub webhooks (link pull requests and branches to cards) | `github_webhooks_enabled` (nullable boolean) | `GITHUB_WEBHOOKS_ENABLED` (`true` or `1`) | off |

- `null` means never set from the app, so `.env` decides. `true` or `false` overrides `.env`. With neither, it is off. Saved with `saveIntegrationSettingsAction({ github: { enabled } })`, from Orbit → Settings → GitHub webhooks. Like the password sign-up switch, saving always writes a boolean, so the UI cannot return the column to `null`.
- Resolved on every request by `isGithubWebhooksEnabled()` (`resolveGithubWebhooks` is the pure part: database, then `.env`, then `false`). `getIntegrationSettingsSummary().github` returns the effective value. **No restart.**
- While it is off, `POST /api/integrations/github/<id>/webhook` answers 404, workspace Settings → Integrations is hidden, and connecting a repository or regenerating its secret is refused with "GitHub webhooks are turned off for this instance." Saved repositories and their secrets are kept.
- This is a switch only. The webhook secrets are per repository and live in `git_repository_link`, not in `integration_settings`. See [`git-integration.md`](./git-integration.md).

---

## 5. Secrets and `APP_SECRET`

Four values in `integration_settings` are secrets: the SMTP password, the Google client secret, the storage secret access key and the VAPID private key. Every other field in that table is plain text. Each secret has a matching `*_encrypted` column. A fifth kind lives elsewhere: the webhook secret of each connected GitHub repository, in `git_repository_link` (see below).

**Encryption** (`lib/crypto.ts`): `encryptSecret()` and `decryptSecret()`, AES-256-GCM.

- A random 12-byte IV per value.
- The GCM authentication tag length is pinned to **16 bytes** on both sides: `createCipheriv` and `createDecipheriv` both pass `authTagLength: 16`, and `decryptSecret` rejects a tag of any other length.
- Stored format: `iv:tag:ciphertext`, each part hex-encoded. A value that does not have three parts, or has the wrong IV or tag length, fails with "Malformed encrypted secret".

**Key derivation:** the AES key is the SHA-256 hash of `APP_SECRET`. There is no second key and no second required variable.

**Why that matters.** `APP_SECRET` is also Better Auth's signing secret (`secret: env.APP_SECRET` in `lib/auth.ts`) and keys the sign-in code and browser-proof HMACs. Rotating it therefore does two things at once:

- Everyone is signed out, because existing session cookies no longer verify.
- Every saved secret becomes unreadable: `decryptSecret` throws on the GCM authentication check, and the getters in `lib/integration-settings.ts` do not catch it. Fields that are not secrets (including the storage access key ID) are stored in plain text and are not affected.

**You cannot fix this by re-entering the secrets in the UI**, because the pages that hold the forms fail first:

- The Orbit Integrations page (`/orbit/integrations`) throws while loading when any saved secret column is set (the storage one only counts while the driver is `s3` or `r2`).
- `/login` (and `/signup`, `/forgot-password`, `/reset-password`) throws through `getAuthMethods` when an SMTP password or a Google client secret is saved.
- Server startup survives: `lib/auth.ts` catches the error, logs a warning and starts with Google sign-in disabled until the next restart.

Recover in one of two ways:

1. **Restore the old `APP_SECRET`** and restart. Everything decrypts again.
2. **Clear the encrypted columns with SQL, then re-enter the values in Orbit.** Run this against the database, then open Orbit > Settings > Integrations and save each secret again. Restart if you use Google OAuth.

```sql
UPDATE integration_settings
SET smtp_pass_encrypted = NULL,
    google_client_secret_encrypted = NULL,
    storage_secret_access_key_encrypted = NULL,
    vapid_private_key_encrypted = NULL
WHERE id = 'default';
```

Until you re-enter them, a section whose secret is cleared falls back to the matching `.env` variable, if there is one, otherwise it is unconfigured. For S3/R2 this is a trap: `S3_SECRET_ACCESS_KEY` defaults to `minioadmin` (`lib/env.ts`), so until you re-enter the secret an s3/r2 deployment silently uses that default and uploads fail. The other columns of the row stay as they were.

**Webhook secrets are encrypted with the same key and break the same way, but they are recovered differently.** Each GitHub repository binding stores its own webhook secret in `git_repository_link.webhook_secret_encrypted` (and, during the 24-hour grace period of a rotation, `previous_secret_encrypted`), using the same `encryptSecret()`. After `APP_SECRET` changes:

- No page fails. Workspace Settings → Integrations shows "Secret unreadable: regenerate it." on each repository, because the listing catches the decryption error.
- The webhook route answers 503 for that repository and logs `[github] secret unreadable binding=<id>`. GitHub shows the delivery as failed.
- The SQL above does not touch these columns, and you don't need it. Restoring the old `APP_SECRET` also works. Otherwise, use "Regenerate secret" on each repository (it needs the GitHub webhooks switch on), then paste the new secret into the repository's webhook in GitHub. The unreadable current secret is not kept as a grace-period secret.
- "Remove" works on an unreadable binding, and deleting the binding deletes its delivery log.

Plan rotations accordingly, and keep `APP_SECRET` stable across restarts, replicas and the worker (all processes must share it).

**Short-secret warning.** `lib/app-secret.ts` defines `APP_SECRET_MIN_LENGTH` (32) and `APP_SECRET_SHORT_WARNING`. `lib/env.ts` logs the warning in production, outside the build phase, when `isAppSecretTooShort(env.APP_SECRET)` is true. It is a warning only: nothing refuses to start, so existing deployments are not broken by an upgrade. The message points to `openssl rand -hex 32` and ends with "re-enter them afterwards". That advice is incomplete: re-entering does not work through the UI once the secret has changed, so follow the recovery steps above.

**Secrets never go back to the browser.**

- `getIntegrationSettingsSummary()` exposes only `has<Field>` booleans.
- The forms never receive the plaintext. Saving a secret field is "set a new value" or "clear it"; leaving the field out keeps the current one.
- The test actions fall back to the saved secret on the server when the form's field is empty.
- The Web Push private key is generated on the server and never returned.
- Audit entries list section names only, not values.

---

## 6. What needs a restart

| Setting | Restart? | Why |
|---|---|---|
| Google OAuth credentials | **Yes** | Built once into the Better Auth instance at process start (`lib/auth.ts`) |
| SMTP | No | Resolved per send and per sign-up and sign-in request |
| File storage | No | Client rebuilt when the resolved config changes |
| Web Push | No | Resolved before each send and on each public-key request |
| Password sign-up switch | No | Read per request |
| Notification email switch | No | Read per call |
| MCP switch | No | Read per request |
| GitHub webhooks switch | No | Read per request |

Changes to `.env` itself always need the process restarted, as with any environment variable. The "no restart" column is about values saved in Orbit.

---

## 7. Adding a setting

1. Add a nullable column to `db/schema/integration-settings.ts` (`*Encrypted` for a secret) and generate a migration. Keep it nullable, or give it a default that preserves today's behaviour, so existing rows and `.env`-only deployments are unchanged.
2. Add a getter in `lib/integration-settings.ts` that follows the order: database value (use `nonEmpty` for text), then the `.env` variable from `lib/env.ts`, then unconfigured. Decrypt secrets with `decryptSecret`.
3. Extend `IntegrationSettingsSummary` and `getIntegrationSettingsSummary()`. For a secret expose only `has<Field>`.
4. Add the section to `SaveInput` and `saveIntegrationSettingsAction`, using `plainField` or `secretField` so omitted, empty and non-empty values behave as in section 3.
5. Add a form under `components/orbit/integrations/` using `IntegrationCard`, and decide whether the setup wizard shows it.
6. Read the setting per call. If it can only be read once at boot, as Google is, say so in the UI and here.
