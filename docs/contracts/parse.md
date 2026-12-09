# Capture token grammar

The composer (web) and `capture-item` / `parse-text` (server, `internal/parse`) read free text with the same
grammar. Both implementations run the shared vectors in `testdata/parse-vectors.json`; a change to the grammar
changes the vectors first.

## Output

`parse-text` returns:

| Field | Meaning |
|---|---|
| `title` | The first line with label, tag and mention tokens removed (see *Title*). |
| `body_md` | Everything after the first newline (see *Body*). |
| `labels` | `key -> value`. When a key repeats, the last value wins. |
| `tags` | Tag values in order of first appearance, lowercase, without duplicates. |
| `mentions` | Handles in order of first appearance, lowercase, without duplicates. |
| `urls` | URLs in order of first appearance, without duplicates. |
| `tokens` | Every token in text order: `{kind, start, end, text, key?, value}`. |

`start` and `end` (exclusive) are offsets in **UTF-16 code units** into the original text, so JavaScript can use
them directly with `String.prototype.slice`. An emoji outside the Basic Multilingual Plane counts 2.

## Definitions

- **Whitespace**: the JavaScript `\s` set: U+0009–U+000D, U+0020, U+00A0, U+1680, U+2000–U+200A, U+2028, U+2029,
  U+202F, U+205F, U+3000, U+FEFF.
- **Opener**: one of `( [ { < " '`.
- **Closer**: one of `. , ; : ! ? ) ] } > " '`.
- **Letter/digit**: ASCII only. `lower` is `a-z`, `alnum` is `a-z A-Z 0-9`.

## Where tokens may appear

1. **Code is skipped.** No token is recognised inside
   - a fenced block: a line starting with up to 3 spaces and then 3 or more `` ` `` or `~` (a backtick fence line
     may not contain another backtick after the fence), up to and including the next line with a fence of the same
     character, at least as long, followed only by whitespace; an unclosed fence runs to the end of the text;
   - an inline code span outside fences: a run of N backticks up to the next run of exactly N backticks. An
     unmatched run is literal text.
   A token never extends into a following code range.
2. **Start boundary.** A token starts at the beginning of the text, after whitespace, or after an opener.
3. **End boundary.** A label, tag or mention must be followed by the end of the text, whitespace, or a run of
   closers that is itself followed by the end of the text or whitespace. `#tag.` and `(#tag)` are tags;
   `#tag/x` and `k="v"x` are not tokens.
4. At each start position the kinds are tried in the order **URL, label, tag, mention**; the first match wins
   and scanning resumes after it. Text that matches nothing advances by one character.

## Token kinds

### URL

`http://` or `https://` (scheme case-insensitive), then characters up to whitespace or one of `< > "`.
Trailing `. , ; : ! ? ' " * _ ~` are dropped, and so is a trailing `)`, `]` or `}` that has no matching opener
inside the URL (repeat until stable). The URL needs at least one character after `//` and may not continue with
`/`, `?` or `#` straight after it. `value` is the URL as written. URLs need no end boundary.

### Label: `key=value`

- `key`: a lowercase letter, then lowercase letters, digits or `_`, at most 32 characters, immediately followed
  by `=`.
- `value`, right after `=` (no space and not another `=`), either
  - quoted: `"` … `"` on the same line (no `"` inside), the quotes not part of the value, or
  - bare: up to the next whitespace, with trailing closers excluded from the token.
- The value is trimmed of whitespace and must be 1–200 characters; otherwise there is no label token.
- `value` is the value as written (case kept); `key` is the key.

### Tag: `#tag`

`#` followed by an alnum, then alnum, `_` or `-`, at most 48 characters after `#`. `value` is lowercase without
`#`. `#` alone, `##x` and `#-x` are not tags.

### Mention: `@handle`

`@` followed by an alnum or `_`, then alnum, `_`, `.` or `-`; trailing `.` and `-` are not part of it; at most 48
characters after `@`. `value` is lowercase without `@`. `user@example.com` is not a mention (no start boundary).

## Title

The first line (up to the first `\n`). Each label, tag and mention token on it is removed together with any
openers immediately before it and any closers immediately after it, replaced by a space. Then whitespace runs
collapse to one space and the result is trimmed. URLs stay. Example: `Fix (#urgent) faucet urgency=high.` gives
`Fix faucet`.

An empty title (the first line held only tokens) makes `capture-item` fail with 422; `parse-text` returns it
empty.

## Body

Everything after the first `\n`, verbatim (tokens are kept), without leading blank lines and trailing whitespace.
Tokens in the body still count: `#tag` on line 3 adds a tag.
