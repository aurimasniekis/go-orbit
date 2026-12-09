# Orbit

Orbit is a personal life-capture app: tasks, reminders, groceries, travel plans, notes, ideas, anything you or your AI
assistant want to save. It is one Go binary with an embedded web UI (desktop and installed iOS PWA), backed by SQLite.
Everything the UI can do is also an API operation and an MCP tool, so an assistant works with the same items, views
and rules as you do.

| | | |
|---|---|---|
| ![Today, as a list](docs/images/today.png) | ![A board grouped by urgency](docs/images/board.png) | ![A gallery of pictures and voice notes](docs/images/gallery.png) |
| ![The composer with tokens and chips](docs/images/composer.png) | ![A Pulse rule with a dry run](docs/images/pulse-rule.png) | <img src="docs/images/aisle-phone.png" alt="The grocery aisle layout on a phone" width="220"> |

## Features

**Capture**
- A composer that reads like a prompt: the first line is the title, the rest is Markdown. `key=value` sets a label,
  `#tag` adds a tag, `@handle` mentions a person, a date phrase sets the due date
  ([composer](docs/guides/composer.md)).
- Attachments by paste, drop or picker: images (with thumbnails), audio (with waveform), PDFs and other files.
- Link previews (title, site, image) for URLs in an item, fetched from public addresses only. The API serves them;
  the web UI still shows plain link chips.
- An Inbox for everything that did not come from you: items from assistants, Pulse rules and Telegram start untriaged.
- Full-text search with relevance ranking, and a command palette.

**Views**
- Four built-in views (Inbox, Today, Upcoming, Anytime) and your own saved views, all driven by one
  [filter language](docs/guides/filters.md).
- Seven layouts: list, board, table, gallery, timeline, aisle and grid ([views](docs/guides/views.md)).
- Label keys work as custom fields: a display name, a type, ordered values and colours.
- Quick filter chips, grouping, sorting, visible fields and five starter templates.

**Assistants (MCP)**
- An MCP server over streamable HTTP (`/api/v1/mcp`) and stdio (`orbit mcp stdio`). Tools are generated from the API
  operations, so validation, permissions and audit are the same as for the UI ([MCP](docs/guides/mcp.md)).
- Three tools shaped for assistants: `capture` (free text), `find_items` (filter, full text, view, `near`) and `attach`
  (base64 or URL).
- API tokens with least-privilege grants. Items an assistant creates are marked `source: mcp`.
- Location is assistant-driven: items carry a place and `find_items` answers "what is near here". Orbit does no
  geofencing.

**Reminders and notifications**
- Reminders at an absolute time or at an offset from the item's due or start time, with snooze.
- Web push to browsers and the installed PWA, with Done and Snooze actions ([iOS](docs/guides/pwa-ios.md)).
- A Telegram bot: notifications with buttons, and capture by sending the bot a message
  ([Telegram](docs/guides/telegram.md)).
- Offline: the app shell and last-seen lists are cached; item changes made offline are queued and replayed.

**Automations**
- Pulse (NATS JetStream): Orbit publishes its own events and turns other systems' events into items with rules that
  you can dry-run first ([Pulse](docs/guides/pulse.md)).
- Webhook personas: mention `@home-bot` and Orbit POSTs the item as HMAC-signed JSON to the bot's URL, with retries
  and a delivery log ([webhooks](docs/guides/webhooks.md)).
- A [Terraform provider](docs/guides/terraform.md) for label keys, views, personas, tokens and Pulse rules.

**Calendar**
- Promote an item to an event in a CalDAV calendar (iCloud, Fastmail, Nextcloud, Radicale) or Google Calendar. Orbit
  keeps the event in step with the item. Sync is one way ([calendar](docs/guides/calendar.md)).

**Administration**
- Username and password sign-in (Argon2id), TOTP with recovery codes, optional OIDC, server-side sessions,
  re-authentication for sensitive actions ([security](docs/guides/security.md)).
- Roles `admin` and `member`; items are private to their owner unless marked household or shared by a mention.
- An audit log, Prometheus metrics and health checks on a separate loopback listener, online backup and restore
  ([backup](docs/guides/backup.md)).

## Quick start (offline demo)

Needs Go 1.27 and pnpm 11 (Node 24 or newer).

```shell
make build          # web UI + static binary in bin/orbit
make demo           # http://127.0.0.1:8080 with sample data
```

