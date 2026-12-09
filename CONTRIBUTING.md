# Contributing to Orbit

- Read [`AGENTS.md`](AGENTS.md) first. It has the ground rules, the code layout and the conventions.
  [`docs/DECISIONS.md`](docs/DECISIONS.md) records why things are the way they are.
- Commits follow [Conventional Commits 1.0.0](https://www.conventionalcommits.org/). Add a
  [`CHANGELOG.md`](CHANGELOG.md) entry for a change that users notice.
- `make check` must pass. It runs `go vet`, golangci-lint, the gofmt check, the Go tests with the race detector,
  and the web typecheck, lint, unit tests and build. Run `make e2e` when the web UI changes, and `make site` when
  `docs/`, `README.md`, `CHANGELOG.md` or `site/` change.
- Tests are offline: no network, only fakes and fixtures.

> License: Apache-2.0 (see [LICENSE](LICENSE) and [NOTICE](NOTICE)). Contributions are accepted under the same
> license.

## Setup

- Go 1.27.
- Node 24 or newer with pnpm 11, for the web UI (`web/`) and the documentation site (`site/`).
- `make e2e-install` installs the Playwright Chromium browser for the end-to-end tests.

## Everyday commands

| Command | What it does |
|---|---|
| `make build` | The web UI, then a static `bin/orbit`. |
| `make demo` | The offline demo on `127.0.0.1:8080` with sample data. |
| `make check` | Everything CI runs for Go and the web UI, except the end-to-end tests. |
| `make test` | Go tests and web unit tests. |
| `make e2e` | Playwright end-to-end tests against the demo server. |
| `make gen` | Regenerate the config examples, `api/openapi.yaml` and the web API types. |
| `make site` | Build the documentation site; fails on a dead link or a missing screenshot. |

## Rules

- **Every mutation goes through a service**, in one transaction: validate, check `If-Match`, write, audit, change
  feed, outbox. HTTP handlers only translate.
- **Every API operation** has exactly one permission and an MCP class. A test fails on an operation without a
  permission.
- **Secrets never leave the secret path**: not in logs, errors, events, metric labels, audit details, MCP
  responses or argv.
- **Outbound requests to user-supplied addresses** go through `internal/platform/netpolicy`. No bare
  `http.Client`.
- **Generated files are never edited by hand**: `api/openapi.yaml`, `web/src/lib/api/schema.gen.ts`,
  `orbit.example.yaml`, `.env.example`, `docs/reference/mcp-tools.md` and `docs/contracts/events.md`. Regenerate
  them (`make gen`, and the `-update` test flags named in [docs/README.md](docs/README.md)).
- **Migrations are append-only.** Never edit a shipped one.
- **Documentation**: plain, precise English. Every command and configuration key shown must exist. Guides live in
  `docs/guides/` and are included into the site, so edit them there
  ([site/development/publishing.md](site/development/publishing.md)).

## Reporting security issues

See [SECURITY.md](SECURITY.md). Report privately; do not open public issues.
