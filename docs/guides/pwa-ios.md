# Orbit on an iPhone

Orbit has no App Store app. The web UI is a progressive web app (PWA): added to the Home Screen it opens full
screen, receives push notifications and keeps working without a connection, within the limits below.

<div align="center">
<img src="../../site/public/screenshots/phone-today.png" alt="The Today list in a phone-sized window: item cards with chips, a Capture anything bar and a tab bar with Today, Inbox, Views, Search and More" title="Today at 390 px wide" width="260">
<img src="../../site/public/screenshots/phone-aisle.png" alt="The Groceries aisle layout in a phone-sized window: a progress bar, groups for Produce, Bakery and Dairy, and quantity pills" title="The grocery aisle layout at 390 px wide" width="260">
</div>

These pictures are a 390 px wide desktop browser window on the demo data, not an iPhone.

## What the server needs

| Requirement | Why |
|---|---|
| A public **HTTPS** address, set as `http.public_url` | iOS installs and runs service workers on HTTPS only. Push needs it. |
| `push.enabled: true` (the default) | Web push delivery. |
| `push.subject`, or an HTTPS `http.public_url` | The contact that push services require. Empty uses the public URL. |
| The secrets key backed up | The push key pair is generated on first start and sealed with `secrets.key`. If it is lost, every device must enable push again. |

No Apple developer account, certificate or app id is involved. Apple's push service accepts standard web push.

## 1. Add to Home Screen

1. Open your Orbit address in **Safari** and sign in.
2. Tap the **Share** button.
3. Choose **Add to Home Screen**, then **Add**.
4. Open Orbit from the Home Screen icon.

The installed app keeps its own storage, so you may have to sign in again there.

Settings → Notifications in Orbit shows these steps on an iPhone until the app is installed. On Android and desktop
Chrome or Edge the same screen offers an **Install** button instead.

### If the installed app looks the wrong height

On iOS 26 and later the installed app should fill the screen from launch, with the top bar under the status bar. If the
bottom bar floats above an empty band or a blur band covers the top, remove the icon, add it again from Safari, and
open Orbit with `?debug=viewport` (for example `https://orbit.example.com/?debug=viewport`). A readout at the
bottom of the screen shows the viewport heights and safe-area insets; send a screenshot of it when reporting the problem.

## 2. Enable push

Web push needs iOS 16.4 or later, and iOS delivers it to the **installed app only**, never to a Safari tab.

1. Open Orbit **from the Home Screen**.
2. Go to **More → Settings → Notifications**.
3. Under **Web push**, tap **Enable on this device** and allow notifications when iOS asks.
4. The device appears under **Your devices**. Send yourself a test from the same screen.

What the Web push card can say:

| Message | Meaning |
|---|---|
| Add Orbit to your Home Screen first | You are in Safari. Install the app and open it from the Home Screen. |
| Not set up on this device | Ready. Tap **Enable on this device**. |
| Notifications are blocked for Orbit | Open the iPhone Settings app → Notifications → Orbit and turn on Allow Notifications. |
| Allowed, but not connected | Permission is granted but the server has no subscription for this device. Enable again. |
| This device receives notifications | Done. |
| Web push is off on this server | `push.enabled` is false. |
| This browser cannot receive web push | No service worker or Push API here. |

Notes:

- Subscribing needs a signed-in browser session. An API token cannot subscribe a device.
- A user can have up to 20 devices. Remove one under **Your devices**.
- When a push service reports a subscription as gone, Orbit deletes it. Enable push again on that device.
- Turn the channel off for yourself, without removing devices, with the **Web push** switch in the same screen.

### What a notification does

- A reminder notification shows the item title and "Due …" or "Starts …".
- Tapping it opens the item.
- Where the system shows action buttons: **Done** completes the item and **Snooze 1h** snoozes the reminder. The
  action runs with your browser session.
- The app icon badge shows the number of your open tasks due before tomorrow (notes are not counted).

Reminders can also go to Telegram, which has buttons everywhere ([telegram.md](telegram.md)).

## Offline

### What works without a connection

- **Opening the app.** The app shell is cached by the service worker.
- **Reading.** The last-seen item lists, views and label keys are stored on the device and shown at start. Item
  thumbnails seen before are cached (up to 400 images or 40 MB).
- **Changing items.** These changes are queued on the device and shown at once:
  - creating an item in the composer;
  - completing, reopening and triaging an item;
  - snoozing;
  - simple edits: title, notes, task or note, status, labels, tags, dates, place, visibility, order.

A counter with **Retry now** shows how many changes are waiting.

### How the queue replays

Queued changes are sent in the order you made them when one of these happens: the device reports it is online, the
app starts, the app returns to the foreground, or you tap **Retry now**. Chrome and Edge also replay in the
background through Background Sync. **Safari has no Background Sync**, so on an iPhone the queue replays only while
the app is open.

Creates carry an idempotency key, so a create that was sent but whose answer was lost does not produce a second
item.

| Server answer on replay | Result |
|---|---|
| Success | Applied and removed from the queue. |
| No connection, or a 5xx, 408, 425 or 429 | Kept. Replay stops and is tried again later. Order is preserved. |
| 401 (signed out) | Kept. It is sent after you sign in again as the same user. |
| 412 (the item changed on the server meanwhile) or another 4xx | Dropped, with a notice that names the item. |

### Limits

- **Attachments are not queued.** An item created offline is saved without its files. Add them when you are online.
- **Only the changes listed above are queued.** Reminders, views, label keys, people, calendar promotion and
  settings need a connection.
- **Offline data is what you last saw.** A view you never opened on this device is empty offline. Stored lists
  older than 7 days are dropped.
- **Full-size attachments are not cached**, only thumbnails.
- **A conflicting edit loses.** If the same item changed on the server while you were offline, your queued edit is
  dropped with a notice rather than overwriting the newer version. Your later queued edits of that item are dropped
  with it.
- **Stored data is per user and per device.** Signing out, or another user signing in, clears it.
- **Live updates stop.** The list refreshes when the connection returns.

For a shopping trip with poor signal: open the grocery view once while online, then check items off in the shop.
The check-offs sync when the phone is online and the app is open.

## Updates

The app does not update itself in the middle of your work. When a new version has been downloaded, Orbit offers to
reload.

