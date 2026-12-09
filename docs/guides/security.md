# Security

How Orbit authenticates people and programs, what it limits, where it will and will not connect to, how it stores
secrets, and what it records. Configuration keys are in [configuration.md](configuration.md).

## Users, roles and visibility

- Sign-in is by **username** and password.
- Two roles:

  | Role | Permissions |
  |---|---|
  | `admin` | Every permission. |
  | `member` | `items.read`, `items.write`, `settings.read`, `tokens.manage` (own tokens). |

- Permissions: `items.read`, `items.write`, `automations.manage`, `settings.read`, `settings.write`,
  `tokens.manage`, `users.manage`, `audit.read`. Every API operation needs exactly one.
- The first administrator is created on the server with `orbit admin bootstrap`. Further users are created under
  Settings → Users (`users.manage`).
- **Items are private to their owner.** Another user sees an item only when its visibility is `household` or when
  it mentions them. Whoever can see an item can also change it. Other users' private items answer 404.
- Label keys are shared by all users. Views belong to their creator and to the users in `shared_with`. Pulse rules
  and calendar accounts are per user.

## Passwords

- Argon2id (64 MiB memory, 3 passes, 2 threads), stored in PHC format.
- `auth.password_min_bytes` minimum (default 12 bytes), 1024 bytes maximum. No composition rules.
- Changing your password ends your other sessions. An administrator reset ends all of that user's sessions.
- Lost administrator password: `orbit admin set-password --username NAME` on the server. The new password is read
  from `ORBIT_ADMIN_PASSWORD`, a no-echo prompt or standard input, never from the command line.

## Two-factor authentication

- TOTP (RFC 6238: SHA-1, 6 digits, 30 seconds). Enrol under Settings → Security.
- Ten recovery codes are shown once at enrolment and stored as hashes. Each works once. They can be regenerated.
- A code is accepted **once**: a code for the same or an earlier 30-second step than the last accepted one is
  refused, across sessions and re-authentication.
- `auth.require_totp: true` limits every password session without an authenticator to the enrolment endpoints.
  Sessions signed in through OIDC are not asked for an Orbit code: the identity provider is responsible for the
  second factor.

## Sessions

- Sessions are server-side. The cookie holds a random token; the server stores its hash.
- The cookie is `__Host-orbit_session`: `HttpOnly`, `Secure`, `SameSite=Lax`. With `auth.cookie_secure: false`
  (plain-HTTP loopback development only) the `__Host-` prefix and `Secure` are dropped.
- `auth.session_idle_timeout` (default 30m) and `auth.session_absolute_timeout` (default 12h) are checked on every
  request. Ending a session, disabling a user or changing a password takes effect on the next request. An open live
  stream (`GET /api/v1/watch`) ends within a poll interval.
- **CSRF.** A state-changing request with the cookie must come from the origin of `http.public_url` and carry the
  session's `X-CSRF-Token` (from `GET /api/v1/session`). Bearer-token requests are exempt.

### Re-authentication

Sensitive actions need a sign-in or re-authentication within `auth.reauth_window` (default 10m). The UI asks for
your password or authenticator code and retries. The API answers `403 reauth_required`. The actions:

- creating an API token;
- creating, changing or deleting a user;
- creating or changing a static OAuth client, and rotating its secret;
- disabling TOTP and regenerating recovery codes;
- unlinking an OIDC identity;
- creating a Telegram link code.

API tokens skip interactive steps by design. Operations that must not be automated are closed to tokens altogether
(below).

## OIDC (optional)

One provider, configured with `auth.oidc.*`. Register the redirect address
`<http.public_url>/api/v1/auth/oidc/callback` with the provider.

```yaml
auth:
  oidc:
    enabled: true
    issuer: "https://id.example.com"
    client_id: "orbit"
    client_secret_file: /run/secrets/oidc_client_secret   # or ORBIT_AUTH_OIDC_CLIENT_SECRET
    display_name: "Example SSO"
```

- Authorisation code flow with PKCE. The identity is stored as the provider's issuer and subject, not the e-mail.
- **Linking is explicit.** A signed-in user links their identity under Settings → Security. An unknown identity is
  refused unless `auth.oidc.allow_provisioning: true`, which creates a `member`.
- `auth.password_login: false` turns password sign-in off for everyone, and the sign-in page redirects to the
  provider. Linking alone never disables passwords.

**Status.** OIDC is tested against a local stub provider only.

### Break-glass

If the identity provider is down while password sign-in is off:

```shell
orbit serve --break-glass-admin NAME
```

This re-enables password sign-in for that one administrator. It is logged at start and the sign-ins are audited
with the method `break_glass`. Restart without the flag afterwards.

## API tokens

