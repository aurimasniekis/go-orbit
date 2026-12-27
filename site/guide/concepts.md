# Concepts

Orbit has few concepts. This page defines them in the order you meet them. The exact shapes are in the
[core API contract](/reference/contracts/core-api).

## Items

An item is the only kind of record. A task, a note, a grocery line, a flight and a photo with a caption are all
items; what differs is which fields they use.

| Field | Meaning |
|---|---|
| Title and notes | The title is one line. The notes are Markdown. |
| Status | `open`, `in_progress`, `done` or `archived`. |
| Due, start, end, all day | Optional times. A due time makes the item show up in Today or Upcoming; a start and an end make it a span on a timeline. |
| Labels | `key=value` pairs, your custom fields (below). |
| Tags | Free words such as `#groceries`. |
| Mentions | The handles of people and bots, such as `@sam` or `@home-bot`. |
| Place | A name, an address and coordinates. |
| Attachments | Up to 20 files: images with thumbnails, audio with a waveform, PDFs and anything else. |
| Reminders | Up to 20 times at which you are notified. ([Reminders](/guide/reminders)) |
| Visibility | `private` (only you) or `household` (every user). |
| Source | Who created it: `user` (you, in the browser), `mcp` (an assistant), `telegram`, `pulse` (a rule) or `api`. |

<Shot name="inspector" alt="An item open in the inspector beside the Today list: status, due time, place, tags, the household switch, the Urgency and Project label fields, and the reminders and attachments sections" caption="One item in the inspector: the fixed fields, then its labels as fields" />

There are no sub-items. Use a Markdown task list in the notes for steps. An item can repeat: finishing it creates the next
one. For now the rule is set through the API, an assistant (MCP) or a Pulse rule, not in the web app.

## Labels are fields

A label is a `key=value` pair on an item: `urgency=high`, `project=home`, `aisle=dairy`. Any key works the moment
you type it. Labels are how you add your own structure without a schema.

A **label key** definition turns a key into a proper field. It gives the key a display name, a type (`text`,
`enum`, `number`, `date` or `duration`), an icon and, for an enum, an ordered list of values with colours. The
order of the values is the order of groups and of sorting, so High comes before Medium. Label keys are shared by
all users. A key that an item uses for the first time is created as plain text.

<Shot name="label-fields" alt="Settings, Labels and fields: label keys such as Urgency, Project and Aisle with their type, their coloured choices and the number of items that use them" caption="Label keys are the custom fields of your items" />

Labels drive most of what a view does: a board's columns, a table's typed cells, the groups of a shopping list
and the colours on a timeline. In a filter a label is `labels.<key>`. [Views and layouts](/guide/views#label-keys-as-custom-fields)
has the details.

## Tags

A tag is a single word on an item, written `#word`. Tags have no value and no definition; they are stored in lower
case. Use a tag for membership ("this is a grocery item", `#groceries`) and a label when the thing has a value
("which aisle", `aisle=dairy`). In a filter a tag is `"groceries" in tags`.

## Views

A view is a saved [filter](/guide/filters) with a presentation: a layout, a grouping, a sort, the fields to show
and quick-filter chips. Views do not contain items. An item appears in every view whose filter it matches, and
changing an item can move it from one view to another.

Four views are built in:

| View | Shows |
|---|---|
| Inbox | Untriaged items that are not done or archived. |
| Today | Open items due or starting before tomorrow, overdue ones included. |
| Upcoming | Open items due or starting tomorrow or later. |
| Anytime | Triaged open items with no due or start date. |

Your own views use the same engine, and five templates (groceries, trip, moodboard, projects board and an
everything table) create a view together with the label keys it needs.

<div class="orbit-gallery">
<Shot name="view-board" alt="The Priorities view as a board with High, Medium and Low columns of cards" caption="A board grouped by a label key" />
<Shot name="view-timeline" alt="The Tokyo trip view as a timeline with a flight, a hotel stay over several days and activities under day headers" caption="The same kind of items on a timeline" />
</div>

## The Inbox and triage

The Inbox is not a folder. It is every item that has not been **triaged** yet.

- Items you create in the web UI are triaged at once and go straight to where their dates and labels put them.
- Items created any other way start untriaged: by an assistant over MCP, by a script through the API, by a message
  to the Telegram bot, or by a Pulse rule (unless the rule says otherwise).

Triage an item to say "I have seen this": it leaves the Inbox and stays everywhere else it matches. This is what
makes it safe to let an assistant or an automation write to Orbit, because nothing they add slips past you.

```mermaid
flowchart LR
  C["Composer in the browser"] -->|"triaged at once"| V
  A["Assistant over MCP"] --> I
  S["Script over the API"] --> I
  T["Message to the Telegram bot"] --> I
  P["Pulse rule"] --> I
  I["Inbox<br/>not triaged yet"] -->|"you triage"| V["Today · Upcoming · Anytime<br/>and your own views"]
```

<Shot name="inbox" alt="The Inbox with six untriaged items carrying Pulse, Telegram and AI via MCP source chips" caption="The Inbox: each item shows where it came from" />

## People, mentions and bots

Every user is a person with a handle. Mentioning a person on an item (`@sam`) shares the item with them for as
long as the mention is there, and notifies them. Apart from mentions, a user sees their own items and every
household item.

A **webhook bot** is a person that is not a human, such as `@home-bot`. Mentioning it sends the item, as signed
JSON, to the bot's URL. [People and webhook bots](/guide/people-and-bots) covers both.

## Tokens and permissions

A browser signs in with a username and password. Everything else uses an **API token** that acts for its owner
and is limited to the grants it was created with, for example `items.read` and `items.write` for an everyday
assistant. Every operation needs exactly one permission. [MCP for assistants](/guide/mcp#grants) lists the grants
and [Security](/operators/security) the roles.

## Events and rules

When Pulse is connected, Orbit publishes an event for each change (the [event catalog](/reference/events) lists
them) and can consume other systems' events with **rules** that create or update items.
[Pulse events and rules](/guide/pulse) explains the connection.
