# Demo instance

`orbit demo` serves an offline instance with a seeded administrator and sample data. It never contacts external
services.

```sh
make demo                      # builds, then: orbit demo --listen 127.0.0.1:8080 --data-dir .data-demo
orbit demo --listen 127.0.0.1:8091 --data-dir /tmp/orbit-demo
```

Sign in as **demo** / **orbit-demo-password**. These credentials are for the demo only; never use the demo
command for real data.

![The Today view of the demo: eight items with overdue, place, urgency and project chips, beside the sidebar with smart views, custom views and automations](../../site/public/screenshots/today.png "Today on the demo data")

![The Inbox with six untriaged items carrying Pulse, Telegram and AI via MCP source chips](../../site/public/screenshots/inbox.png "The Inbox: items from the assistant, Pulse and Telegram wait to be triaged")

## Flags

| Flag | Default | |
|---|---|---|
| `--listen` | `127.0.0.1:8080` | Address to serve on. |
| `--data-dir` | `.data-demo` | Database, attachment files and generated key; created if missing. |
| `--clock` | (real clock) | Freeze the clock at an RFC 3339 time, for deterministic screenshots and tests. |
| `--oauth` | off | Let apps connect with OAuth (`mcp.oauth.enabled` with dynamic registration), to try the connected-apps screens. The public URL is the loopback listen address, which OAuth accepts over plain http. |
| `--seed` | `auto` | `rich` seeds the sample data, `none` only the demo user, `auto` is `rich` unless `--clock` is set (the end-to-end tests run with a frozen clock and create their own data). |

## The sample data

Dates are relative to the day the data directory is first seeded, so Today and Upcoming are populated whenever you
start a fresh demo. Restarting on the same data directory keeps the data as it is (items you deleted stay deleted);
delete the directory to seed again with fresh dates.

- Label keys: Urgency (High / Medium / Low), Project (Home, Travel, Work, Errands, Health, Finance), Aisle (Produce,
  Bakery, Dairy, Pantry, Frozen, Household), Effort (a duration), Quantity, Trip, Booking and Collection.
- About 65 items: an Inbox of captures from the assistant (`source: mcp`, "Claude"), Telegram and Pulse; Today
  (due today and overdue); Upcoming (some with reminders); Anytime; a shared grocery list; a Tokyo trip three weeks
  out with flights, a hotel and places; a moodboard of generated pictures in several aspect ratios and a voice note
  with its duration and waveform.
- Views: Groceries (aisle), Tokyo trip (timeline), Moodboard (gallery), Priorities (board by urgency) and
  Everything (table).
- People: a household member, Sam (who cannot sign in), and a disabled webhook bot `@home-bot` (on a `.invalid`
  host) with one delivered and one dead delivery in its history.
- Pulse: the two worked examples of `docs/contracts/pulse.md` as disabled rules, with event log rows (a created
  item, a duplicate, a skipped event).
