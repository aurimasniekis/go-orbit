# Putting items on your calendar

Any item with a time (`start_at` or `due_at`) can be promoted to an event in your own calendar. Orbit then keeps
that event in step with the item: renaming the item, moving its times, changing its place or notes, completing it
and deleting it all update or delete the event. Sync is one way. Orbit never reads changes made in the calendar,
and the next change to the item overwrites them.

Connect an account once under Settings → Calendar, then use "Add to calendar" on an item, `promote-item`
(`POST /api/v1/items/{id}/calendar`), or the `promote_item` MCP tool. A Telegram reminder also offers an
**Add to calendar** button when you have an account with a default calendar ([telegram.md](telegram.md)). Shapes,
states and rules are in [`../contracts/calendar.md`](../contracts/calendar.md).

![Settings, Calendar: no account connected, an Add CalDAV account button, a Google Calendar card that says it is not set up on this server, and a How it works list](../../site/public/screenshots/calendar-settings.png "Settings → Calendar on the offline demo, before an account is connected")

## CalDAV (iCloud, Fastmail, Nextcloud, Radicale, …)

CalDAV needs no server configuration. Each user adds their own account with a server URL, a user name and an
**app password**. Do not use your main password: every provider below issues separate passwords for apps, which
you can revoke on their own. Orbit encrypts the password at rest and never shows it again.

| Provider  | Server URL                                         | User name            | App password |
|-----------|----------------------------------------------------|----------------------|--------------|
| iCloud    | `https://caldav.icloud.com`                         | your Apple Account e-mail | account.apple.com → Sign-In and Security → App-Specific Passwords |
| Fastmail  | `https://caldav.fastmail.com`                       | your full Fastmail address | Settings → Privacy & Security → Manage app passwords → New app password, with CalDAV access |
| Nextcloud | `https://cloud.example.com/remote.php/dav`          | your Nextcloud user name | Personal settings → Security → Devices & sessions → Create new app password |
| Radicale  | `https://radicale.example.com/`                     | your Radicale user   | Radicale has no app passwords; use the user's password or give Orbit its own user |

Orbit finds your calendars on its own. It looks for `/.well-known/caldav`, then your principal, then your calendar
home. It offers every calendar you can write events to; task lists and read-only calendars are left out. The first
one becomes the account's default, and you can change it later.

**A server on your home network.** Orbit refuses to connect to private, loopback and link-local addresses unless the
operator allows the range, so that it cannot be used to probe your network. For a Nextcloud on `192.168.1.20`:

```yaml
calendar:
  allowed_cidrs: ["192.168.1.0/24"]
```

Cloud metadata addresses (`169.254.169.254` and similar) stay blocked whatever is listed.

**Where the password goes.** Orbit sends the password only to the scheme, host and port of the server URL you
entered. An upgrade from http to https on the same host is allowed. If the server redirects to another origin, or
its discovery answers point to one, Orbit stops and reports the address instead of sending the password there:
enter that address as the server URL if you trust it. A plain `http://` server URL is accepted only for a
local-network host (a private or loopback address, `localhost`, a single-label name, or a name ending in `.local`,
`.lan`, `.home.arpa` or `.internal`).

**When the password stops working.** If the server answers 401, the account shows "needs reconnecting" and Orbit
stops sending to it. Changes still queue up. Enter a new app password on the account (`update-calendar-account`)
and the queued changes are written straight away.

## Google Calendar

Google needs an OAuth client, which the operator creates once per Orbit instance.

1. In the Google Cloud console, create a project (or pick one) and enable the **Google Calendar API**
   (APIs & Services → Library).
2. Set up the **OAuth consent screen** (Google Auth Platform → Branding / Audience):
   - Choose user type *External*. Use *Internal* only for a Workspace organisation.
   - Add the scopes `https://www.googleapis.com/auth/calendar.events` and
     `https://www.googleapis.com/auth/calendar.calendarlist.readonly`. Orbit asks for nothing else: it can write
     events and list your calendars, but not change calendar settings or sharing.
   - While the app is in *Testing*, add each person who will connect as a test user. Google expires refresh tokens
     of apps in testing after 7 days, so the account then needs reconnecting. Publish the app to avoid that. These
     are sensitive scopes, so publishing may need Google's verification; a personal instance can stay unverified
     and click through the warning.
3. Create the client (Google Auth Platform → Clients → Create client):
   - Application type: *Web application*.
   - **Authorised redirect URI:** `<http.public_url>/api/v1/calendar/google/callback`, for example
     `https://orbit.example.com/api/v1/calendar/google/callback`. It must match `http.public_url` exactly, scheme
     and port included.
4. Give Orbit the client id and secret. The secret is only accepted from the environment or a file, never from
   the YAML file:

   ```yaml
   calendar:
     google:
       client_id: "1234567890-abc.apps.googleusercontent.com"
       client_secret_file: /run/secrets/google_client_secret   # or ORBIT_CALENDAR_GOOGLE_CLIENT_SECRET
   ```

   Restart Orbit. `GET /api/v1/integrations/status` then shows `calendar.google.configured: true`.

Each user then clicks **Connect Google Calendar** under Settings → Calendar, which is
`GET /api/v1/calendar/google/connect`. Google asks for consent and sends the browser back to Orbit. The flow uses
PKCE and a one-time `state` tied to that browser session. Orbit stores the refresh token encrypted and keeps access
tokens in memory only. Connecting the same Google account again reconnects it rather than adding a second one.

- **Revoking access.** Deleting the account in Orbit revokes the token at Google.
- **Revoked at Google.** If you revoke Orbit's access on Google's side (myaccount.google.com → Security →
  Third-party connections), the account shows "needs reconnecting". Connect it again and the queued changes are
  written.

## What the event looks like

- **Title.** The item title. A done item gets a `✓ ` prefix; set `calendar.completed: keep` to leave the title
  alone.
- **Notes.** The item's notes, then a link back to the item in Orbit.
- **Time.**
  - `start_at` to `end_at`.
  - With only `due_at`: `due_at` plus `calendar.default_duration` (1 hour by default).
  - All-day items become all-day events, dated in `locale.timezone`.
- **Location.** The item's place name and address.
- **Alarm.** The item's first offset reminder, such as 15 minutes before. Adding, changing or removing a reminder
  updates the event's alarm.

If you remove an item's times, its calendar link shows an error and the event stays where it was. Add a time back to
update it again. To remove an event, use "Remove from calendar" (`unpromote-item`) or delete the item. Deleting moves
the item to the trash and removes its event; restoring the item puts the event back on the same calendar, unless
the account was disconnected meanwhile. Disconnecting an account leaves its events in the calendar.
