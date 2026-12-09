# Building and testing

The working rules for the repository (conventions, layout, what a change must keep true) are in `AGENTS.md` at the
root of the source tree. This page is the practical part: what to install and which command checks what.

## Requirements

- Go 1.27
- Node 24 or newer and pnpm 11, for the web UI and for this site
- Docker, only for `make docker`
- The Playwright Chromium browser for the end-to-end tests: `make e2e-install`

## Build

| Command | What it does |
|---|---|
| `make build` | Builds the web UI into `internal/webui/dist`, then a static `bin/orbit` (CGO disabled) that embeds it. |
| `make build-go` | Builds `bin/orbit` with whatever UI is already in `internal/webui/dist`. |
| `make run` | `build-go`, then `bin/orbit serve`. |
| `make demo` | `build-go`, then the offline demo on `127.0.0.1:8080` ([Try it locally](/guide/try-locally)). |
| `make docker` | Builds the container image from `deploy/Dockerfile`. |

## Checks

| Command | What it runs |
|---|---|
| `make check` | Everything below except the end-to-end tests: `go vet`, golangci-lint, the gofmt check, the Go tests with the race detector, the web typecheck, lint and unit tests, and a production build of the web UI. |
| `make test` | The Go tests and the web unit tests (`make test-go`, `make test-web`). |
| `make race` | The Go tests with the race detector, uncached. |
| `make lint` | golangci-lint, the web linter and the gofmt check. |
| `make typecheck` | The web UI's TypeScript check. |
| `make e2e` | Builds everything, then runs the Playwright end-to-end tests against a demo server. |
| `make site` | Builds this site. The build fails on a dead link or a missing screenshot ([Publishing the site](/development/publishing)). |

## Tests are offline

No test uses the network. Every outside service is replaced by a fake that lives in the test code:

| Integration | Replaced by |
|---|---|
| Pulse | An embedded NATS JetStream set up like a Pulse deployment (`internal/pulsetest`). |
| Telegram | A fake Bot API. |
| Web push | The encryption and the service worker are unit-tested; nothing is sent. |
| CalDAV and Google Calendar | Fake servers. |
| OIDC | A local stub provider. |

Where the tests are:

- Beside the code, in each package under `internal/`.
- `internal/acceptance`: black-box tests that start the whole server in-process and use the HTTP API.
- `web/src`: unit tests of the web UI. `web/e2e`: the Playwright tests, on a desktop and a phone-sized viewport.
- `testdata/parse-vectors.json`: the capture grammar's test vectors, which the Go parser and the browser parser
  both run ([capture grammar](/reference/capture-grammar)).

## Generated files

These files are generated from the code and committed. A test fails while one is stale. Never edit them by hand.

| File | Regenerate with |
|---|---|
| `orbit.example.yaml`, `.env.example` | `make gen-config` |
| `api/openapi.yaml` | `make gen-api` |
| `web/src/lib/api/schema.gen.ts` | `make gen-web` |
| `docs/reference/mcp-tools.md` | `go test ./internal/mcp -update` |
| `docs/contracts/events.md` | `go test ./internal/app -run Catalog -update` |

`make gen` runs the first three. This site's [HTTP API](/reference/api) page is generated from `api/openapi.yaml`
each time the site is built and is not committed.

## What CI runs

The `ci` workflow runs on every push to `main` and every pull request:

| Job | What |
|---|---|
| `go` | gofmt, `go vet`, golangci-lint, the race tests (which include the generated-file checks), govulncheck and a static build. |
| `web` | The API types drift check, typecheck, lint, unit tests, the production build and a dependency audit. |
| `e2e` | `make e2e` with Playwright, after `go` and `web` pass. |
| `docker` | Builds the image and runs `orbit version` in it. |

The `release` workflow runs on `v*` tags. The `pages` workflow builds and deploys this site.

## Conventions

- Commits follow [Conventional Commits](https://www.conventionalcommits.org/).
- Database migrations are append-only files in `migrations/main`; a shipped migration is never edited.
- A new API operation declares one permission and its MCP class; a test fails on an operation without a
  permission. The reasons are in the [decisions](/development/decisions).
