# Reminders and notifications contract

Reminders on items, the per-recipient notification outbox, web push and the Telegram bot. Paths are under
`/api/v1`; conventions (times, errors, `If-Match`, lists) as in `core-api.md`. Events: `orbit.reminder.fired.v1`
in `events.md`.

## Reminder

```json
{ "id": "rem_01…", "item_id": "itm_01…",
  "at": null,                         // absolute time, or null for an offset reminder
  "offset": "-15m", "anchor": "due_at", // offset from the item's due_at or start_at ("" for absolute)
  "channels": ["telegram", "web_push", "pulse"],
  "fire_at": "…",                     // computed: at, or anchor + offset; null when the anchor time is unset
  "snoozed_until": null, "fired_at": null,
  "next_fire_at": "…",                // when the ticker will fire it; null when fired, cancelled or unscheduled
  "state": "scheduled",               // scheduled | snoozed | fired | cancelled | unscheduled
  "created_at": "…", "updated_at": "…", "revision": 1 }
```

- Exactly one of `at` / `offset`. Offsets are signed sums of `w`, `d`, `h`, `m` (`-15m`, `-1h30m`, `-2d`, `1w`),
  at most 366 days; negative is before the anchor. `anchor` defaults to `due_at`.
- `channels` ⊆ telegram, web_push, pulse; empty means all three. `pulse` sends nothing itself: it marks the
  `reminder.fired` event (always emitted) for Pulse consumers.
- `fire_at` is recomputed in the same transaction as any change to the item's `due_at` / `start_at`. When it
  changes, a snooze is cleared, and a fired reminder is re-armed if the new time is still ahead.
- `state`: `cancelled` while the item is done or archived (completing an item cancels its reminders; reopening it
  re-arms the ones that have not fired; one whose time passed meanwhile fires on the next tick); deleting an item deletes its reminders. When only a change
  of `kind` reopens an item, reminders whose time has already passed are skipped: they become `fired` without a
  notification. `unscheduled`: an offset reminder whose anchor time is unset.
- Firing: a job every `notify.reminder_interval` claims due rows with a conditional update (`next_fire_at` cleared
  and `fired_at` set in one statement), so a reminder fires once even with overlapping runs; then, in the same
  transaction, it enqueues one notification per channel and target and appends the `reminder.fired` event.
  The notification title is the item title; the body is "Due Mon 2 Jan 15:04" (or "Starts …", date only for
  all-day items) in `locale.timezone`.

Items carry `reminders: [Reminder]`. `create-item` accepts `reminders: [{ at | offset, anchor?, channels? }]`
(at most 20). `update-item` accepts `reminders` with replace semantics: entries with an `id` keep and redefine that
reminder, entries without one are added, the item's other reminders are deleted; omit the field to leave them.
The next item of a repeating one gets copies of the offset reminders. A copy whose time has already passed is `fired`
from the start and sends nothing. Reminders at a fixed time (Snooze adds those too) and snoozes are not copied.
The filter field `has_reminders` is true when an item has any reminder.

| Operation | Method and path | MCP | Notes |
|---|---|---|---|
| list-reminders | `GET /items/{id}/reminders` | read | `{ items }` |
| create-reminder | `POST /items/{id}/reminders` | write | `{ at | offset, anchor?, channels? }` → 201 Reminder; 422 over 20 |
| get-reminder | `GET /reminders/{id}` | read | ETag = revision |
| update-reminder | `PATCH /reminders/{id}` | write | `{ at? , offset?, anchor?, channels? }`; `at` makes it absolute, `offset` relative. If-Match required |
| delete-reminder | `DELETE /reminders/{id}` | destructive | 204 |
| snooze-reminder | `POST /reminders/{id}/snooze` | write | `{ until }` or `{ duration: "1h" }` (≥ 1m, ≤ 366 d); fires again then, also after it fired. 409 when the item is done or archived |
| snooze-item | `POST /items/{id}/snooze` | write | same body; snoozes the most recently fired reminder, or adds a one-off absolute reminder on all channels when none fired. Returns the Reminder. 409 when done or archived |

