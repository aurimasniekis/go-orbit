# Composer

Writing an item should feel like writing a prompt, not filling a form. Code: `web/src/features/composer/`.

## Surfaces

- **Desktop**: a centred floating card (radius 12, floating shadow, 640 px wide, 12 vh from the top). Opened with
  `c`, the sidebar's *Quick capture*, the palette's *New item*, or *Capture: …* in the palette (Enter opens the
  composer prefilled, `⌘↵` creates straight away).
- **Phone**: a bottom sheet with a grab handle that sits on top of the on-screen keyboard (it follows
  `visualViewport`, so the action row is never hidden). Opened from the capture bar; its attach and mic buttons
  open the system picker in the same tap and the picked files upload into the draft.
- Escape (or a tap outside) closes without asking; the draft stays. Escape first closes an open suggestion list.

## Text

The first line is the title, the rest is Markdown notes. Tokens follow the shared grammar
(`docs/contracts/parse.md`; TypeScript twin in `parse/tokenize.ts`, both run `testdata/parse-vectors.json`):

| Token | Example | Becomes |
|---|---|---|
| Label | `urgency=high`, `place="Trader Joe's"` | `labels.urgency = "high"`; last value of a key wins |
| Tag | `#home` | tag `home` (lower-cased) |
| Mention | `@partner` | mention `partner` |
| URL | `https://…` | stays in the text; shown as a link chip with the hostname |

Labels, tags and mentions are removed from the title (with brackets and punctuation around them); everything in
code spans and fences is ignored. Title, notes, labels, tags and mentions are exactly what `POST /items/capture`
would make of the same text; the composer sends them to `POST /items` so it can add times and attachments.

**Dates** (browser only, chrono-node, day-first English, always forward from now, local timezone): the first date
phrase on the title line that is not inside a token or code, such as `tomorrow 9am`, `fri 14:00`, `in 2 hours`,
`12 nov`. Bare words that are usually not dates (`now`, `sun`, `sat`, `wed`) count only after *on*, *by*, *next*,
*this*, *until*, *before*, *from*. A phrase with no time of day sets an all-day date. It becomes `due_at`;
*from …* and ranges (`fri 14:00-15:00`) become `start_at` (and `end_at`). The phrase stays in the text and the
title. Clicking the date chip switches due/start; removing it dismisses that phrase for this draft, and the next
phrase (if any) takes over.

## Editor

CodeMirror 6 with Markdown highlighting. The title line is 16 px semibold; on touch devices the text is 16 px or
more (iOS zoom). Tokens are marked inline: tags in the location colour, mentions in primary, labels in the
value's own colour when the label key defines it (else mcp), URLs underlined, the active date phrase dotted in
the time colour.

Suggestions: `#` lists tags, `@` lists mentioned handles (`/tags`, `/mentions`), a word that starts a known label
key offers `key=` (Tab accepts; Enter keeps its newline), and after `key=` the key's defined values (display name
and colour) and the values in use. Enter or Tab accepts tags, people and values.

## Chips and attachments

Below the editor, chips mirror what was understood: the date (`Due Tomorrow 9:00`), label values by display name
(`High`, not `urgency=high`; free-text values as `Project home`), people, `#tags`, link hostnames. Removing a chip
removes all of its tokens from the text (and one surrounding space), so the text stays the single source of truth.

Files upload as soon as they are pasted, dropped or picked (image, audio, file; camera and microphone pickers on
phones), with a progress bar, through the raw browser upload `POST /attachments?filename=…`. Images show a
thumbnail, audio a waveform and duration, other files name and size. For audio the browser decodes the file (Web
Audio) and stores `duration_sec` and a 48-bar `waveform` with `PATCH /attachments/{id}`. Removing a finished upload
deletes it. Up to 20 per item. Create waits until uploads finish.

## Create

`⌘↵` / `Ctrl+↵` (or the button) creates; `⇧⌘↵` creates and keeps the composer open for the next item. The composer
clears at once; on success it refreshes item and view queries and toasts *Created “…”* with *Open*; if the server
refuses, the draft comes back with the error. A first line made only of tokens is refused before sending.

## Draft

Text, dismissed date phrases, due/start choices and finished uploads are kept in `localStorage`
(`orbit.composer.draft.v1`) across closing and reloading. Restored uploads the server no longer holds as unlinked
(purged after 24 h) are dropped when the composer opens. A palette prefill replaces the text as an edit, so `⌘Z`
brings the previous draft back.

## Not yet

- Link previews: the server has `preview-link` (`POST /api/v1/links/preview`) and items carry `links`, but the
  composer does not call it yet, so links show as hostname chips.
- Voice recording inside the composer: phones use the system microphone picker.
