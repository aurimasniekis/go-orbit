# Changelog

All notable changes to Orbit are recorded here. The format follows [Keep a Changelog](https://keepachangelog.com/),
and versions follow [Semantic Versioning](https://semver.org/). Release notes for tagged versions are also
generated from Conventional Commits by the release workflow.

## Unreleased

### Fixes

- An edit typed right after finishing, **Undo** or **Skip this time** no longer replaces a change made to the same item
  elsewhere: the panel shows the usual conflict, and a change queued offline is dropped with a notice.
- Offline queue: after a queued change is refused because the item changed elsewhere, later queued edits of that item
  are refused too, instead of one of them going through.
- Offline queue: when the server saves a queued change but answers with an error, or the sync is cut off, the change is
  no longer reported as a conflict, and edits typed after it are kept.
- **Keep mine** needs one click when **Undo** was pressed while the conflict was showing.
- In the composer, a time range written with spaces after `until` (`until friday 9:00 - 10:00`) is dropped like
  `9:00-10:00`, instead of setting its end time as the due time.

## 0.5.0 - 2026-12-28

### Features

- Items can repeat (`repeat`): every few days, weeks, months or years on a fixed schedule, or counted from when they were
  finished. Finishing one, from anywhere, creates the next with the same details, offset reminders and files; the files
  are shared, not copied. `skip-item` (MCP `skip_item`) moves on without doing it, and reopening takes the next one
  back if nobody has changed it. It works in the API, MCP and Pulse rules, with a `repeats` filter field.
  `repeat.all_day_late` sets whether an all-day item finished late on a day of its pattern
  is next due after today (`next`, the default) or today (`today`).
- In the web app: a **Repeat** setting in the item panel, `every …` phrases in the composer (with `after done`), a
  repeat icon in the lists, **Skip this time** and **Stop repeating**, and Undo after finishing. In the composer,
  `until` with a day sets the last date. Ticking one offline shows the next item once it syncs.
- Items are tasks or notes (`kind`). A note is something to keep that is never done: it is `open` or `archived`, is
  not in Anytime or on the app badge, shows in Today only on its own date, and its notifications have no Done action.
  `kind` works in the API, capture, MCP, filters and Pulse rules. Existing items are tasks.
- In the web app a note shows a link or note icon instead of the checkmark. Items convert both ways from the menu and
  the item panel; the composer has a Task/Note switch; a view can make new items notes, with an optional starting
  text, and turn the items already in it into notes. New "Notes & links" view template.
- The built-in Today and Anytime filters are updated for notes only if nobody has edited them. If you edited
  Anytime, write it as `(…your filter…) && kind == "task"`. If you edited Today, wrap your date condition as
  `((kind == "task" && (…your condition…)) || (kind == "note" && ((due_at >= today() && due_at < today() + days(1)) || (start_at >= today() && start_at < today() + days(1)))))`.

### Upgrade notes

- Two database migrations (item kind and repeat) apply when `orbit serve` starts, or with `orbit migrate`. By default
  Orbit first writes a copy of the database (`<database.path>.pre-<migration>.bak`, named after the migration's number,
  such as `orbit.db.pre-20261221010000000.bak`); an older version cannot open the upgraded database. See the upgrade guide (`docs/guides/upgrade.md`).
- New optional setting `repeat.all_day_late` (`next` by default).
- If you edited the built-in Today or Anytime filter, see "Items are tasks or notes" above.

### Fixes

- Toasts are shown above open sheets and dialogs, and using a toast's **Undo** no longer closes what is behind it.
- In the item panel, a change that fails to save no longer takes with it what you typed while it was being sent.
- In filters, `today() + days(n)` and `weeks(n)` (and `-`) now count calendar days, not periods of 24 hours. This
  affects every view that uses them, the built-in Today view included: on the days the clocks change, Today no longer
  misses items due in the last hour or shows items of the next day. `now() + days(n)` is unchanged.
  Where the clocks change at midnight, a day starts at its first instant (01:00), not at 23:00 the evening before.
- A date-time whose UTC value is outside years 0000-9999 (for example `9999-12-31T23:59:59-10:00`) is refused with
  a validation error. It used to be saved, after which every response containing it failed. An item already stored
  this way can be read again (its time shows clamped to the nearest end of the range), edited and deleted. Any
  successful edit of such an item stores the clamped date.
- A calendar event no longer ends in year 10000. For an item due in the last hour of 9999 the event ends at
  9999-12-31T23:59:59Z; an all-day event on 9999-12-31 is written without an end (Google, which requires one, gets
  the start date). Before, later edits of such items never reached the calendar.
- `orbit restore` no longer replaces the database under a running server that happens to be idle. `serve` and
  `demo` now hold a lock on `<database.path>.lock`, and `restore` and `migrate` refuse while it is held. A second
  server on the same database refuses to start.
- `orbit restore` over a corrupt current database no longer fails with "is in use". The damaged file is kept
  (`.replaced-*`) and the backup is installed. On Windows, stop the server first: there a damaged database that a
  server still has open is not detected.
- `orbit restore` keeps a `-wal` or `-shm` file left without its database, instead of applying the old `-wal` to
  the restored one, and checking whether the database is in use no longer deletes a `-wal`.
- On Linux and macOS, `orbit restore` also refuses when an older server is running whose database file was moved or
  deleted by hand.
- A second `orbit restore` in the same second no longer overwrites the secret key the first one kept.
- `orbit restore` refuses before anything is moved when the attachment folder's `.replaced-*` name is already taken, instead of failing after the database was replaced.
- `orbit restore` no longer reports attachment files or a secret key as moved when the rename failed.
- Offline cache: a quick reload after a change no longer keeps showing the old list (for example, an item restored
  from the Trash missing from Anytime). Restored lists show at once and are fetched again.
- Offline cache: a list whose refetch failed (the server cannot be reached) stays in the stored copy with its last
  loaded data, so it is still there after a reload.

## 0.4.1 - 2026-12-20

### Features

- An item's place is a link to Google Maps in the web UI (cards, table cells and the item sheet): coordinates when
  the place has them, else the address, else the name. It opens in a new tab.
- Assistants can attach a file too large for a tool call, or one on the user's disk: the `create_upload` MCP tool
  (`POST /api/v1/attachments/upload-links`) returns a single-use URL and a `curl` command that sends the file there.
  The link lasts 15 minutes and takes one request.

## 0.4.0 - 2026-12-14

### Features

- Icon style: views, folders, label keys and people's avatars store how their icon is drawn, as `icon_style`:
  a colour (a palette token such as `urgent`, or a custom `#rrggbb`), a rotation of 0, 90, 180 or 270 degrees and a
  horizontal or vertical flip. The API, MCP tools and OpenAPI document carry it; an update without `icon_style` keeps
  the current one. Styled icons are drawn so everywhere in the web UI (sidebar, palette, pages, cards, labels,
  avatars); token colours follow the theme. The icon pickers (small and full, for views, folders, label keys and
  people) have a Style row: palette colour swatches or a custom `#rrggbb` (colour chooser and text field, with a
  low-contrast warning that does not block), rotation, flips and Reset style, with a live preview.
- Icons: both icon pickers open on your recent icons (any set) instead of Orbit's built-in set, and typing searches
  every Iconify icon, built-in matches first. The full browser starts on Recent with "Search all icons"; Orbit stays
  as one set in the sidebar. Offline, the pickers fall back to recent and built-in icons.

### Fixes

- Sidebar: **New view** and **New folder** moved from rows under the views into a **+** menu beside the **Views**
  title.
- Views: the Edit view panel closes when you navigate to another view or page. With unsaved edits it asks first
  (**Keep editing** or **Discard**), also on **Discard**, **Close** and Escape; a clean draft closes silently.
- Views: a second Back while that question is open keeps the draft and the one dialog instead of dropping it.
- Confirm dialogs start with focus on the cancel button, so Enter no longer confirms a destructive action.
- Sidebar: the **+** beside **Views** is a 44 px target on touch screens.

## 0.3.1 - 2026-12-14

### Features

- Folders: a folder page opens on **All items**, every item matching any view in the folder or below, each once. The
  list of subfolders and views moved to a second tab, **Views** (`?tab=views`, formerly **Contents**).

## 0.3.0 - 2026-12-14

### Features

- Icons: views, folders, label keys and avatars can use any Iconify icon (`tabler:plane`, `simple-icons:github`),
  chosen in a new icon browser with sets, categories, search and recent icons. Built-in icon names keep working
  unchanged. Icons beyond the built-in set are loaded by the browser from the public Iconify API; the content security
  policy allows `api.iconify.design` and `api2.iconify.design` for connections only.

## 0.2.2 - 2026-12-11

### Security

- Built with Go 1.27.5, which fixes several standard library vulnerabilities.

## 0.2.1 - 2026-12-10

### Fixes

- Sidebar: the drag handles of views inside a folder sit on their own row, indented with the folder, instead of at
  the sidebar's left edge.

## 0.2.0 - 2026-12-09

### OAuth for MCP apps

- Apps such as ChatGPT can connect to the MCP endpoint with OAuth 2.1 (authorization code with PKCE, protected
  resource and authorization server metadata, token refresh with rotation and revocation). Off by default
  (`mcp.oauth.enabled`); API tokens work as before. Access tokens are accepted on the MCP endpoint only.
- Clients: dynamic registration, client ID metadata documents and static clients added by an administrator
  (`orbit admin oauth-client`, **Settings → OAuth clients**), with a secret shown once for confidential ones.
- A consent page at `/connect`. What you granted an app before is remembered, as are permissions you declined.
  **Settings → Connected apps** lists connections and disconnects them; the MCP screen shows the OAuth status.
- Permissions that can never be granted to an app: `users.manage`, `tokens.manage`, `audit.read`, `settings.write`.
- Hardening: unconnected clients are capped and the oldest are evicted, metadata document clients are capped per
  host, failed client authentications are limited per client, the binding cookie is cleared after a decision and
  percent-encoded paths and dot segments are refused.
- A new migration adds `oauth_consents.declined`.

### Trash

- Deleting an item moves it to its owner's trash instead of deleting it. A trashed item is hidden from every list,
  search, view, count, feed and MCP tool, its reminders and notifications stop, its calendar event is removed, and
  people it was shared with lose access until it is restored.
- New operations (and MCP tools): `list-trash`, `restore-item`, `delete-forever` and `empty-trash`. The owner
  sees and acts on their trash; whoever deleted a household item also sees it and can restore it, so Undo works for
  everyone, but only the owner deletes it for good. Restoring puts the item back as it was; reminders whose time
  passed in the trash do not fire late.
- The web UI has a Trash screen (sidebar, and More on a phone) with Restore, Delete forever and Empty trash, a
  **Moved to trash** toast with Undo after a delete, and a banner with Restore on a trashed item. Deleting no longer
  waits for the Undo window; the item is in the trash at once and Undo restores it.
- Pending webhook deliveries for a trashed item are marked dead when the worker claims them, like notifications.
- Items are deleted for good, with their attachments, `trash.retention` (default 30 days) after they were trashed.
- New events `item.trashed` and `item.restored`. Items carry `trashed_at`, `trashed_by` and `purge_at`.
- **Behaviour change:** `item.deleted` used to be emitted when an item was deleted. It now means the item was deleted
  for good (delete-forever, empty-trash or the purge). Deleting an item emits `item.trashed` instead, so a webhook,
  Pulse rule or script that reacts to `item.deleted` must also listen for `item.trashed` to see deletions as before.

### Views

- **View folders.** File views into nested folders (up to four levels, 200 per person) with icons and a
  description, in the sidebar, on the phone Views tab and on a folder page (`/folders/<id>`). Move things with
  **Move to…**, reorder siblings by dragging, and file a view from the Edit view drawer. Over the API and as MCP
  tools: `list_view_folders`, `get_view_folder`, `create_view_folder`, `update_view_folder`,
  `delete_view_folder`, `arrange_views`, plus `folder_id` on views and the `orbit://view-folders` resource.
- **Share a folder.** A folder's `shared_with` shares every view and folder in it, read-only, now and later;
  moving a view or folder in or out shares or unshares it. A share, unshare or move records one change for the
  folder only, so the web app refetches the folders, views and All items when it sees a `view_folder` change.
- **All items.** A folder page has an All items tab, and `find_items` takes `folder`: the items matching any view
  in the folder or below, each once, with each filter read as the viewer (`me()` is the viewer).
- **Delete with views.** Deleting a folder moves its contents up by default. `delete_views=true` (the dialog's
  "Also delete the N views inside") deletes the folder, its subfolders and your views in them; views shared with
  you are only moved.
- `order_views` skips views inside a folder shared with you without an error; `arrange_views` refuses them with 422.
- Not yet: dragging a row into another folder (use Move to…), editor roles on shared folders, and the Terraform
  provider's folder resource.

### Upgrade notes

- Production databases upgrading from v0.1.0 apply the new migrations in order and need nothing else.
- **Development databases** created from the `work` branch before 2026-12-09 hold an earlier, since replaced folders
  migration under its old stamp and must be recreated (`orbit demo` data directories can simply be deleted).

### Fixes

- `if_match` and `If-Match` accept an unquoted revision (`r1`) and reject `r0`.
- OIDC sign-in returns to the page that asked for it.
- Installed iOS 26/27 web app: no blurred band over the top of the screen, and the app fills the screen from launch
  instead of only after opening another screen. Remove Orbit from the Home Screen and add it again to pick up the
  new status bar style. Open any page with `?debug=viewport` to show the viewport sizes if it still looks wrong.
- An image that makes the thumbnail decoder panic is stored without a thumbnail instead of failing the upload.
- Dependency updates.

## 0.1.0 - 2026-12-09

The first version. Everything below is new.

### Capture

- Items with a title, Markdown notes, status (`open`, `in_progress`, `done`, `archived`), labels, tags, mentions,
  due / start / end times, an all-day flag, a place and a visibility (`private` or `household`).
- A composer with inline tokens (`key=value`, `#tag`, `@mention`, URLs), natural-language dates, chips,
  suggestions, paste and drop uploads and a saved draft.
- A capture grammar shared by the browser and the server, held together by one set of test vectors.
- Attachments: images with thumbnails, audio with duration and waveform, PDFs and other files, with range requests
  and safe content headers.
- Link previews for URLs in items, cached and rate limited (API and MCP; not shown in the web UI yet).
- Full-text search with relevance ranking, a search page and item results in the command palette.
- An Inbox for untriaged items from assistants, Pulse, Telegram and the API.

### Views

- Built-in Inbox, Today, Upcoming and Anytime views with per-user presentation.
- Custom views with a filter, layout, grouping, sort, visible fields, options, sharing and ordering.
- A filter language (expr-lang syntax compiled to SQL) with a builder and an expression editor.
- Seven layouts: list, board, table, gallery, timeline, aisle and grid.
- Label keys as custom fields (text, enum, number, date, duration) with ordered, coloured values.
- Quick filter chips and five view templates.
- Live updates over server-sent events.

### Assistants

- An MCP server over streamable HTTP and stdio, with tools generated from the API operations.
- The `capture`, `find_items` and `attach` tools, and four read-only resources.
- Location queries (`near`) for assistant-driven location reminders.
- Idempotency keys on item creation.
- An MCP screen with connection snippets, tokens and recent activity.

### Reminders and notifications

- Reminders at an absolute time or an offset from the due or start time, with snooze.
- A notification outbox with retries, per-user channel preferences and a delivery list.
- Web push with actions and a badge count.
- A Telegram bot: chat linking by one-time code, notifications with buttons, capture by message with attachments,
  polling and webhook modes.
- An installable PWA with an offline write queue and a persisted cache.

### Automations

- Pulse: an outbox publisher for Orbit's events, and inbound rules with sandboxed expressions, durable consumers,
  an event log, a dry run and a status view.
- People and webhook personas: mentions share and notify; mentioning a persona sends the item as HMAC-signed JSON
  with retries, a delivery log, redelivery, test sends and secret rotation.
- A Terraform provider (separate repository) for label keys, views, personas, API tokens and Pulse rules.

### Calendar

- One-way promotion of items to events in CalDAV calendars and Google Calendar, kept in step with the item.

### Administration and security

- Username and password sign-in with Argon2id, TOTP with recovery codes, optional OIDC with a break-glass flag.
- Server-side sessions, CSRF protection, re-authentication for sensitive actions and sign-in rate limits.
- Roles `admin` and `member`, API tokens with grants and root tokens.
- An audit log of every state change, with the channel it came through.
- An outbound network policy for every user-supplied address, with allow-lists for private webhook and CalDAV
  hosts.
- Secrets sealed at rest with AES-256-GCM.
- Configuration from YAML, `.env`, environment and flags, with generated examples; secrets from the environment or
  files only.
- Prometheus metrics and health checks on a separate management listener.
- Online backup and restore of the database, the secret key and the attachment files.
- An offline demo command with sample data.
- A distroless, non-root container image.

### Known limits

See "Known limits" in the [README](README.md#known-limits).
