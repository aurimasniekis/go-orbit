<p align="center">
  <img src="site/public/logo.svg" alt="" width="72" height="72">
</p>

<h1 align="center">Orbit</h1>

<p align="center">
  <strong>Capture anything. Find it again. Let your assistant help.</strong><br>
  A personal life-capture app for tasks, reminders, groceries, travel plans, notes and ideas: one Go binary on SQLite
  with an embedded web UI, and an MCP server that can do everything the UI can.
</p>

<p align="center">
  <a href="site/">Documentation (site/)</a> ·
  <a href="site/guide/try-locally.md">Try it locally</a> ·
  <a href="docs/guides/mcp.md">Connect an assistant</a> ·
  <a href="#known-limits">Known limits</a>
</p>

<img src="site/public/screenshots/today.png" alt="The Today view: eight items with overdue, place, urgency and project chips, and the sidebar with smart views, custom views and automations">

## What it does

Orbit keeps one kind of thing, an **item**, and gives you many ways to put items in and to look at them.

- **Capture like a prompt.** Type one piece of text. The first line is the title and the rest is Markdown notes;
  `key=value` sets a label, `#tag` adds a tag, `@handle` mentions a person and a date phrase sets the due time.
  Attach images, audio and files by paste, drop or picker ([composer](docs/guides/composer.md)).
- **Labels are your custom fields.** `urgency=high` or `aisle=dairy` works the moment you type it. Define the key
  and it gets a display name, a type, ordered values and colours ([views](docs/guides/views.md)).
