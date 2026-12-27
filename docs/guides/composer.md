# The composer

Writing an item works like writing a prompt. You type one piece of text; Orbit reads the structure out of it.

```text
Fix leaky kitchen faucet tomorrow 9am #plumbing urgency=high @partner
The cold tap drips when fully closed. Washer is probably worn.
https://example.com/tap-repair
```

This creates an item titled "Fix leaky kitchen faucet tomorrow 9am", due tomorrow at 9:00, tagged `plumbing`, with
the label `urgency=high`, mentioning `partner`, with two lines of notes and a link.

Open the composer with `c`, with **Quick capture** in the sidebar, or from the capture bar on a phone. On a desktop
it is a floating card; on a phone it is a bottom sheet that sits above the keyboard.

![The composer card over the Today list: the text Buy stamps tomorrow 10am #errands with the date phrase and the tag highlighted, and chips for Due Tomorrow 10:00 and #errands](../../site/public/screenshots/composer.png "The composer highlights what it understood and shows it as chips")

<div align="center">
<img src="../../site/public/screenshots/phone-composer.png" alt="The composer as a bottom sheet in a phone-sized window, with the same text, chips and a Create button" title="The composer as a bottom sheet (390 px wide browser window)" width="260">
</div>

## Text

- The **first line** is the title.
- **Everything after the first line break** is the notes, in Markdown.
- Tokens can appear anywhere, also in the notes. A `#tag` on line 3 still adds the tag.

## Tokens

The exact grammar, with every edge case, is in [`contracts/parse.md`](../contracts/parse.md). The server and the
browser each implement it and both run the same test vectors (`testdata/parse-vectors.json`).

| Token | Example | Result |
|---|---|---|
| Label | `urgency=high` | The label `urgency` is set to `high`. |
| Label with spaces | `place="Trader Joe's"` | Quote the value. No `"` inside. |
| Tag | `#home` | The tag `home`. Tags are stored in lower case. |
| Mention | `@partner` | Mentions the person or bot with that handle. |
| URL | `https://example.com/x` | Stays in the text. Shown as a link chip. |

Rules worth knowing:

- **Label key**: a lower-case letter, then lower-case letters, digits or `_`, at most 32 characters, directly followed
  by `=`. No space around `=`. `Urgency=high` is not a label, because the key has an upper-case letter.
- **Label value**: up to the next space, 1 to 200 characters, case kept. When a key repeats, the last value wins.
- **Tag**: `#`, then a letter or digit, then letters, digits, `_` or `-`, at most 48 characters. `#` alone and `##x`
  are not tags.
- **Mention**: `@`, then letters, digits, `_`, `.` or `-`. `user@example.com` is not a mention.
- A token starts at the beginning of the text, after a space or after an opening bracket or quote. It may be
  followed by closing punctuation: `(#urgent)` and `#urgent.` are both the tag `urgent`.
- Nothing inside Markdown code is a token: not in `` `inline code` `` and not in fenced blocks.
- Labels, tags and mentions on the first line are **removed from the title**, with the brackets and punctuation
  around them. `Fix (#urgent) faucet urgency=high.` gives the title `Fix faucet`. URLs stay.
- A first line that holds only tokens leaves no title, and the item is refused.

A mention does something: mentioning a person shares the item with them and notifies them, and mentioning a webhook
bot sends the item to it ([webhooks.md](webhooks.md)).

## Dates

Date phrases are read in the **browser composer only**. The server-side capture paths (`capture` over MCP, the API,
Telegram messages, Pulse rules) do not read dates from text; those callers send `due_at`, `start_at` and `end_at`
as structured times.

- The composer reads the **first date phrase on the title line** that is not inside a token or code:
  `tomorrow 9am`, `fri 14:00`, `in 2 hours`, `12 nov`.
- Dates are day-first English, always forward from now, in your local timezone.
- A phrase without a time of day sets an all-day date.
- The phrase becomes the **due** time. `from …` and ranges such as `fri 14:00-15:00` become the **start** (and end).
- Short words that are usually not dates (`now`, `sun`, `sat`, `wed`) count only after `on`, `by`, `next`, `this`,
  `until`, `before` or `from`.
- The phrase stays in the title.
- Click the date chip to switch between due and start. Remove the chip to dismiss that phrase; the next phrase on
  the line, if any, takes over.

## Repeating

`every …` on the title line makes a task repeat: `every 7 days`, `every 2 weeks`, `every month`, `every mon`, and
`after done` to count from the moment you finish, and `until` with a day to end it. It shows as a chip that you can change or remove. See
[repeating.md](repeating.md).

## Chips and suggestions

Below the editor, chips show what was understood: the date, the repeat rule, label values by display name (`High`, not
`urgency=high`), people, tags and link hosts. Removing a chip removes its tokens from the text. The text stays the
single source of truth.

While you type:

- `#` lists tags in use;
- `@` lists people and handles in use;
- a word that starts a known label key offers `key=`;
- after `key=`, the key's defined values and the values in use.

## Attachments

Paste, drop or pick files. Each uploads at once with a progress bar: images show a thumbnail, audio a waveform and
duration, other files a name and size. Up to 20 per item. Create waits for running uploads. On phones the attach and
microphone buttons open the system pickers; there is no in-app voice recorder.

## Task or note

The **Task** / **Note** switch beside **Create** says what the item will be. A note is something to keep, such as a
link, and has no checkmark. The switch starts on the open view's **New items here are** setting
([views.md](views.md#notes)), and an empty composer starts with that view's starting text. A switch you change stays
for the next item when you keep the composer open.

## Keyboard

`⌘` is `Ctrl` on Windows and Linux.

| Key | Action |
|---|---|
| `c` | Open the composer (from anywhere outside a text field). |
| `⌘` `Enter` | Create the item and close. `Ctrl` `Enter` works on every platform. |
| `⇧` `⌘` `Enter` | Create and keep the composer open for the next item. |
| `Tab` | Accept the highlighted suggestion. |
| `Enter` | Accept a tag, person or value suggestion. For a `key=` suggestion Enter keeps its line break; use `Tab`. |
| `↑` `↓` | Move through suggestions. |
| `Esc` | Close the suggestion list if one is open, otherwise close the composer. The draft is kept. |
| `⌘` `Z` | Undo, including a prefill from the command palette. |

In the command palette (`⌘` `K`), typing text offers **Capture: …**. `Enter` opens the composer with the text;
`⌘` `Enter` creates the item straight away. Both put the open view's starting text first.

All shortcuts: [`reference/keyboard-shortcuts.md`](../reference/keyboard-shortcuts.md).

## Draft and offline

- The draft (text, dismissed date and repeat phrases, finished uploads and Task or Note) is kept in the browser across closing and
  reloading. Once you have written something it stays a task or a note as shown, also when you reopen it in another
  view. Text that replaces the draft, such as from a view's **+ Add** or **Capture: …**, follows the open view again.
- Without a connection, creating an item saves it to the offline queue and shows it in the list as waiting. It is
  created when the connection returns, without its attachments. See [pwa-ios.md](pwa-ios.md#offline).

## The same grammar elsewhere

| Where | Tokens | Dates from text |
|---|---|---|
| Web composer | yes | yes |
| `capture` (MCP) and `POST /api/v1/items/capture` | yes | no |
| A message to the Telegram bot | yes | no |
| `parse_text` / `POST /api/v1/items/parse` | preview only, nothing is saved | no |

Items from the composer are triaged at once. Items from the other paths land in the Inbox.