All reminder operations need `items.read` / `items.write` and the item to be visible to the caller (404
otherwise). Writes bump the item's change feed (`kind: item`), record a `kind: reminder` change (created, updated,
deleted; also when a reminder is snoozed, rescheduled by its item or fires) and audit `reminder.*`. A reminder
change on an item that is on a calendar re-syncs the event, so its alarm follows the first offset reminder
(`calendar.md`).

## Notification (outbox)

```json
{ "id": "ntf_01…", "channel": "telegram",      // telegram | web_push
  "target_id": "tgl_01…",                      // the Telegram link or push subscription
  "kind": "reminder",                          // reminder | test | …
  "title": "Pay rent", "body": "Due Mon 16 Nov 10:00",
  "item_id": "itm_01…", "reminder_id": "rem_01…",
  "actions": ["done", "snooze_1h", "tomorrow"],
  "status": "pending",                         // pending | sending | sent | dead
  "attempts": 1, "last_error": "Telegram answered 502", "next_attempt_at": "…",
  "created_at": "…", "sent_at": null, "dead_at": null }
```

- `domain.Notifier.Notify(ctx, tx, userID, Notification)` enqueues inside the caller's transaction: one row per
  channel the user has switched on, per target (linked chat / push subscription), only for channels this server
  runs. `dedupe_key|channel|target` is unique, so a retried producer never enqueues twice.
- One drainer runs at a time (the reminder job and the delivery job share it; test sends claim only their own
  rows). It claims up to 10 due rows under a claim id (`sending`, `attempts + 1`) with a lease longer than sending
  all of them can take (10 × 30 s + 1 min), renews each row's lease under that claim just before sending it, and
  records the outcome only while the row still carries the claim, so a row is never sent by two workers and a stale
  worker never overwrites a newer outcome. Sends run outside the transaction. Failures retry after
  30 s · 2^(attempts−1), capped at 1 h (a `Retry-After` from the service wins); permanent failures (and
  `notify.max_attempts` reached) go `dead`. Delivery is at least once: a crash between sending and recording resends
  after the lease expires.
- `last_error` is a short sanitised reason; it never contains endpoints, tokens or key material. Sent and dead
  rows are pruned after `notify.retention`.

| Operation | Method and path | Permission | MCP | Notes |
|---|---|---|---|---|
| list-notifications | `GET /notifications?status=` | items.read | read | the caller's own, newest first, paged |
| act-on-notification | `POST /notifications/{id}/actions/{action}` | items.write | write | `done` (completes the item), `snooze_1h`, `tomorrow` (9:00 in `locale.timezone`), `calendar` (reminders only: promotes the item with the calendar defaults, the same checks and errors as `promote-item`) → `{ action, item_id, snoozed_until?, message }`. 404 for someone else's notification, 409 when the action is not offered |
| get-notification-preferences | `GET /notifications/preferences` | settings.read | read | `{ telegram, web_push, pulse, revision }`; all on by default |
| update-notification-preferences | `PUT /notifications/preferences` | items.write | write | `{ telegram, web_push, pulse? }` (`pulse` omitted keeps it); If-Match optional; audit `notify.prefs.update`; records a `notification_prefs` change for the caller |

`telegram` and `web_push` switch delivery to those channels. `pulse` is a default for clients: whether new reminders
include the `pulse` channel. It does not filter anything on the server: `reminder.fired` is always emitted.

## Web push

The VAPID P-256 key pair is generated on first start; the private key is stored sealed with `secrets.key`
(`push_vapid`). Push service endpoints must be https, pass the SSRF policy and be on a known browser push service:
`fcm.googleapis.com`, `android.googleapis.com` (Chrome, Edge, Android), `updates.push.services.mozilla.com` and
`*.push.services.mozilla.com` (Firefox), `web.push.apple.com` and `*.push.apple.com` (Safari, iOS), and
`*.notify.windows.com` (Windows); others are 422. `push.allowed_hosts` adds hosts (`host` or `*.domain`) for a
self-hosted push service. Subscribing is browser-only: API tokens get 403 and it is not an MCP tool, because a
subscription receives the user's notifications.

