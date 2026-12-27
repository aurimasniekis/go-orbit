# Reminders and notifications

A reminder is a time at which Orbit notifies you about an item. An item can have up to 20. Reminders are sent by web
push to your browsers and the installed app, and by the Telegram bot. The exact shapes and rules are in
[`contracts/notifications.md`](../contracts/notifications.md).

## Add a reminder

Open an item and use **Add reminder** in the Reminders section of the inspector, or **Remind me…** in the item's
`…` menu.

![The item inspector beside the Today list, with Details, label fields and a Reminders section that has an Add reminder button](../../site/public/screenshots/inspector.png "The inspector: details, label fields and reminders")

| Choice | Result |
|---|---|
| **At time**, **5 min before**, **15 min before**, **1 hour before**, **1 day before, 9:00** | A reminder relative to the item's due or start time. **Relative to** switches between the two when the item has both. The presets need the item to have one of those times. |
| **In words** | A time typed as text, such as `Tomorrow 8am` or `Fri 17:30`. The form shows how it was read before you add it. |
| **Exact date and time** | A date and time picker. |
| **Send to** | The channels this reminder uses. |

There are two kinds of reminder:

- An **offset** reminder hangs on the item's due time (or its start time): `-15m`, `-1h30m`, `-2d`. When you move
  the item, the reminder moves with it. If the item loses that time, the reminder stays but is unscheduled until
  the time is set again.
- An **absolute** reminder fires at the time you picked, wherever the item moves.

Assistants and scripts use `create_reminder` (`POST /api/v1/items/{id}/reminders`) with `at` (an RFC 3339 time) or
`offset`, an optional `anchor` (`due_at` or `start_at`) and optional `channels`. `create_item` and `update_item`
also take a `reminders` list. The date words of the form are read in the browser only; API callers send times.

## When a reminder fires

Orbit checks for due reminders every `notify.reminder_interval` (15 seconds by default). A reminder fires once.
The notification's title is the item title and its text is "Due …" or "Starts …" in `locale.timezone`.

| State | Meaning |
|---|---|
| Scheduled | Waiting for its time. |
| Snoozed | Fired or postponed, and set to fire again at a later time. |
| Fired | Sent. |
| Cancelled | The item is done or archived. Reopening the item re-arms the reminders that have not fired. |
| Unscheduled | An offset reminder whose item has no due or start time. |

Completing or archiving an item cancels its reminders. While an item is in the trash its reminders do not fire and
its pending notifications are dropped; when it is restored, reminders whose time passed meanwhile are marked fired
without sending anything. Deleting the item for good deletes them.

### Snooze

- **A reminder.** The clock button on a reminder in the inspector offers **1 hour**, **This evening**,
  **Tomorrow 9:00** and **Pick time…**. The reminder fires again then, also when it has already fired. The same is
  `snooze_reminder` (`POST /api/v1/reminders/{id}/snooze`) with `until` or `duration`.
- **From a notification.** The **Snooze 1h** and **Tomorrow 9:00** buttons snooze the reminder that sent the
  notification.
- **An item.** **Snooze…** in the item menu, and the snooze swipe on a phone, are different: they move the item's
  **due date** to **Tomorrow 9:00**, **This weekend**, **Next week** or a time you pick, and add no reminder. Offset
  reminders follow the new due time.
- The API also has `snooze_item` (`POST /api/v1/items/{id}/snooze`): it snoozes the item's most recently fired
  reminder, or adds a one-off reminder when none has fired. Notification buttons use it when the notification has
  no reminder of its own.

## Channels

A reminder lists the channels it uses: `web_push`, `telegram` and `pulse`. An empty list means all three.

| Channel | What it does | Set-up |
|---|---|---|
| Web push | A system notification in each browser or installed app you enabled, with **Done** and **Snooze 1h** buttons where the system shows buttons. | [pwa-ios.md](pwa-ios.md) |
| Telegram | A message from your bot with **Done**, **Snooze 1h**, **Tomorrow 9:00** and, when it applies, **Add to calendar** buttons. | [telegram.md](telegram.md) |
| Pulse | Sends nothing to you. It marks the reminder for automations that listen to the `orbit.reminder.fired.v1` event, which is published for every fired reminder when Pulse is enabled. | [pulse.md](pulse.md) |

![The Notifications settings: switches for the Web push, Telegram and Pulse channels, the web push device list and the Telegram section](../../site/public/screenshots/notification-settings.png "Settings → Notifications on the offline demo, where no channel is set up")

**Settings → Notifications** has one switch per channel:

- **Web push** and **Telegram** turn delivery to you on or off, without removing your devices or unlinking your
  chat. Both are on by default.
- **Pulse** only decides whether the reminders you create in the web UI include the `pulse` channel.
- The same screen enables web push on the current device, lists your devices, links a Telegram chat and sends a
  test push.

A notification goes to every device and chat of a channel that is switched on, and only for the channels the server
runs (`push.enabled`, `telegram.enabled`).

## Other notifications

When someone mentions you on an item (`@you`), you get a notification that says who did, with a **Done** button.

A note cannot be done, so its reminder notifications have no **Done** button. A mention of a note has a **Snooze 1h**
button for the item's owner and no button for anyone else.
You do not get one for mentioning yourself.

## Delivery and retries

Notifications are written to an outbox in the same transaction as the reminder firing, then sent by a background
worker.

- A failed send is retried with a growing delay (30 seconds, doubling, at most 1 hour) up to
  `notify.max_attempts` times (8 by default). After that, or after a permanent error, the notification is marked
  dead.
- Delivery is at least once. After a crash between sending and recording, a notification can arrive twice.
- When a push service reports a device as gone, Orbit removes that device. Enable push on it again.
- Sent and dead notifications are kept for `notify.retention` (30 days by default). `list_notifications`
  (`GET /api/v1/notifications`) shows your own.

## Reminders and the calendar

When an item is on a calendar, the event's alarm follows the item's first offset reminder
([calendar.md](calendar.md#what-the-event-looks-like)).

## Reminders at a place

Orbit has no location reminders and does no geofencing. Items can carry a place, and a location-aware assistant
can ask what is near ([mcp.md](mcp.md#location-the-assistant-asks-orbit-answers)).
