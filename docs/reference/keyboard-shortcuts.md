# Keyboard shortcuts

The shortcuts of the web UI, taken from the shortcut registry (`web/src/lib/shortcuts.ts`) and the places that
register with it. Press `?` in the app for the same list, limited to what applies on the current screen.

`⌘` means the Command key on Apple devices and `Ctrl` elsewhere. Keys shown with a space between them are pressed
one after the other, within one second: `g` then `i`.

## General

| Keys | Action | Notes |
|---|---|---|
| `⌘` `K` | Command palette | Works everywhere, also while typing and while a dialog is open. Press again to close. |
| `c` | New item | Opens the composer. |
| `?` | Keyboard shortcuts | Shows the help dialog. |
| `[` | Toggle sidebar | Desktop layout only. |

## Navigation

| Keys | Action |
|---|---|
| `/` | Search. On the search page it focuses the search field. |
| `g` `i` | Go to Inbox |
| `g` `t` | Go to Today |
| `g` `u` | Go to Upcoming |
| `g` `a` | Go to Anytime |
| `g` `s` | Go to Settings |

## Lists and views

On any view page.

| Keys | Action | Notes |
|---|---|---|
| `j` or `↓` | Next item | When the inspector is open, it follows the selection. |
| `k` or `↑` | Previous item | |
| `Enter` | Open item | Opens the selected item in the inspector. |
| `x` | Mark done or reopen | A note has no done state; the key only says so. |
| `e` | Move out of Inbox | Triages the selected item. In the Inbox the selection moves to the next item. |
| `Esc` | Close item | Closes the inspector panel. A menu, select or popover inside it closes first. |
| `Esc` | Close the view editor | When the Edit View panel is open. |

`j`, `k`, `x` and `e` are paused while a card is being dragged.

## Search

| Keys | Action |
|---|---|
| `/` | Focus the search field |
| `j` / `k` | Next / previous result |
| `↓` / `↑` (in the field) | Next / previous result |
| `Enter` (in the field) | Run the search, or open the selected result |
| `Esc` (in the field) | Clear the text |

## Composer

| Keys | Action |
|---|---|
| `⌘` `Enter` | Create the item. `Ctrl` `Enter` also works on Apple devices. |
| `⇧` `⌘` `Enter` | Create and keep the composer open |
| `Tab` | Accept the highlighted suggestion |
| `Enter` | Accept a tag, person or value suggestion. A `key=` suggestion is accepted with `Tab` only. |
| `↓` / `↑`, `Page Down` / `Page Up` | Move through suggestions |
| `Esc` | Close the suggestion list, or the composer when no list is open |

## Command palette

| Keys | Action |
|---|---|
| `↓` / `↑`, `Enter` | Move and run |
| `⌘` `Enter` | With text typed: create an item from it at once ("Capture: …") |
| `Esc` | Close |

Typing two or more characters also lists matching items.

## Board

Each card has a **Move** handle that takes keyboard focus.

| Keys | Action |
|---|---|
| `Space` | Pick up the card |
| Arrow keys | Move it between columns and positions |
| `Space` or `Enter` | Drop it |
| `Esc` | Cancel the move |

Every step is announced to screen readers.

## Table

| Keys | Action |
|---|---|
| `Enter` (in a cell) | Save the cell |
| `Esc` (in a cell) | Discard the edit |
| `←` / `→` (on a column's resize handle) | Narrow or widen the column by 16 px |

## Attachments

| Keys | Action |
|---|---|
| `←` / `→` (lightbox) | Previous / next image |
| `←` / `→` (audio player, on the progress bar) | Seek back / forward by 5 % |

## How shortcuts behave

- **Plain keys are ignored while you type.** `c`, `j`, `x` and the rest do nothing in a text field, in the composer
  or in an editor.
- **Plain keys are ignored while a dialog, sheet or the palette is open.** Shortcuts with `⌘`, `Ctrl` or `Alt` still
  work.
- **Letters and digits are matched by key position**, so they work on non-Latin keyboard layouts. Symbols such as
  `?` and `/` are matched by the character, whatever Shift state the layout needs.
- **A held key does not repeat a shortcut.**
- **A screen can take over a key.** The most recently registered handler for a combination wins, which is how
  `j` and `k` mean "next result" on the search page.
- Phones have no shortcuts. The same actions are in the item menu, swipe gestures and the tab bar.

## For contributors

Register a shortcut with the `useShortcut` hook; never add a `keydown` listener for a global key.

```ts
useShortcut('g i', goInbox, { description: 'Go to Inbox', scope: 'Navigation' })
```

Combinations are lower case, modifiers joined with `+` (`mod+k`, `shift+mod+enter`), chords separated by a space.
`mod` is `⌘` on Apple platforms and `Ctrl` elsewhere. `scope` groups the entry in the help dialog; `hidden` keeps an
alias out of it; `when` adds a per-event condition; `allowInInput` and `allowInOverlay` lift the two rules above.
