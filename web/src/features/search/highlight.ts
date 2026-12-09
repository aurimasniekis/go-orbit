/**
 * Highlighting for search results. The server matches every word of the query
 * as a prefix of a word, ignoring case and accents (docs/contracts/core-api.md
 * "list-items" `q`), so the same rule marks the matches in the title and the
 * body preview: a term matches where a word starts.
 */

export interface Segment {
  text: string
  match: boolean
}

const WORD_CHAR = /[\p{L}\p{N}]/u

/**
 * fold lower-cases and strips accents without changing the length, so an
 * index in the folded text is an index in the original.
 */
export function fold(s: string): string {
  let out = ''
  for (const ch of s) {
    if (ch.length !== 1) {
      out += ch
      continue
    }
    const base = ch.normalize('NFD').replace(/\p{M}/gu, '')
    out += (base || ch).toLowerCase().charAt(0) || ch
  }
  return out
}

/** searchTerms splits a query the way the server does (words, edge punctuation dropped), folded and deduplicated. */
export function searchTerms(q: string): string[] {
  const seen = new Set<string>()
  for (const raw of q.split(/\s+/)) {
    const w = raw.replace(/^["*^():{}[\]\-+]+|["*^():{}[\]\-+]+$/g, '')
    for (const part of w.split(/[^\p{L}\p{N}]+/u)) {
      const t = fold(part)
      if (t) seen.add(t)
    }
  }
  return [...seen]
}

/** matchRanges finds [start, end) ranges where a term starts a word, merged and sorted. */
export function matchRanges(text: string, terms: readonly string[]): [number, number][] {
  if (!text || terms.length === 0) return []
  const folded = fold(text)
  const ranges: [number, number][] = []
  for (const t of terms) {
    let from = 0
    for (;;) {
      const i = folded.indexOf(t, from)
      if (i < 0) break
      from = i + 1
      if (i > 0 && WORD_CHAR.test(text.charAt(i - 1))) continue
      ranges.push([i, i + t.length])
    }
  }
  ranges.sort((a, b) => a[0] - b[0] || a[1] - b[1])
  const merged: [number, number][] = []
  for (const r of ranges) {
    const last = merged[merged.length - 1]
    if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1])
    else merged.push([r[0], r[1]])
  }
  return merged
}

/** splitHighlight cuts text into plain and matched segments; the segments join back into the text. */
export function splitHighlight(text: string, terms: readonly string[]): Segment[] {
  const ranges = matchRanges(text, terms)
  if (ranges.length === 0) return text ? [{ text, match: false }] : []
  const out: Segment[] = []
  let pos = 0
  for (const [a, b] of ranges) {
    if (a > pos) out.push({ text: text.slice(pos, a), match: false })
    out.push({ text: text.slice(a, b), match: true })
    pos = b
  }
  if (pos < text.length) out.push({ text: text.slice(pos), match: false })
  return out
}

/**
 * snippet shortens text to about `max` characters and, when the first match
 * would fall past the first `lead` characters (off the visible line), starts a
 * little before it ("…the washer kit is under the sink…"). Text without a
 * match, or with an early one, keeps its start.
 */
export function snippet(text: string, terms: readonly string[], max = 140, lead = 56): string {
  if (text.length <= max) return text
  const first = matchRanges(text, terms)[0]
  if (!first || first[1] <= lead) return text.slice(0, max - 1).trimEnd() + '…'
  let start = Math.max(0, first[0] - 24)
  const space = text.indexOf(' ', start)
  if (space >= 0 && space < first[0]) start = space + 1
  const end = start + max
  return (start > 0 ? '…' : '') + text.slice(start, end).trimEnd() + (end < text.length ? '…' : '')
}
