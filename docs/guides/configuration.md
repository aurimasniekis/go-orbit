# Configuration

Every key, with its environment variable and default. The tables below are taken from `orbit config env` and
[`orbit.example.yaml`](../../orbit.example.yaml), which are generated from the code and checked by a test, so those
two are the reference when this page and the code disagree.

## Where values come from

Highest precedence first:

1. `--set key=value` flags (repeatable), and the shortcuts `--listen`, `--log-level`, `--log-format`.
2. Environment variables.
3. The `.env` file in the working directory (or the file named by `ORBIT_ENV_FILE`). It only sets variables that
   are not already in the environment. No variable expansion.
4. The YAML file: `--config FILE`, else `ORBIT_CONFIG`, else `orbit.yaml` in the working directory when it exists.
5. Built-in defaults.

The environment variable for a key is `ORBIT_` plus the key in upper case with dots replaced by underscores:
`http.listen` is `ORBIT_HTTP_LISTEN`. Lists are comma-separated in the environment
(`ORBIT_WEBHOOKS_ALLOWED_CIDRS=192.168.1.0/24,10.0.0.0/8`) and YAML lists in the file.

```shell
orbit config check                 # validate and say where the configuration came from
orbit config env                   # every variable with its default and description
orbit config example               # print orbit.example.yaml
orbit config example --env         # print .env.example
orbit serve --set log.level=debug --set http.listen=127.0.0.1:8081
```

`orbit config check` reports every problem at once (unknown keys, wrong types, failed validation) and exits with
status 78. Unknown keys in the YAML file are errors, not warnings.

Two variables configure the loader itself and have no YAML key:

| Variable | Meaning |
|---|---|
| `ORBIT_CONFIG` | Path of the YAML configuration file. |
| `ORBIT_ENV_FILE` | Path of the `.env` file to load instead of `./.env`. |

Some commands read their own variables, which are not configuration keys: `ORBIT_ADMIN_PASSWORD` (`orbit admin
bootstrap`, `orbit admin set-password`), and `ORBIT_ENDPOINT`, `ORBIT_TOKEN`, `ORBIT_TOKEN_FILE` (`orbit mcp stdio`).

## Secrets

Five keys are secrets:

| Secret | Environment variable | File key |
|---|---|---|
| `auth.oidc.client_secret` | `ORBIT_AUTH_OIDC_CLIENT_SECRET` | `auth.oidc.client_secret_file` |
| `secrets.key` | `ORBIT_SECRETS_KEY` | `secrets.key_file` |
| `telegram.bot_token` | `ORBIT_TELEGRAM_BOT_TOKEN` | `telegram.bot_token_file` |
| `telegram.webhook_secret` | `ORBIT_TELEGRAM_WEBHOOK_SECRET` | `telegram.webhook_secret_file` |
| `calendar.google.client_secret` | `ORBIT_CALENDAR_GOOGLE_CLIENT_SECRET` | `calendar.google.client_secret_file` |

The rule for all of them:

- A secret is accepted from its environment variable, or from the file named by its `*_file` key. The file's
  content is trimmed of surrounding whitespace.
- A secret written in the YAML file is a configuration error.
- A secret passed with `--set` is refused, so it cannot end up in the process list or shell history.
- When both are set, the environment variable wins over the file.

The Pulse credentials are different: `events.pulse.creds_file` is always a path to a NATS `.creds` file.

Secrets that users enter in the UI (webhook signing secrets and header values, CalDAV passwords, Google refresh
tokens) and the generated web push key are stored in the database, sealed with `secrets.key`. When neither
`secrets.key` nor `secrets.key_file` is set, Orbit generates a key on first start and writes it to
`orbit.secret-key` beside the database. Back it up with the database ([backup.md](backup.md)).

## `http`

