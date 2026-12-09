# Telegram

Orbit can run a Telegram bot. The bot does three things:

- sends your reminders and mentions as messages with buttons;
- turns any message you send it into an Inbox item, with photos, voice notes and files attached;
- links a private chat to your Orbit account with a one-time code.

One bot serves the whole instance. Each user links their own chat. The contract is in
[`contracts/notifications.md`](../contracts/notifications.md#telegram).

**Status.** The bot is tested against a fake Bot API only. It has not been run with a real bot token yet.

## 1. Create the bot with BotFather

1. In Telegram, open a chat with [@BotFather](https://t.me/BotFather).
2. Send `/newbot`. Give it a name (for example "My Orbit") and a username that ends in `bot`.
3. BotFather answers with the **bot token**. Treat it like a password.

Optional, also in BotFather: `/setuserpic` for an avatar, `/setdescription` for the text shown before the first
message. The bot only works in private chats, so it needs no group settings.

## 2. Configure Orbit

The token is a secret. It is accepted from the environment or a file, never from the YAML file.

```yaml
telegram:
  enabled: true
  bot_token_file: /run/secrets/telegram_bot_token   # or set ORBIT_TELEGRAM_BOT_TOKEN
  mode: polling
```

Restart Orbit. `GET /api/v1/telegram/status` (or the `get_telegram_status` tool) then answers `configured: true`
with the mode and the bot username, and Settings → Notifications offers to link a chat.

| Key | Default | Meaning |
|---|---|---|
| `telegram.enabled` | `false` | Run the bot. |
| `telegram.bot_token` / `telegram.bot_token_file` | | The BotFather token. Required when enabled. |
| `telegram.mode` | `polling` | `polling` or `webhook`. |
| `telegram.webhook_secret` / `telegram.webhook_secret_file` | | Required in webhook mode. 1 to 256 characters from `A-Z a-z 0-9 _ -`. |
| `telegram.poll_timeout` | `25s` | Long-poll timeout in polling mode, at most 50s. |
| `telegram.api_base_url` | `https://api.telegram.org` | Bot API base URL. |

## Polling or webhook

| | `polling` (default) | `webhook` |
|---|---|---|
| How updates arrive | Orbit asks Telegram (`getUpdates`, long polling). | Telegram POSTs to `<http.public_url>/api/v1/telegram/webhook`. |
| Needs | Outbound access to `api.telegram.org`. | A public **https** `http.public_url` and `telegram.webhook_secret`. |
| Works behind NAT or on a home server | Yes. | Only when the address is reachable from the internet. |
| Setup | None. Orbit clears any webhook first. | Orbit registers the webhook at start. |

Use polling unless you have a reason not to. It needs no inbound access and no extra secret.

For webhook mode:

```yaml
http:
  public_url: "https://orbit.example.com"
telegram:
  enabled: true
  bot_token_file: /run/secrets/telegram_bot_token
  mode: webhook
  webhook_secret_file: /run/secrets/telegram_webhook_secret
```

Telegram sends the secret in the `X-Telegram-Bot-Api-Secret-Token` header of every call. Orbit compares it in
constant time and answers 401 when it is missing or wrong. Generate one with, for example,
`openssl rand -hex 32`. In polling mode the webhook path answers 404.

Run one Orbit per bot token. Two servers polling the same bot take updates from each other.

## 3. Link your chat

1. In Orbit, open **Settings → Notifications → Telegram** and choose to link. Orbit shows a code, a `/link CODE`
   command and a `t.me` link. It asks for your password or authenticator code first if your sign-in is not recent.
2. Open the link, or send the command to the bot. `/start CODE` works too.
3. The bot confirms, and the chat appears in Orbit.

Rules:

- A code is valid for 10 minutes and works once. Creating a new code voids the previous one.
- Codes are stored as hashes and are not case-sensitive.
- A chat gets 5 link attempts, then one more every 2 minutes.
- Only a signed-in browser session can create a code. API tokens and assistants cannot: a linked chat acts as you.
- Only private chats are served. The bot ignores groups.

To unlink, send `/unlink` to the bot, or remove the chat in Settings → Notifications. `/help` explains the
commands. An unlinked chat that writes to the bot gets a short explanation of how to link.

## Notifications and buttons

When a reminder fires, the bot sends a message with the item title, the time ("Due …" or "Starts …") and, when
`http.public_url` is https, an **Open in Orbit** link. When someone mentions you, the message says who did and
carries a **Done** button.

| Button | Effect |
|---|---|
| **Done** | Completes the item. |
| **Snooze 1h** | The reminder fires again in an hour. |
| **Tomorrow 9:00** | The reminder fires again at 9:00 tomorrow, in `locale.timezone`. |
| **Add to calendar** | Promotes the item to an event in your default calendar ([calendar.md](calendar.md)). |

- **Add to calendar** is shown on reminders only, and only when you have an active calendar account with a default
  calendar, the item has a due or start time and it is not on a calendar yet.
- Every tap is checked again as the linked user: the chat and the Telegram account must still match the link. The
  bot answers the tap and edits the message to show the result.
- A button from an unlinked chat answers "This chat is not linked to Orbit." A stale or foreign button answers
  "This button is no longer valid."

Turn Telegram notifications off for yourself, without unlinking, in Settings → Notifications. A reminder's own
channels also decide: a reminder with channels `["web_push"]` does not go to Telegram.

## Capture by message

Any other message from your linked account becomes an item in your **Inbox** (`source: telegram`, untriaged).

```text
Buy oat milk #groceries aisle=dairy qty=2
```

- The text is read with the capture grammar: `#tag`, `key=value` and `@mention` are extracted. The first line is the
  title, the rest the notes ([composer.md](composer.md#tokens)).
- Dates in the text are **not** read. Set the due time in Orbit, or ask an assistant.
- **Photos** (the largest size), **voice notes**, **audio** and **documents** are downloaded and attached. A caption
  is the item text; without one, the file kind or name is the title.
- An album becomes one item with several attachments.
- A file larger than `storage.max_upload_bytes`, or one that fails to download, is reported in the bot's reply.
- Each message is captured once, even when Telegram delivers it again.

## Troubleshooting

| Symptom | Check |
|---|---|
| Status says `configured: false` | `telegram.enabled` is true and the token is set. `orbit config check` reports a missing token. |
| The bot does not answer | Polling: the server can reach `api.telegram.org`. Webhook: the public URL is https and reachable, and the secret matches. Look for `telegram.*` lines in the log. |
| "Too many link attempts from this chat" | Wait the stated minutes, then use a fresh code. |
| Buttons say the chat is not linked | The chat was unlinked. Link it again. |
| No notification arrives | The chat is linked, Telegram is on in Settings → Notifications, and the reminder's channels include `telegram`. `list_notifications` shows each delivery with its state and last error. |
| The bot was blocked | Sending fails permanently for that chat. Unblock the bot in Telegram. |

The bot token is never logged, stored in the database or returned by the API. Transport errors are reported without
the request URL, because the URL contains the token.