- **Views, kept in folders.** Inbox, Today, Upcoming and Anytime are built in. Your own views are saved filters
  in one [filter language](docs/guides/filters.md), shown as a list, board, table, gallery, timeline, shopping
  aisle or grid. File them in nested folders with icons, open a folder to see every item its views match, and
  share a whole folder with the household ([folders](docs/guides/views.md#folders)).
- **Assistants are first-class.** Every API operation is also an MCP tool, over streamable HTTP and stdio, with the
  same validation, permissions and audit log as the UI. What an assistant saves lands in your Inbox for review
  ([MCP](docs/guides/mcp.md)).
- **Reminders that reach you.** At a time or relative to the due time, delivered by web push or a Telegram bot,
  with Done and Snooze buttons ([reminders](docs/guides/reminders.md)).
- **Automations.** Pulse rules turn events from other systems into items, and you can dry-run a rule first
  ([Pulse](docs/guides/pulse.md)). Mention a webhook bot such as `@home-bot` and Orbit POSTs the item to it as
  signed JSON ([webhooks](docs/guides/webhooks.md)). A [Terraform provider](docs/guides/terraform.md) manages label
  keys, views, bots, tokens and rules.
- **Calendar.** Promote an item to an event in a CalDAV or Google calendar; Orbit keeps the event in step with the
  item, one way ([calendar](docs/guides/calendar.md)).
- **Yours to run.** Username and password sign-in with TOTP, optional OIDC, roles, API tokens with least-privilege
  grants, an audit log, Prometheus metrics, and online backup and restore
  ([security](docs/guides/security.md), [backup](docs/guides/backup.md)).

## Screenshots

| | |
|---|---|
| <img src="site/public/screenshots/composer.png" alt="The composer with a highlighted date phrase and tag, and chips for the due time and the tag"><br>**The composer reads dates and tokens as you type** | <img src="site/public/screenshots/view-board.png" alt="A board with High, Medium and Low urgency columns of cards"><br>**A board grouped by an urgency label** |
| <img src="site/public/screenshots/view-gallery.png" alt="A gallery of pictures and a voice note with a waveform"><br>**A gallery of pictures and voice notes** | <img src="site/public/screenshots/view-timeline.png" alt="A trip timeline with a flight, a hotel stay and activities by day"><br>**A trip on a timeline** |
| <img src="site/public/screenshots/mcp.png" alt="The MCP screen with the server URL, a Claude Code snippet and the agent inbox"><br>**Connecting an assistant** | <img src="site/public/screenshots/pulse-rule.png" alt="A Pulse rule editor with a dry run that would create an item"><br>**A Pulse rule with a dry run** |

<p align="center">
  <img src="site/public/screenshots/phone-today.png" alt="Today on a phone, with the capture bar above the tab bar" width="240">
  <img src="site/public/screenshots/phone-aisle.png" alt="The grocery aisle layout on a phone, grouped by aisle with quantities" width="240">
</p>

Screenshots are the real web UI on the offline demo (`orbit demo`) with its sample data, taken in a desktop
browser. The phone pictures are a 390 px wide browser window, not an iPhone.

## Quick start

Needs Go 1.27 and pnpm 11 (Node 24 or newer).

```shell
make build          # web UI + static binary in bin/orbit
make demo           # http://127.0.0.1:8080 with sample data
```

Sign in as `demo` with the password `orbit-demo-password`. The demo keeps its data in `.data-demo/` and never contacts
external services. Do not use it for real data. [docs/guides/demo.md](docs/guides/demo.md) lists the flags and what
the sample data contains.

## Install from source

Build the binary, then:

```shell
cp orbit.example.yaml orbit.yaml          # every key is documented; secrets go in the environment
bin/orbit config check                    # validate the configuration
ORBIT_ADMIN_PASSWORD='…' bin/orbit admin bootstrap --username you
bin/orbit serve
```

`orbit admin bootstrap` creates the first administrator and refuses when a user exists. For anything beyond a
loopback trial, set `http.public_url` to the HTTPS address people use and put Orbit behind a reverse proxy with TLS:
web push on iOS, Telegram webhooks, OIDC and Google Calendar all need it. `make docker` builds a distroless,
non-root container image from [deploy/Dockerfile](deploy/Dockerfile).

[docs/guides/install.md](docs/guides/install.md) covers the binary, the container, the proxy and the data
directory; [docs/guides/configuration.md](docs/guides/configuration.md) lists every configuration key.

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

Then try: *"Save 'renew passport' to Orbit, project=admin."* The item appears in your Inbox without a refresh.
[docs/guides/mcp.md](docs/guides/mcp.md) explains grants, the `capture`, `find_items` and `attach` tools, resources
and the location pattern; [docs/reference/mcp-tools.md](docs/reference/mcp-tools.md) lists every tool.

## Documentation

The documentation site is in [`site/`](site/) (VitePress); build and read it locally with `make site` and
`cd site && pnpm preview`. Its guide and reference pages are the files in `docs/`, so everything
is also readable here. The full index is [docs/README.md](docs/README.md).

| Topic | Document |
|---|---|
| What Orbit is, the concepts, a local trial | [site/guide/what-is-orbit.md](site/guide/what-is-orbit.md), [site/guide/concepts.md](site/guide/concepts.md), [site/guide/try-locally.md](site/guide/try-locally.md) |
| Composer, views, filters | [docs/guides/composer.md](docs/guides/composer.md), [docs/guides/views.md](docs/guides/views.md), [docs/guides/filters.md](docs/guides/filters.md) |
| Reminders and notifications | [docs/guides/reminders.md](docs/guides/reminders.md) |
| MCP | [docs/guides/mcp.md](docs/guides/mcp.md), [docs/reference/mcp-tools.md](docs/reference/mcp-tools.md) |
| Webhook bots, Pulse, calendar, Telegram | [docs/guides/webhooks.md](docs/guides/webhooks.md), [docs/guides/pulse.md](docs/guides/pulse.md), [docs/guides/calendar.md](docs/guides/calendar.md), [docs/guides/telegram.md](docs/guides/telegram.md) |
| iOS app and web push | [docs/guides/pwa-ios.md](docs/guides/pwa-ios.md) |
| Install, configuration, security | [docs/guides/install.md](docs/guides/install.md), [docs/guides/configuration.md](docs/guides/configuration.md), [docs/guides/security.md](docs/guides/security.md) |
| Backup, upgrade, Terraform | [docs/guides/backup.md](docs/guides/backup.md), [docs/guides/upgrade.md](docs/guides/upgrade.md), [docs/guides/terraform.md](docs/guides/terraform.md) |
| API | [api/openapi.yaml](api/openapi.yaml), [docs/contracts/](docs/contracts/) |
| Keyboard shortcuts | [docs/reference/keyboard-shortcuts.md](docs/reference/keyboard-shortcuts.md) |
| Architecture decisions, design system | [docs/DECISIONS.md](docs/DECISIONS.md), [docs/design/DESIGN.md](docs/design/DESIGN.md) |

## Known limits

<!-- The site includes the region below (site/reference/limits.md). Keep the markers. -->

<!-- #region limits -->
- Calendar sync is one way. Edits made in the calendar are overwritten by the next change to the item.
- HEIC images that arrive over MCP or Telegram are stored without a thumbnail. PDFs have no page thumbnail.
- Natural-language dates are read in the browser composer only. API, MCP, Telegram and Pulse callers send
  structured times.
- No sub-items (use Markdown task lists in the notes).
- Repeating items can be set up through the API, MCP and Pulse rules only. The web app does not show or edit the rule yet;
  ticking such an item there does create the next one.
- A repeating item that is ticked offline counts as finished when the change reaches the server, so the next date of one
  that repeats from completion is counted from then.
- Notes (items that are never done) exist in the API, MCP, capture and Pulse rules only. The web app cannot create
  them yet and draws them like tasks; ticking one is refused.
- OAuth for MCP apps (ChatGPT) is tested with a fake OAuth client only; a connection from ChatGPT itself has not been
  verified yet. The Terraform provider does not manage OAuth clients.
- Folders: dragging a view or folder into another folder is not supported (use Move to…). A folder shared with you
  is read-only: no editor roles, and you cannot hide it. A folder's All items is a plain list without grouping or a
  count, and combines at most 50 views.
- Dark theme only.
- Icons beyond the built-in set are loaded by the browser from the public Iconify API (the content security policy
  allows those hosts for connections only). Without that connection they show a placeholder; the built-in icons
  always work.
- Icon colour, rotation and flips (`icon_style`) can be set in the icon pickers, the API and MCP, but the Terraform
  provider does not manage them.
- Link previews show the title and site only. Preview images and favicons are not shown, because the content
  security policy allows images from Orbit itself only.
- Layout preferences are saved per user for the built-in views; for a custom view shared with you they stay on the
  device.
- Attachments are stored on local disk only.
- Views sort by one field on the server; extra sort rules and all grouping are applied in the browser, which loads
  the first 2,000 items of a view on its own and more on request.
- An item created offline is saved without its attachments; add them when you are back online.
- A Pulse rule is not disabled automatically after repeated expression timeouts.
<!-- #endregion limits -->

## Development

| Command | What it does |
|---|---|
| `make build` | Build the web UI and `bin/orbit` (CGO disabled). |
| `make build-go` | Build `bin/orbit` with whatever UI is already in `internal/webui/dist`. |
| `make demo` | `build-go`, then the offline demo on `127.0.0.1:8080`. |
| `make check` | vet, golangci-lint, gofmt, race tests, web typecheck, lint, unit tests and build. |
| `make test` | Go tests and web unit tests. |
| `make e2e` | Playwright end-to-end tests against the demo server (`make e2e-install` installs Chromium once). |
| `make gen` | Regenerate committed artefacts: config examples, `api/openapi.yaml`, web API types. |
| `make site` | Build the documentation site into `site/.vitepress/dist` (`make site-dev` serves it with live reload). |

All tests are offline: Pulse, Telegram, push services, CalDAV, Google and OIDC are replaced by fakes. The code
layout and the working rules are in [AGENTS.md](AGENTS.md); building and testing in more detail is in
[site/development/testing.md](site/development/testing.md).

## Contributing and security

See [CONTRIBUTING.md](CONTRIBUTING.md). Report vulnerabilities as described in [SECURITY.md](SECURITY.md), not in
public issues.

## License

Apache-2.0. See [LICENSE](LICENSE) and [NOTICE](NOTICE).