| Operation | Method and path | Permission | MCP | Notes |
|---|---|---|---|---|
| vapid key (browser) | `GET /push/vapid-key` | items.read | — | `{ "public_key": "<base64url, 65 bytes>" }` for `PushManager.subscribe`; 409 when `push.enabled` is false. Not an OpenAPI operation |
| list-push-subscriptions | `GET /push/subscriptions` | settings.read | read | `{ items: [{ id: "psh_…", endpoint_host, label, created_at, updated_at, last_used_at, revision }] }`; endpoints and keys are never returned |
| subscribe-push | `POST /push/subscriptions` | items.write, browser session | — | `PushSubscription.toJSON()` plus `label`: `{ endpoint, keys: { p256dh, auth }, label? }` → 201; the same endpoint again updates it; at most 20 per user; 409 when push is off; 422 for an endpoint off the allow-list; 403 for API tokens |
| delete-push-subscription | `DELETE /push/subscriptions/{id}` | items.write | destructive | 204 |
| send-test-push | `POST /push/test` | items.write | write | sends now to every subscription (ignores preferences) → `{ sent, results: [Notification] }`; 409 when push is off or there is no subscription |

Delivery: RFC 8291 `aes128gcm`, VAPID JWT (`push.subject`), `Urgency: high` for reminders. 2xx sets
`last_used_at`; 404 / 410 deletes the subscription (audit `push.subscription.expire`) and the notification goes
dead; 429 / 5xx retry. The service worker receives:

```json
{ "notification_id": "ntf_01…", "kind": "reminder", "title": "Pay rent", "body": "Due Mon 16 Nov 10:00",
  "item_id": "itm_01…", "url": "/?item=itm_01…", "tag": "item:itm_01…",
  "actions": [ { "action": "done", "title": "Done" }, { "action": "snooze_1h", "title": "Snooze 1h" } ],
  "badge_count": 3 }
```

`badge_count` is the recipient's visible open / in-progress tasks (not notes) due before tomorrow. A tapped action calls
`act-on-notification` with the session. Without an item, `url` is `/` and `tag` is `orbit:<notification id>`.

## Telegram

Configured by `telegram.enabled` and `telegram.bot_token` (environment or `telegram.bot_token_file` only).
`telegram.mode`: `polling` (default; long-polls `getUpdates`, clears any webhook first) or `webhook` (needs an https
`http.public_url` and `telegram.webhook_secret`; the server registers `<public_url>/api/v1/telegram/webhook`).
Without configuration everything else works and status reports `configured: false`.

```json
// TelegramLink
{ "id": "tgl_01…", "chat_id": 123456789, "username": "ann", "first_name": "Ann", "created_at": "…" }
// TelegramLinkCode (shown once)
{ "code": "K7M2Q9XRTA", "command": "/link K7M2Q9XRTA", "deep_link": "https://t.me/<bot>?start=K7M2Q9XRTA",
  "expires_at": "…" }
```

| Operation | Method and path | Permission | MCP | Notes |
|---|---|---|---|---|
| get-telegram-status | `GET /telegram/status` | settings.read | read | `{ configured, mode?, bot_username?, linked, link_count, links_url, links }`: `link_count` is the number of the caller's linked chats and `links_url` the path of list-telegram-links (`/api/v1/telegram/links`), which returns them; `links` is a deprecated alias of `link_count` (a number, not a list) |
| create-telegram-link-code | `POST /telegram/link-codes` | tokens.manage, recent sign-in, browser session | — | 201 TelegramLinkCode, valid 10 min, voids the caller's earlier code; 409 when not configured; 403 for API tokens. Not an MCP tool (a code links a chat that acts as the user) |
| list-telegram-links | `GET /telegram/links` | settings.read | read | the caller's linked chats |
| delete-telegram-link | `DELETE /telegram/links/{id}` | tokens.manage | destructive | 204 |
| webhook (bot) | `POST /telegram/webhook` | header `X-Telegram-Bot-Api-Secret-Token` | — | constant-time compare: missing or wrong → 401, bad JSON → 400, handled → 200 `{}`, handling error → 500 (Telegram retries); 404 unless webhook mode. Not an OpenAPI operation |

