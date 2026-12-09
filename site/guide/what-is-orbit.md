# What is Orbit?

Orbit is a personal life-capture app. It is the one place for the things you want to remember or do: tasks,
reminders, grocery lists, travel plans, notes, ideas, links, pictures and voice notes. You run it yourself: it is
one Go binary with the web UI built in, and it stores everything in SQLite and a directory of attachment files.

Orbit is built around three ideas.

**One kind of thing.** Everything is an *item*: a title, optional Markdown notes, and whatever structure you give
it with labels, tags, dates, a place, attachments and reminders. There is no separate task, note or list type, so
nothing has to be filed in the right place before you can save it. [Concepts](/guide/concepts) explains the model.

**Views instead of folders.** A view is a saved filter with a layout. The same items can show up in Today as a
list, in a grocery view as a shopping checklist, in a trip view as a timeline and on a board grouped by urgency.
[Views and layouts](/guide/views) describes the seven layouts.

**Your assistant can do everything you can.** Every operation of the API is also an MCP tool, generated from the
same declaration, with the same validation, permissions and audit log. What an assistant saves lands in your Inbox
for you to review. [MCP for assistants](/guide/mcp) shows how to connect one.

<Shot name="today" alt="The Today view: eight items with overdue, place, urgency and project chips, beside the sidebar with smart views, custom views, automations and settings" caption="Today, on the offline demo's sample data" />

## What you can do with it

- **Capture**. Type one piece of text in the composer. `key=value` sets a label, `#tag` adds a tag, `@handle` mentions a person and a date phrase sets the due time. Paste, drop or pick images, audio and files. ([Capturing](/guide/capture))
- **Review**. Items that did not come from you (from an assistant, a Pulse rule or Telegram) wait in the Inbox until you triage them.
- **Look**. Four built-in views (Inbox, Today, Upcoming, Anytime) and your own, as a list, board, table, gallery, timeline, aisle checklist or grid, all selected by one [filter language](/guide/filters). Full-text search and a command palette find the rest.
- **Be reminded**. Reminders at a time, or relative to an item's due or start time, by web push or a Telegram bot, with Done and Snooze buttons. ([Reminders](/guide/reminders))
- **Share**. Items are private unless you mark them household or mention someone. ([People and webhook bots](/guide/people-and-bots))
- **Automate**. Pulse rules turn events from other systems into items; mentioning a webhook bot sends an item out as signed JSON; a Terraform provider manages views, label keys, bots, tokens and rules. ([Pulse](/guide/pulse), [Terraform](/operators/terraform))
- **Put it on a calendar**. Promote an item to an event in a CalDAV or Google calendar. Orbit keeps the event in step with the item, one way. ([Calendar](/guide/calendar))
- **Carry it**. The web UI installs as an app on a phone, keeps the last lists offline and queues changes made offline. ([Orbit on an iPhone](/guide/ios))

## How it fits together

```mermaid
flowchart LR
  B["Browser and installed web app"] -->|"session cookie"| A
  M["MCP client (your assistant)"] -->|"API token"| A
  T["Terraform and scripts"] -->|"API token"| A
  subgraph O["orbit serve: one binary"]
    A["API operations<br/>validate · authorise · audit"] --> S["Services<br/>one transaction per change"]
    S --> D[("SQLite database<br/>and attachment files")]
    J["Background jobs<br/>reminders · notifications · event outbox<br/>webhook deliveries · calendar sync"] --> D
  end
  P["Pulse events"] -->|"rules"| S
  G["Telegram messages"] -->|"capture"| S
  J --> X["Web push services · Telegram · Pulse<br/>CalDAV and Google Calendar · webhook bots"]
```

- **One declaration per operation.** An operation is declared once with its permission and its MCP class. The HTTP
  route, the OpenAPI document, the MCP tool and the web UI's TypeScript types all come from that declaration, which
  is why the UI and an assistant cannot drift apart. The [HTTP API reference](/reference/api) lists every
  operation with its tool.
- **Every change is one transaction.** A service validates the change, checks `If-Match`, writes it, records the
  audit entry, appends to the change feed that updates open browsers, and queues outgoing events. Either all of it
  commits or none of it.
- **Outbound calls are deliberate.** Orbit connects to other systems only for the integrations you switch on, and
  requests to addresses that users supply (webhook bots, CalDAV servers, link previews, attachments by URL) go
  through one network policy: private addresses are refused unless you allow their range, and link-local and
  cloud metadata addresses are always refused.
  ([Security](/operators/security))

```mermaid
flowchart TB
  D["One operation declaration<br/>name · permission · MCP class"] --> H["HTTP route under /api/v1"]
  D --> O["api/openapi.yaml"]
  D --> T["MCP tool"]
  O --> W["Web UI types"]
  O --> R["This site's API reference"]
  H --> SV["The same service code"]
  T -->|"calls the same route with the token"| H
```

The reasons behind these choices are recorded in the [decisions](/development/decisions).

## What Orbit is not

- **Not a team tool.** It has users, two roles and household sharing, and it is meant for one person or one
  household.
- **Not a location tracker.** Items can carry a place and an assistant can ask what is near, but Orbit does no
  geofencing.
- **Not a two-way calendar client.** Calendar sync goes from Orbit to the calendar only.

The full list of gaps is in [known limits](/reference/limits).

## Next

- [Try it locally](/guide/try-locally) with the offline demo and its sample data.
- [Concepts](/guide/concepts): items, labels, tags, views and the Inbox.
- [Installation](/operators/install) when you want to run it for real.