| Key | Environment variable | Default | Meaning |
|---|---|---|---|
| `http.listen` | `ORBIT_HTTP_LISTEN` | `127.0.0.1:8080` | Main listener address for the API and web UI. |
| `http.management_listen` | `ORBIT_HTTP_MANAGEMENT_LISTEN` | `127.0.0.1:9090` | Separate unauthenticated listener for /metrics, /healthz and /readyz. Keep it on loopback. Empty serves them on the main listener. |
| `http.public_url` | `ORBIT_HTTP_PUBLIC_URL` | `http://127.0.0.1:8080` | Externally visible base URL, used for cookies, CSRF origin checks and OAuth redirects. |
| `http.read_timeout` | `ORBIT_HTTP_READ_TIMEOUT` | `30s` | Maximum duration for reading an entire request. |
| `http.write_timeout` | `ORBIT_HTTP_WRITE_TIMEOUT` | `1m` | Maximum duration before timing out writes of a response. |
| `http.idle_timeout` | `ORBIT_HTTP_IDLE_TIMEOUT` | `2m` | Keep-alive idle timeout. |
| `http.shutdown_timeout` | `ORBIT_HTTP_SHUTDOWN_TIMEOUT` | `15s` | Grace period for in-flight requests on shutdown. |
| `http.max_body_bytes` | `ORBIT_HTTP_MAX_BODY_BYTES` | `1048576` | Default maximum request body size in bytes. |
| `http.trusted_proxies` | `ORBIT_HTTP_TRUSTED_PROXIES` | empty | CIDR ranges of reverse proxies whose X-Forwarded-For is trusted for client addresses (rate limits, audit). |