Sign in as `demo` with the password `orbit-demo-password`. The demo keeps its data in `.data-demo/` and never contacts
external services. What it contains is in [docs/guides/demo.md](docs/guides/demo.md). Do not use the demo command for
real data.

## Run

```shell
cp orbit.example.yaml orbit.yaml          # every key is documented; secrets go in the environment
orbit config check                        # validate configuration
ORBIT_ADMIN_PASSWORD='…' orbit admin bootstrap --username you
orbit serve
```

`orbit admin bootstrap` creates the first administrator and refuses when a user exists. Without
`ORBIT_ADMIN_PASSWORD` it prompts on a terminal, or reads the password from standard input.

Configuration comes from defaults, then `orbit.yaml`, then `.env`, then `ORBIT_*` environment variables, then
`--set key=value` flags. `orbit config env` lists every variable. [.env.example](.env.example) and
[orbit.example.yaml](orbit.example.yaml) are generated from the code.

For anything beyond a loopback trial, set `http.public_url` to the HTTPS address people use and put Orbit behind a
reverse proxy with TLS. Web push on iOS, Telegram webhooks, OIDC and Google Calendar all need it.
[docs/guides/install.md](docs/guides/install.md) covers the binary, the container image, the proxy and the data
directory.

A container image (distroless, non-root) is built from [deploy/Dockerfile](deploy/Dockerfile):

```shell
make docker
docker run -d -p 127.0.0.1:8080:8080 -v orbit-data:/data \
  -e ORBIT_HTTP_PUBLIC_URL=http://127.0.0.1:8080 -e ORBIT_STORAGE_PATH=/data/blobs \
  ghcr.io/aurimasniekis/orbit:dev
```

## Connect your assistant

Create a token with the grants the assistant needs. The token is printed once.

```shell
orbit admin token create --username you --name claude --grants items.read,items.write
```

Streamable HTTP clients:

```json
{
  "mcpServers": {
    "orbit": {
      "type": "http",
      "url": "https://orbit.example.com/api/v1/mcp",
      "headers": { "Authorization": "Bearer orb_xxxxxxxx_…" }
    }
  }
}
```

Local stdio clients:

```json
{
  "mcpServers": {
    "orbit": {
      "command": "orbit",
      "args": ["mcp", "stdio"],
      "env": { "ORBIT_ENDPOINT": "http://127.0.0.1:8080", "ORBIT_TOKEN_FILE": "/path/to/token" }
    }
  }
}
```

Then try: *"Save 'renew passport' to Orbit, due next Friday, project=admin."* The item appears in your Inbox without a
refresh. More in [docs/guides/mcp.md](docs/guides/mcp.md).

## Documentation

The full index is [docs/README.md](docs/README.md).

| Topic | Document |
|---|---|
| Install, reverse proxy, data directory | [docs/guides/install.md](docs/guides/install.md) |
| Every configuration key | [docs/guides/configuration.md](docs/guides/configuration.md) |
| Authentication, tokens, network policy, secrets | [docs/guides/security.md](docs/guides/security.md) |
| Backup and restore | [docs/guides/backup.md](docs/guides/backup.md) |
| Composer and keyboard | [docs/guides/composer.md](docs/guides/composer.md), [docs/reference/keyboard-shortcuts.md](docs/reference/keyboard-shortcuts.md) |
| Filters and views | [docs/guides/filters.md](docs/guides/filters.md), [docs/guides/views.md](docs/guides/views.md) |
| MCP | [docs/guides/mcp.md](docs/guides/mcp.md), [docs/reference/mcp-tools.md](docs/reference/mcp-tools.md) |
| iOS app and web push | [docs/guides/pwa-ios.md](docs/guides/pwa-ios.md) |
| Telegram | [docs/guides/telegram.md](docs/guides/telegram.md) |
| Pulse events and rules | [docs/guides/pulse.md](docs/guides/pulse.md), [docs/contracts/pulse.md](docs/contracts/pulse.md), [docs/contracts/events.md](docs/contracts/events.md) |
| Webhook personas | [docs/guides/webhooks.md](docs/guides/webhooks.md) |
| Calendar | [docs/guides/calendar.md](docs/guides/calendar.md) |
| Terraform | [docs/guides/terraform.md](docs/guides/terraform.md) |
| API contracts | [docs/contracts/core-api.md](docs/contracts/core-api.md), [api/openapi.yaml](api/openapi.yaml) |
| Architecture decisions | [docs/DECISIONS.md](docs/DECISIONS.md) |
| Design system | [docs/design/DESIGN.md](docs/design/DESIGN.md) |

