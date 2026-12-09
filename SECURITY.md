# Security policy

Orbit holds personal data, API tokens for assistants, and credentials for the calendars and bots you connect.
Please report vulnerabilities privately.

## Reporting

- Use GitHub's private vulnerability reporting: "Report a vulnerability" on the repository's
  [Security tab](https://github.com/aurimasniekis/go-orbit/security/advisories/new).
- Do not open public issues for suspected vulnerabilities.
- Include the affected version or commit, the configuration, reproduction steps and the impact. Never include real
  tokens, passwords, secret keys or personal data.

## Supported versions

Orbit is at `0.1.0`. Fixes go to the `main` branch and into the next release; only the latest release is
supported.

## Security model in short

Orbit is built for one person or one household running their own instance behind a reverse proxy with TLS. The full
description is in [docs/guides/security.md](docs/guides/security.md). In particular:

- **Users of one instance.** Items are private to their owner unless marked household or shared by a mention. The
  database and the attachment files are not encrypted as a whole: whoever can read the data directory can read
  everything.
- **An API token acts as its owner**, limited to its grants. An assistant with `items.write` can change and delete
  every item its owner can see. Items it creates land in the Inbox, and state-changing calls are audited, but
  nothing asks for approval first.
- **Text in items is untrusted input for an assistant.** Items can come from Telegram, Pulse events, other users
  and web pages, and may contain prompt injection. Orbit does not filter it.
- **Outbound requests to user-supplied addresses** (webhook bots, CalDAV servers, link previews, attachments by
  URL, push endpoints) go through one policy that refuses private, loopback, link-local and metadata addresses.
  `webhooks.allowed_cidrs` and `calendar.allowed_cidrs` widen it on purpose.
- **Secrets** that Orbit must read back are sealed with a key that lives beside the database unless you supply
  one; secrets it only verifies are stored as hashes. A webhook signing secret is never returned over MCP.
- **The management listener** (`/metrics`, `/healthz`, `/readyz`) is unauthenticated. Keep it on loopback.

## Review

No external security review has been done.