Durations use Go syntax (`30s`, `1m`, `12h`). `http.public_url` must start with `http://` or `https://`. `http.management_listen` must differ from `http.listen`; empty serves the management paths on the main listener. See [install.md](install.md#reverse-proxy-with-tls).

## `log`

| Key | Environment variable | Default | Meaning |
|---|---|---|---|
| `log.level` | `ORBIT_LOG_LEVEL` | `info` | Log level: debug, info, warn or error. |
| `log.format` | `ORBIT_LOG_FORMAT` | `json` | Log format: json or text. |

Logs go to standard error. Values that look like secrets are replaced by `[REDACTED]` ([security.md](security.md#what-is-logged-and-audited)).

## `database`

| Key | Environment variable | Default | Meaning |
|---|---|---|---|
| `database.path` | `ORBIT_DATABASE_PATH` | `data/orbit.db` | SQLite database file path. |
| `database.backup_before_migrate` | `ORBIT_DATABASE_BACKUP_BEFORE_MIGRATE` | `true` | Write `<path>.pre-<version>.bak` before applying migrations to an existing database. |

## `locale`

| Key | Environment variable | Default | Meaning |
|---|---|---|---|
| `locale.timezone` | `ORBIT_LOCALE_TIMEZONE` | `Europe/Vilnius` | IANA timezone that defines 'today' for smart views and reminders. |

The timezone decides where a day starts for `today()` in filters, the Today and Upcoming views, all-day calendar events and the "Tomorrow 9:00" snooze.

## `storage`

| Key | Environment variable | Default | Meaning |
|---|---|---|---|
| `storage.path` | `ORBIT_STORAGE_PATH` | `data/blobs` | Directory for attachment files and thumbnails. |
| `storage.max_upload_bytes` | `ORBIT_STORAGE_MAX_UPLOAD_BYTES` | `104857600` | Maximum size of one uploaded attachment in bytes. |

`storage.max_upload_bytes` is the limit for browser uploads and for files the Telegram bot downloads. The JSON upload used by the `attach` tool is limited to 25 MiB, or this value when it is lower.

## `auth`

| Key | Environment variable | Default | Meaning |
|---|---|---|---|
| `auth.password_min_bytes` | `ORBIT_AUTH_PASSWORD_MIN_BYTES` | `12` | Minimum password length in bytes. No composition rules apply. |
| `auth.password_login` | `ORBIT_AUTH_PASSWORD_LOGIN` | `true` | Allow password sign-in. When false and OIDC is enabled, the sign-in page redirects to the OIDC provider. |
| `auth.require_totp` | `ORBIT_AUTH_REQUIRE_TOTP` | `false` | Require every user to enrol TOTP before reaching protected pages. |
| `auth.session_idle_timeout` | `ORBIT_AUTH_SESSION_IDLE_TIMEOUT` | `30m` | Sign out a session after this much inactivity. |
| `auth.session_absolute_timeout` | `ORBIT_AUTH_SESSION_ABSOLUTE_TIMEOUT` | `12h` | Sign out a session this long after sign-in regardless of activity. |
| `auth.reauth_window` | `ORBIT_AUTH_REAUTH_WINDOW` | `10m` | How recent a sign-in must be for sensitive actions (credentials, tokens, users). |
| `auth.cookie_secure` | `ORBIT_AUTH_COOKIE_SECURE` | `true` | Mark session cookies Secure. Disable only for plain-http loopback development. |
| `auth.sign_in_rate_limit` | `ORBIT_AUTH_SIGN_IN_RATE_LIMIT` | `5` | Password and TOTP attempts allowed per account within sign_in_rate_window (four times as many per client address); one comes back every window/limit and a success gives its attempt back. |
| `auth.sign_in_rate_window` | `ORBIT_AUTH_SIGN_IN_RATE_WINDOW` | `15m` | Window for sign_in_rate_limit. |
| `auth.oidc.enabled` | `ORBIT_AUTH_OIDC_ENABLED` | `false` | Enable OIDC sign-in. |
| `auth.oidc.issuer` | `ORBIT_AUTH_OIDC_ISSUER` | empty | OIDC issuer URL. |
| `auth.oidc.client_id` | `ORBIT_AUTH_OIDC_CLIENT_ID` | empty | OIDC client id. |
| `auth.oidc.client_secret` | `ORBIT_AUTH_OIDC_CLIENT_SECRET` | secret | OIDC client secret (environment only). |
| `auth.oidc.client_secret_file` | `ORBIT_AUTH_OIDC_CLIENT_SECRET_FILE` | empty | File containing the OIDC client secret. |
| `auth.oidc.scopes` | `ORBIT_AUTH_OIDC_SCOPES` | `openid,profile,email` | Scopes requested from the provider. |
| `auth.oidc.display_name` | `ORBIT_AUTH_OIDC_DISPLAY_NAME` | `Single sign-on` | Provider name shown on the sign-in button. |
| `auth.oidc.allow_provisioning` | `ORBIT_AUTH_OIDC_ALLOW_PROVISIONING` | `false` | Create a member user for an unknown OIDC identity. Default false: unlinked identities are refused. |

`auth.session_absolute_timeout` must not be shorter than `auth.session_idle_timeout`. `auth.password_min_bytes` must be at least 8. When `auth.oidc.enabled` is true, `issuer`, `client_id` and the client secret are required and `scopes` must include `openid`. The redirect address to register with the provider is `<http.public_url>/api/v1/auth/oidc/callback`. Details: [security.md](security.md).

## `mcp`

| Key | Environment variable | Default | Meaning |
|---|---|---|---|
| `mcp.enabled` | `ORBIT_MCP_ENABLED` | `true` | Serve MCP over streamable HTTP at /api/v1/mcp. |

The stdio bridge (`orbit mcp stdio`) calls the HTTP API, not this endpoint. See [mcp.md](mcp.md).

## `events`

| Key | Environment variable | Default | Meaning |
|---|---|---|---|
| `events.pulse.enabled` | `ORBIT_EVENTS_PULSE_ENABLED` | `false` | Publish events to Pulse. |
| `events.pulse.url` | `ORBIT_EVENTS_PULSE_URL` | empty | Pulse NATS URL (tls://host:port). |
| `events.pulse.creds_file` | `ORBIT_EVENTS_PULSE_CREDS_FILE` | empty | NATS .creds file with a publish grant. |
| `events.pulse.ca_file` | `ORBIT_EVENTS_PULSE_CA_FILE` | empty | Optional CA bundle for the Pulse TLS connection. |
| `events.pulse.source` | `ORBIT_EVENTS_PULSE_SOURCE` | `orbit` | CloudEvents source attribute for published events. |
| `events.pulse.poll_interval` | `ORBIT_EVENTS_PULSE_POLL_INTERVAL` | `2s` | How often the publisher checks the outbox. |
| `events.pulse.max_attempts` | `ORBIT_EVENTS_PULSE_MAX_ATTEMPTS` | `20` | Attempts before an event is marked failed. |
| `events.pulse.retention` | `ORBIT_EVENTS_PULSE_RETENTION` | `168h` | How long published outbox rows are kept. |
| `events.pulse.include_body` | `ORBIT_EVENTS_PULSE_INCLUDE_BODY` | `false` | Put item notes (body_md) into item event payloads. Off by default: the bus stores payloads in plain form. |
| `events.pulse.log_keep` | `ORBIT_EVENTS_PULSE_LOG_KEEP` | `1000` | How many Pulse event log rows (inbound events handled by rules) are kept; older rows are pruned. |
| `events.pulse.log_payload_bytes` | `ORBIT_EVENTS_PULSE_LOG_PAYLOAD_BYTES` | `16384` | Bytes of each inbound event's payload kept in the Pulse event log. |

With `enabled: false` no events are published and no rules consume. When enabled, `url` must be a `tls://` URL (`nats://` is accepted for local testing) and `creds_file` is required. `log_keep` is 1 to 1000000; `log_payload_bytes` is 0 to 1048576. See [pulse.md](pulse.md).

## `secrets`

| Key | Environment variable | Default | Meaning |
|---|---|---|---|
| `secrets.key` | `ORBIT_SECRETS_KEY` | secret | 32-byte key (base64 or hex) that seals secrets stored in the database, such as webhook signing secrets (environment only). When empty and key_file is unset, a key is generated on first start in orbit.secret-key beside the database; back it up with the database. |
| `secrets.key_file` | `ORBIT_SECRETS_KEY_FILE` | empty | File containing secrets.key. |

See [Secrets](#secrets) above and [security.md](security.md#secrets-at-rest).

## `webhooks`

| Key | Environment variable | Default | Meaning |
|---|---|---|---|
| `webhooks.poll_interval` | `ORBIT_WEBHOOKS_POLL_INTERVAL` | `5s` | How often the delivery worker looks for due webhook deliveries. |
| `webhooks.max_attempts` | `ORBIT_WEBHOOKS_MAX_ATTEMPTS` | `10` | Attempts, with exponential backoff, before a webhook delivery is marked dead. |
| `webhooks.retention` | `ORBIT_WEBHOOKS_RETENTION` | `720h` | How long delivered and dead webhook deliveries are kept. |
| `webhooks.allowed_cidrs` | `ORBIT_WEBHOOKS_ALLOWED_CIDRS` | empty | Private address ranges (CIDR) webhook personas may reach, e.g. a LAN bot at 192.168.1.0/24. Link-local and cloud metadata addresses stay blocked. |

`max_attempts` is 1 to 50. See [webhooks.md](webhooks.md) and, for `allowed_cidrs`, [security.md](security.md#outbound-requests-ssrf-policy).

## `notify`

| Key | Environment variable | Default | Meaning |
|---|---|---|---|
| `notify.reminder_interval` | `ORBIT_NOTIFY_REMINDER_INTERVAL` | `15s` | How often due reminders are fired. |
| `notify.poll_interval` | `ORBIT_NOTIFY_POLL_INTERVAL` | `5s` | How often the delivery worker looks for due notifications. |
| `notify.max_attempts` | `ORBIT_NOTIFY_MAX_ATTEMPTS` | `8` | Attempts, with exponential backoff, before a notification is marked dead. |
| `notify.retention` | `ORBIT_NOTIFY_RETENTION` | `720h` | How long sent and dead notifications are kept. |

`max_attempts` is 1 to 50.

## `push`

| Key | Environment variable | Default | Meaning |
|---|---|---|---|
| `push.enabled` | `ORBIT_PUSH_ENABLED` | `true` | Deliver notifications by web push. The VAPID key pair is generated on first start and sealed with secrets.key. |
| `push.subject` | `ORBIT_PUSH_SUBJECT` | empty | VAPID contact sent to push services: an https URL or an e-mail address. Empty uses http.public_url when it is https, otherwise orbit@localhost. |
| `push.allowed_hosts` | `ORBIT_PUSH_ALLOWED_HOSTS` | empty | Push service hosts accepted for subscriptions besides FCM, Mozilla autopush, Apple web push and Windows WNS, e.g. a self-hosted UnifiedPush server: exact names or *.example.com. |

`push.subject` must be an https URL or an e-mail address. `push.allowed_hosts` entries are host names such as `push.example.com` or `*.example.com`. See [pwa-ios.md](pwa-ios.md).

## `telegram`

| Key | Environment variable | Default | Meaning |
|---|---|---|---|
| `telegram.enabled` | `ORBIT_TELEGRAM_ENABLED` | `false` | Run the Telegram bot: account linking, notifications with buttons and capture of messages into the Inbox. |
| `telegram.bot_token` | `ORBIT_TELEGRAM_BOT_TOKEN` | secret | Bot token from BotFather (environment only). |
| `telegram.bot_token_file` | `ORBIT_TELEGRAM_BOT_TOKEN_FILE` | empty | File containing telegram.bot_token. |
| `telegram.mode` | `ORBIT_TELEGRAM_MODE` | `polling` | How updates arrive: polling (long-poll getUpdates) or webhook (POST /api/v1/telegram/webhook; needs an https http.public_url). |
| `telegram.webhook_secret` | `ORBIT_TELEGRAM_WEBHOOK_SECRET` | secret | Secret token Telegram sends with every webhook call, 1-256 characters A-Z a-z 0-9 _ - (environment only; webhook mode). |
| `telegram.webhook_secret_file` | `ORBIT_TELEGRAM_WEBHOOK_SECRET_FILE` | empty | File containing telegram.webhook_secret. |
| `telegram.api_base_url` | `ORBIT_TELEGRAM_API_BASE_URL` | `https://api.telegram.org` | Bot API base URL. |
| `telegram.poll_timeout` | `ORBIT_TELEGRAM_POLL_TIMEOUT` | `25s` | Long-poll timeout for getUpdates (polling mode), at most 50s. |

When `enabled` is true the bot token is required. `mode: webhook` also needs an https `http.public_url` and `webhook_secret`. `poll_timeout` is 0s to 50s. See [telegram.md](telegram.md).

## `calendar`

| Key | Environment variable | Default | Meaning |
|---|---|---|---|
| `calendar.poll_interval` | `ORBIT_CALENDAR_POLL_INTERVAL` | `5s` | How often the calendar worker writes queued event changes. |
| `calendar.max_attempts` | `ORBIT_CALENDAR_MAX_ATTEMPTS` | `8` | Attempts, with exponential backoff, before a failing event write is marked error. |
| `calendar.default_duration` | `ORBIT_CALENDAR_DEFAULT_DURATION` | `1h` | Length of an event for an item with only a due time, or a start time without an end (1m-24h). |
| `calendar.completed` | `ORBIT_CALENDAR_COMPLETED` | `mark` | What completing a promoted item does to its event: mark (prefix the title with a check mark) or keep (leave it). |
| `calendar.allowed_cidrs` | `ORBIT_CALENDAR_ALLOWED_CIDRS` | empty | Private address ranges (CIDR) CalDAV servers may be reached on, e.g. a home Nextcloud or Radicale at 192.168.1.0/24. Link-local and cloud metadata addresses stay blocked. |
| `calendar.google.client_id` | `ORBIT_CALENDAR_GOOGLE_CLIENT_ID` | empty | OAuth client id of a Google Cloud web application client. Empty disables Google Calendar. |
| `calendar.google.client_secret` | `ORBIT_CALENDAR_GOOGLE_CLIENT_SECRET` | secret | OAuth client secret (environment only). |
| `calendar.google.client_secret_file` | `ORBIT_CALENDAR_GOOGLE_CLIENT_SECRET_FILE` | empty | File containing calendar.google.client_secret. |
| `calendar.google.auth_url` | `ORBIT_CALENDAR_GOOGLE_AUTH_URL` | `https://accounts.google.com/o` | /oauth2/v2/auth Google OAuth authorization endpoint. |
| `calendar.google.token_url` | `ORBIT_CALENDAR_GOOGLE_TOKEN_URL` | `https://oauth2.googleapis.com` | /token Google OAuth token endpoint. |
| `calendar.google.revoke_url` | `ORBIT_CALENDAR_GOOGLE_REVOKE_URL` | `https://oauth2.googleapis.com` | /revoke Google OAuth token revocation endpoint (called when an account is disconnected). |
| `calendar.google.api_base_url` | `ORBIT_CALENDAR_GOOGLE_API_BASE_URL` | `https://www.googleapis.com/ca` | lendar/v3 Google Calendar API base URL. |

CalDAV needs no server configuration: each user adds an account in the UI. Google Calendar is off until `calendar.google.client_id` and the client secret are both set. `max_attempts` is 1 to 50, `default_duration` 1m to 24h, `completed` is `mark` or `keep`. The `auth_url`, `token_url`, `revoke_url` and `api_base_url` keys default to Google's endpoints; there is normally no reason to change them. See [calendar.md](calendar.md).

## `links`

| Key | Environment variable | Default | Meaning |
|---|---|---|---|
| `links.previews` | `ORBIT_LINKS_PREVIEWS` | `true` | Fetch link previews (title, description, image) for URLs users paste. Pages are fetched from public addresses only, without cookies or credentials. |
| `links.per_minute` | `ORBIT_LINKS_PER_MINUTE` | `20` | Link preview fetches allowed per user per minute (cached previews do not count). |

`per_minute` is 1 to 600.