## Develop

| Command | What it does |
|---|---|
| `make build` | Build the web UI and `bin/orbit` (CGO disabled). |
| `make build-go` | Build `bin/orbit` with whatever UI is already in `internal/webui/dist`. |
| `make run` | `build-go`, then `bin/orbit serve`. |
| `make demo` | `build-go`, then the offline demo on `127.0.0.1:8080`. |
| `make check` | vet, golangci-lint, gofmt, race tests, web typecheck, lint, unit tests and build. |
| `make test` | Go tests and web unit tests (`test-go`, `test-web`). |
| `make e2e` | Playwright end-to-end tests against the demo server (`make e2e-install` installs Chromium once). |
| `make gen` | Regenerate committed artefacts: config examples, `api/openapi.yaml`, web API types. Tests fail while they are stale. |
| `make docker` | Build the container image. |

Layout:

| Path | Contents |
|---|---|
| `cmd/orbit` | The command: `serve`, `demo`, `admin`, `mcp`, `config`, `migrate`, `backup`, `restore`, `healthcheck`. |
| `internal/app` | Wiring: the ordered `features` list in `wire.go`, background jobs, readiness. |
| `internal/api`, `internal/httpapi` | The operation registry (`api.Op`) and the HTTP handlers. |
| `internal/items`, `views`, `labels`, `attachments`, `people`, `reminders`, `notify`, `calendar`, `rules`, `webhooks`, `links` | Feature services. Every mutation runs in one transaction. |
| `internal/query`, `internal/parse` | The filter compiler (expression to SQL) and the capture token grammar. |
| `internal/mcp` | MCP tools generated from the operation registry. |
| `internal/auth`, `internal/authapi` | Sign-in, sessions, TOTP, OIDC, tokens, permissions. |
| `internal/platform` | Clock, ids, outbound network policy, rate limits, secret sealing. |
| `migrations/main` | Append-only SQL migrations. |
| `web` | The React UI (Vite, TanStack, Tailwind v4, Radix). Built into `internal/webui/dist` and embedded. |
| `docs`, `api/openapi.yaml`, `testdata` | Contracts, guides, the generated OpenAPI document, shared parse vectors. |

All tests are offline: Pulse, Telegram, push services, CalDAV, Google and OIDC are replaced by fakes. See
[AGENTS.md](AGENTS.md) for the working rules.

## Status and known limits

Orbit is at `0.1.0`, unreleased. No tagged release or published image exists yet; build from source.

Tested only against fakes, never against the real service:

- **Pulse**: an embedded NATS JetStream shaped like a Pulse deployment. Not yet run against a real `pulsed`.
- **Telegram**: a fake Bot API. Not yet run with a real bot token.
- **CalDAV and Google Calendar**: fake servers. No real iCloud, Fastmail, Nextcloud or Google round trip.
- **OIDC**: a local stub provider.
- **Web push delivery**: the encryption and the service-worker handling are unit-tested; no message has been sent
  through a real push service.

Needs a real iPhone with the installed PWA on a public HTTPS address to confirm:

- the push permission prompt, delivery, the badge count and the notification action buttons;
- offline reload and replay of queued changes when the app returns to the foreground;
- the composer sheet staying above the on-screen keyboard, and swipe gestures.

Known limits:

- Calendar sync is one way. Edits made in the calendar are overwritten by the next change to the item.
- HEIC images that arrive over MCP or Telegram are stored without a thumbnail. PDFs have no page thumbnail.
- Natural-language dates are read in the browser composer only. API, MCP, Telegram and Pulse callers send
  structured times.
- No recurring items and no sub-items (use Markdown task lists in the notes).
- Dark theme only.
- Link previews show the title and site only. Preview images and favicons are not shown, because the content
  security policy allows images from Orbit itself only.
- Layout preferences are saved per user for the built-in views; for a custom view shared with you they stay on the
  device.
- Attachments are stored on local disk only.
- Views sort by one field on the server; extra sort rules and all grouping are applied in the browser, which loads
  the first 2,000 items of a view on its own and more on request.
- An item created offline is saved without its attachments; add them when you are back online.
- A Pulse rule is not disabled automatically after repeated expression timeouts.

## License

Apache-2.0. See [LICENSE](LICENSE) and [NOTICE](NOTICE).