- Format `orb_<8 base32 characters>_<43 base64url characters>`. The fixed prefix makes tokens easy for secret
  scanners to find. Only a SHA-256 hash is stored, plus the prefix and the last four characters.
- A token is shown once, at creation. No expiry by default; set one with `--expires 90d` or in the UI.
- Grants must be a subset of the creator's permissions. At use, the effective permissions are the grants that the
  owner's **current** role still holds. A disabled owner disables the token.
- A **root** token carries every permission. It can be created only by an administrator session, by another root
  token or with the CLI. Treat it as an administrator password without a second factor.
- Revocation is immediate.

```shell
orbit admin token create --username you --name grafana --grants items.read --expires 90d
orbit admin token create --username you --name terraform --root
```

Give each integration its own token with the fewest grants. To rotate: create the new token, switch the consumer,
revoke the old one.

### What tokens cannot do

| Operation | Why it needs a browser session |
|---|---|
| Subscribe a browser to web push | The subscription receives the user's notifications. |
| Create a Telegram link code | The linked chat then acts as the user. |
| Open the live change stream | Session only. |
| Use MCP as a browser session | The reverse: MCP accepts **only** tokens, so an assistant always acts with explicit grants. |

Over MCP, a webhook persona's signing secret is never returned, and rotating it is not a tool
([mcp.md](mcp.md#what-is-not-available-over-mcp)).

## Rate limits

| What | Limit |
|---|---|
| Password and TOTP attempts, per account | `auth.sign_in_rate_limit` per `auth.sign_in_rate_window` (default 5 per 15 minutes). One attempt comes back every window ÷ limit. |
| The same, per client address | Four times the account limit. IPv6 clients are grouped by /64. |
| MCP tool calls, per token | 120 per minute, bursts of 60. |
| Link preview fetches, per user | `links.per_minute` (default 20). Cached previews do not count. |
| Telegram link attempts, per chat | 5, then one more every 2 minutes. |

Sign-in, the TOTP step, re-authentication and the current-password check of a password change share one budget. An
attempt is counted **before** the password is checked, so parallel guesses cannot exceed the budget; a success
gives its attempt back. Over the limit the answer is 429 with `details.retry_after_seconds`. Unknown usernames and
wrong passwords get the same answer.

Behind a reverse proxy, set `http.trusted_proxies`. Otherwise every client appears to come from the proxy and
shares one address budget.

## Outbound requests (SSRF policy)

Orbit makes HTTP requests to addresses that users supply. All of them go through one policy
(`internal/platform/netpolicy`):

| Request | Triggered by |
|---|---|
| Attachment download | `attach` / `POST /api/v1/attachments/upload` with `url` |
| Link preview | A URL in an item |
| Webhook delivery | Mentioning a webhook persona |
| CalDAV | A user's calendar account |
| Web push | A browser's push subscription endpoint |

The policy:

- **Public addresses only.** Loopback, private ranges (`10/8`, `172.16/12`, `192.168/16`, IPv6 unique-local),
  carrier-grade NAT, link-local, multicast, reserved and documentation ranges are refused. So are IPv6 forms that
  embed such an IPv4 address (NAT64, 6to4, Teredo, IPv4-mapped) and addresses with a zone.
- **Checked at connect time**, on the resolved address. A host name that resolves to a private address is refused,
  and so is a change of DNS answer between the check and the connection (DNS rebinding).
- **Redirects are re-checked.** Webhook deliveries follow none. Link previews follow at most 5.
- Only `http` and `https`. URLs with credentials are refused. No environment proxy is used.
- Link previews send no cookies or credentials, read at most 1 MiB and give up after 5 seconds.
- Web push endpoints must also be on a known push service (FCM, Mozilla autopush, Apple, Windows) or in
  `push.allowed_hosts`.

### The `*_allowed_cidrs` settings

Two settings open private ranges, each for one purpose:

| Key | Opens private ranges for |
|---|---|
| `webhooks.allowed_cidrs` | Webhook personas, for example a bot on your LAN. |
| `calendar.allowed_cidrs` | CalDAV servers, for example a home Nextcloud or Radicale. |

```yaml
webhooks:
  allowed_cidrs: ["192.168.1.0/24"]
calendar:
  allowed_cidrs: ["192.168.1.0/24"]
```

- A listed range allows private and loopback addresses inside it.
- **Link-local and cloud metadata addresses stay blocked even when a listed range contains them**:
  `169.254.0.0/16`, `fe80::/10` and the metadata addresses of the large clouds.
- The settings do not affect each other, and they do not affect attachment downloads or link previews, which are
  always public-only.
- List the smallest range that works. Every user who can create a persona (`automations.manage`) or a calendar
  account can then reach those addresses through Orbit.

CalDAV has two more rules. The password is sent only to the scheme, host and port that the user entered (an
upgrade from http to https on the same host is allowed); a redirect or discovery answer that points elsewhere ends
the setup with an error that names the address. Plain-http server URLs are accepted only for local-network hosts.

Connections that the operator configures (the OIDC issuer, Pulse, the Telegram Bot API, Google's endpoints) are not
user-supplied and are not subject to the policy.

## Secrets at rest

Secrets that Orbit must be able to read back are sealed with AES-256-GCM (`internal/platform/secretbox`) before
they are stored:

- webhook persona signing secrets and static header values;
- CalDAV passwords and Google refresh tokens;
- the web push (VAPID) private key.

The key is 32 bytes:

- from `ORBIT_SECRETS_KEY` (base64 or hex), or the file named by `secrets.key_file`; or
- when neither is set, generated on first start and written to **`orbit.secret-key`** beside the database, mode
  0600. Orbit logs a warning when it does this.

**Back the key up with the database.** `orbit backup` copies the generated key next to the snapshot
([backup.md](backup.md)); a key that you supply yourself is not copied, so keep it where you keep your other
secrets. Without the key, the sealed values cannot be read: webhook deliveries fail, calendar accounts need
reconnecting and every browser must enable push again. Items, attachments and everything else are unaffected.

Secrets that Orbit only needs to verify are stored as hashes and cannot be recovered: passwords (Argon2id),
session tokens, API tokens, recovery codes, Telegram link codes and static OAuth client secrets (Orbit generates
these and shows them once, on create and on rotate; it keeps the hash and the last four characters).

Operator secrets (the OIDC client secret, the Telegram bot token and webhook secret, the Google client secret) are
read from the environment or a file at start and are never written to the database. A secret in the YAML file or on
the command line is a configuration error ([configuration.md](configuration.md#secrets)).

The database and the attachment files are not encrypted as a whole. Protect the data directory with file
permissions and disk encryption.

## What is logged and audited

### Logs

Structured logs (JSON by default) go to standard error. Each request line has the method, route pattern, status,
duration and request id. The access log does not record request or response bodies.

Redaction is applied to every log line: values of fields named like `token`, `secret`, `password`, `api_key` or
`authorization` become `[REDACTED]`, and so does anything shaped like an Orbit token (`orb_…`) or a webhook secret
(`whsec_…`), wherever it appears. Errors from the Telegram and Pulse clients are reported without URLs, paths or
credentials.

A 5xx answer to a client carries a generic message and the request id only. The cause is in the log under that id.

### Audit log

The audit log records who did what: the actor, the token id for token calls, the channel (`http`, `mcp`, `cli`,
`pulse`, `telegram`, `system`), the client address, the request id, the action and its target. Read it at
`GET /api/v1/audit` or with the `list_audit` tool (permission `audit.read`).

Recorded:

- sign-in success and failure, the second-factor step, re-authentication, sign-out, session revocation;
- password changes and resets, TOTP enable and disable, recovery-code regeneration, OIDC link and unlink;
- user create, update, role change and delete; token create and revoke;
- OAuth client register, update, secret rotation and delete;
- every state change to items, attachments, views, label keys, reminders, people and personas, Pulse rules,
  calendar accounts and promotions, push subscriptions, Telegram links and notification preferences;
- every state-changing call made with an API token (`api.write`), and denied ones.

Not recorded: reads. Never written: passwords, codes, token values, signing secrets, header values, credentials.

### Events and metrics

- Pulse events carry identifiers, states, titles, labels and tags. Notes are left out unless
  `events.pulse.include_body` is true; places, file names and file contents are never included
  ([`contracts/events.md`](../contracts/events.md)).
- Metrics are served on the management listener without authentication. Their labels are route patterns, job
  names, tool names and outcomes, never user data. Keep the listener on loopback
  ([install.md](install.md#the-management-listener)).

## Browser hardening

Every response carries a Content-Security-Policy that allows scripts, fonts and connections from Orbit's own origin
only, plus `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `X-Frame-Options: DENY`,
`Cross-Origin-Opener-Policy: same-origin` and a `Permissions-Policy` that denies camera, microphone and
geolocation. Attachments are served with `Content-Security-Policy: sandbox` and `nosniff`, and are offered for
download unless they are raster images, audio, video, PDF or plain text. Markdown notes are sanitised before they
are rendered.

## Checklist for a public instance

- [ ] `http.public_url` is the HTTPS address; `auth.cookie_secure` is true.
- [ ] `http.trusted_proxies` lists the reverse proxy.
- [ ] `http.management_listen` is on loopback and not routed by the proxy.
- [ ] Every administrator has TOTP, or `auth.require_totp` is true.
- [ ] The secrets key is backed up with the database.
- [ ] Assistants have their own tokens with `items.read,items.write`, not root tokens.
- [ ] `webhooks.allowed_cidrs` and `calendar.allowed_cidrs` are empty or as narrow as possible.
