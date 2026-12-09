---
layout: home

hero:
  name: Orbit
  text: Capture anything. Find it again.
  tagline: A personal life-capture app for tasks, reminders, groceries, travel plans, notes and ideas. One Go binary on SQLite with the web UI built in, and an MCP server that lets your assistant do everything you can.
  image:
    src: /logo.svg
    alt: Orbit logo, a ringed planet
  actions:
    - theme: brand
      text: Try it locally
      link: /guide/try-locally
    - theme: alt
      text: What is Orbit?
      link: /guide/what-is-orbit
    - theme: alt
      text: Known limits
      link: /reference/limits

features:
  - title: Capture like a prompt
    details: "Type one piece of text. The first line is the title, the rest is Markdown notes; key=value sets a label, #tag adds a tag, @handle mentions a person and a date phrase sets the due time."
    link: /guide/capture
  - title: Labels are your fields
    details: urgency=high or aisle=dairy works the moment you type it. Define the key to give it a name, a type, ordered values and colours.
    link: /guide/concepts
  - title: Views instead of folders
    details: Inbox, Today, Upcoming and Anytime are built in. Your own views are saved filters shown as a list, board, table, gallery, timeline, shopping aisle or grid.
    link: /guide/views
  - title: Assistants are first-class
    details: Every API operation is also an MCP tool, with the same validation, permissions and audit log as the UI. What an assistant saves waits in your Inbox.
    link: /guide/mcp
  - title: Reminders that reach you
    details: At a time or relative to the due time, by web push or a Telegram bot, with Done and Snooze buttons.
    link: /guide/reminders
  - title: Automations
    details: Pulse rules turn events from other systems into items, with a dry run first. Mention a webhook bot and Orbit sends it the item as signed JSON.
    link: /guide/pulse
  - title: On your calendar and your phone
    details: Promote an item to a CalDAV or Google Calendar event. Install the web UI as an app that keeps your lists offline.
    link: /guide/calendar
  - title: Yours to run
    details: One static binary, SQLite and a data directory. Two-factor sign-in, optional OIDC, least-privilege API tokens, an audit log, metrics, and online backup and restore.
    link: /operators/install
---

<div class="orbit-home">

## A look at the UI

These are real screenshots of the Orbit web UI on the offline demo (`orbit demo`) with its sample data. Orbit has
one theme, and it is dark.

<div class="orbit-gallery">
<Shot name="today" alt="The Today view: eight items with overdue, place, urgency and project chips, beside the sidebar with smart views, custom views and automations" caption="Today: what is due, and what is overdue" />
<Shot name="composer" alt="The composer card with the text Buy stamps tomorrow 10am #errands, the date phrase and tag highlighted, and chips for the due time and the tag" caption="The composer reads dates, tags and labels as you type" />
<Shot name="view-board" alt="A board with High, Medium and Low urgency columns of cards" caption="A board grouped by an urgency label" />
<Shot name="view-gallery" alt="A masonry gallery of pictures in several aspect ratios and a voice note with a waveform" caption="A gallery of pictures and voice notes" />
<Shot name="view-timeline" alt="A trip timeline with a flight, a hotel stay over several days and activities under day headers" caption="A trip on a timeline" />
<Shot name="mcp" alt="The MCP screen with the server URL, a Claude Code snippet with a token placeholder and the agent inbox" caption="Connecting an assistant over MCP" />
</div>

<div class="orbit-phones">
<Shot name="phone-today" alt="The Today list in a phone-sized window with a Capture anything bar above the tab bar" caption="Today at phone width" />
<Shot name="phone-composer" alt="The composer as a bottom sheet in a phone-sized window" caption="The composer as a bottom sheet" />
<Shot name="phone-aisle" alt="The grocery aisle layout in a phone-sized window, grouped by aisle with quantity pills" caption="A shopping list by aisle" />
</div>

The phone pictures are a 390 px wide browser window, not an iPhone.

</div>