Bot behaviour (private chats only):

- `/start CODE` or `/link CODE` links the chat to the code's user (codes are stored as SHA-256 hashes, single
  use, case-insensitive). Attempts are limited per chat (5, then one more every 2 minutes); over the limit the
  code is not checked and the chat gets "Too many link attempts from this chat. Try again in N minute(s).".
  `/unlink` unlinks; `/help` explains. An unlinked chat gets a short how-to-link reply. Linking and unlinking
  record `telegram_link` changes for the user.
- Any other message from the linked Telegram user becomes an Inbox item through the capture path (`source:
  telegram`, untriaged, `#tag` / `@mention` / `key=value` parsed). The caption, or the file kind or name, is the
  text when there is none. Photos (largest size), voice notes, audio and documents are downloaded (capped at
  `storage.max_upload_bytes`) and attached; a file that is too large or fails is reported in the reply. The
  idempotency key is the chat and message id (an album shares one item).
- Updates are processed once per `update_id` (`telegram_updates`); a failed update is released for retry. An
  update is recorded with its body before processing and marked done (body dropped) after; one a crash or restart
  left unfinished for 5 minutes is processed again by the `telegram.recover` job (every minute), at most three
  times in all. Captures are idempotent on the chat and message, so a recovered message is captured once.
- Notifications are sent as HTML with an "Open in Orbit" link (https `public_url` only) and inline buttons
  Done / Snooze 1h / Tomorrow 9:00 (`callback_data` `a:<d|s|t>:<ntf id>`). Reminders also get "Add to calendar"
  (`a:c:<ntf id>`, on a second row) when, at send time, the user has an active calendar account with a default
  calendar and the item has a due or start time and is not on a calendar yet; a tap is checked again and
  promotes the item (`promote-item` with the defaults) → "Added to your calendar". A tap is re-authorised as the linked
  user (the chat's link and Telegram user must match): it runs `act-on-notification`, answers the callback with the
  result and edits the message to show it. A tap from an unlinked chat only gets the answer "This chat is not
  linked to Orbit."; another user's or a stale button gets "This button is no longer valid.".
- Send errors: 429 and 5xx retry (honouring `retry_after`), 403 (bot blocked) and other API errors are permanent.
  The token is never logged or stored; transport errors are reported without the URL.

## Integrations status

`GET /integrations/status` (`get-integrations-status`, settings.read, MCP read):

```json
{ "telegram": { "configured": true, "mode": "polling", "bot_username": "orbit_bot", "linked": true, "link_count": 1,
                "links_url": "/api/v1/telegram/links", "links": 1 },
  "web_push": { "configured": true, "subscriptions": 2 },
  "pulse":    { "enabled": true, "connected": true },
  "calendar": { "caldav": { "configured": true }, "google": { "configured": false }, "accounts": [ … ] } }
```

`linked` / `subscriptions` are the caller's. Pulse `connected` is the outbox drain's last result (readiness check
`pulse`). `calendar.accounts` are the caller's calendar accounts (`calendar.md`). No secrets, endpoints or keys.

## Configuration

| Key | Default | |
|---|---|---|
| `notify.reminder_interval` | 15s | reminder ticker |
| `notify.poll_interval` | 5s | delivery worker |
| `notify.max_attempts` | 8 | 1–50, then dead |
| `notify.retention` | 720h | sent / dead rows kept |
| `push.enabled` | true | |
| `push.subject` | "" | https URL or e-mail; empty uses an https `http.public_url`, else `orbit@localhost` |
| `push.allowed_hosts` | [] | extra push service hosts (`host` or `*.domain`) besides the built-in list |
| `telegram.enabled` | false | |
| `telegram.bot_token` / `_file` | | secret, environment or file only |
| `telegram.mode` | polling | polling \| webhook |
| `telegram.webhook_secret` / `_file` | | secret, `[A-Za-z0-9_-]{1,256}`, webhook mode |
| `telegram.api_base_url` | https://api.telegram.org | |
| `telegram.poll_timeout` | 25s | 0–50s |
