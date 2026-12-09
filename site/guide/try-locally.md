# Try it locally

`orbit demo` starts a throwaway Orbit on your machine with a demo administrator and sample data. It contacts no
external service: Pulse, Telegram, web push, calendars and OIDC are all off. It is the quickest way to look at the
web UI and to point an assistant at a real instance.

## Requirements

- Go 1.27
- pnpm 11 with Node 24 or newer, to build the web UI

These steps build Orbit from the source tree.

## 1. Build and start

From the root of the source tree:

```sh
make build          # builds the web UI, then bin/orbit
make demo           # serves http://127.0.0.1:8080 with sample data
```

`make demo` runs `bin/orbit demo --listen 127.0.0.1:8080 --data-dir .data-demo`. The data stays in `.data-demo/`
between runs; delete the directory to start again with fresh dates.

## 2. Sign in

Open <http://127.0.0.1:8080> and sign in as **demo** with the password **orbit-demo-password**.

These credentials are public. Never use the demo command for real data, and keep it on a loopback address.

## 3. Look around

- **Today**, **Upcoming** and **Anytime** hold about 65 sample items. The **Inbox** has items that an assistant,
  Telegram and a Pulse rule "captured".
- Press `c` and type `Buy stamps tomorrow 10am #errands urgency=low`. The composer highlights the date, the tag
  and the label as you type. ([Capturing and the composer](/guide/capture))
- Open **Groceries**, **Tokyo trip**, **Moodboard**, **Priorities** and **Everything** in the sidebar: the same
  kind of items as an aisle checklist, a timeline, a gallery, a board and a table. Switch the layout with the
  icons in the header, or open **Edit view** to change the filter. ([Views and layouts](/guide/views))
- Press `⌘` `K` (`Ctrl` `K` on Windows and Linux) for the command palette and `?` for the keyboard shortcuts.
- Narrow the browser window to phone width to see the tab bar, the capture bar and the bottom sheets.

## 4. Connect an assistant (optional)

The demo serves MCP like any other instance. Open **MCP** in the sidebar, create a token there and copy the
snippet for your client; the server URL is `http://127.0.0.1:8080/api/v1/mcp`. Then ask the assistant to save
something and watch it arrive in the Inbox. [MCP for assistants](/guide/mcp) has the details.

## The demo command

<!--@include: ../../docs/guides/demo.md{3,}-->

## Next

- [Concepts](/guide/concepts) explains items, labels, tags, views and the Inbox.
- [Installation](/operators/install) sets up an instance for real data.
