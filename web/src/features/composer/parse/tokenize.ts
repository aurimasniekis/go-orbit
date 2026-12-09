/**
 * Capture token grammar (docs/contracts/parse.md), the browser twin of
 * internal/parse/parse.go. Both run testdata/parse-vectors.json; keep the two
 * in step line by line rather than "improving" one of them.
 *
 * The scanner works on code points (Go runes) and reports offsets in UTF-16
 * code units, so `text.slice(token.start, token.end) === token.text`.
 */

export type TokenKind = 'label' | 'tag' | 'mention' | 'url'

export interface TextToken {
  kind: TokenKind
  /** Start offset in UTF-16 code units. */
  start: number
  /** End offset (exclusive) in UTF-16 code units. */
  end: number
  /** The token as written. */
  text: string
  /** Label key (labels only). */
  key?: string
  /** Label value, normalised tag or handle, or the URL. */
  value: string
}

export interface ParseResult {
  title: string
  body_md: string
  labels: Record<string, string>
  tags: string[]
  mentions: string[]
  urls: string[]
  tokens: TextToken[]
}

/** A range of UTF-16 offsets, end exclusive. */
export interface Range {
  from: number
  to: number
}

export const MAX_KEY_LEN = 32
export const MAX_VALUE_LEN = 200
export const MAX_TAG_LEN = 48
export const MAX_MENTION_LEN = 48

const NL = 0x0a
const BACKTICK = 0x60
const TILDE = 0x7e
const QUOTE = 0x22
const EQ = 0x3d

/** isSpace is the grammar's whitespace: the JavaScript \s set. */
export function isSpace(r: number): boolean {
  return (
    (r >= 0x09 && r <= 0x0d) ||
    r === 0x20 ||
    r === 0xa0 ||
    r === 0x1680 ||
    (r >= 0x2000 && r <= 0x200a) ||
    r === 0x2028 ||
    r === 0x2029 ||
    r === 0x202f ||
    r === 0x205f ||
    r === 0x3000 ||
    r === 0xfeff
  )
}

const cp = (s: string) => s.codePointAt(0)!
const OPENERS = new Set([...'([{<"\''].map(cp))
const CLOSERS = new Set([...'.,;:!?)]}>"\''].map(cp))
const URL_STOP = new Set([...'<>"'].map(cp))
const URL_TRIM = new Set([...'.,;:!?\'"*_~'].map(cp))
const URL_PAIRS = new Map<number, number>([
  [cp(')'), cp('(')],
  [cp(']'), cp('[')],
  [cp('}'), cp('{')],
])
const MENTION_INNER = new Set([...'_.-'].map(cp))

export const isOpener = (r: number) => OPENERS.has(r)
export const isCloser = (r: number) => CLOSERS.has(r)
const isLower = (r: number) => r >= 0x61 && r <= 0x7a
const isDigit = (r: number) => r >= 0x30 && r <= 0x39
const isAlnum = (r: number) => isLower(r) || isDigit(r) || (r >= 0x41 && r <= 0x5a)

interface Span {
  from: number
  to: number
} // code point indexes, to exclusive

function spanAt(spans: Span[], i: number): Span | undefined {
  for (const sp of spans) if (i >= sp.from && i < sp.to) return sp
  return undefined
}

function str(rs: number[], from: number, to: number): string {
  let s = ''
  for (let i = from; i < to; i++) s += String.fromCodePoint(rs[i]!)
  return s
}

function trimSpace(rs: number[]): number[] {
  let a = 0
  let b = rs.length
  while (a < b && isSpace(rs[a]!)) a++
  while (b > a && isSpace(rs[b - 1]!)) b--
  return rs.slice(a, b)
}

/**
 * Go's strings.EqualFold against an ASCII prefix. Simple case folding maps
 * U+017F (long s) to "s" and U+212A (Kelvin) to "k"; only "s" occurs in the
 * URL schemes, so that is the one non-ASCII fold to mirror.
 */
function foldEq(r: number, want: number): boolean {
  if (r === want) return true
  const lower = r >= 0x41 && r <= 0x5a ? r + 0x20 : r
  if (lower === want) return true
  return want === 0x73 && r === 0x17f
}

function hasPrefixFold(rs: number[], i: number, p: string): boolean {
  if (i + p.length > rs.length) return false
  for (let k = 0; k < p.length; k++) if (!foldEq(rs[i + k]!, p.charCodeAt(k))) return false
  return true
}

interface Found {
  token: Omit<TextToken, 'start' | 'end' | 'text'>
  end: number
}

class Scanner {
  rs: number[]
  off: number[]
  code: Span[]

  constructor(text: string) {
    this.rs = []
    for (const ch of text) this.rs.push(ch.codePointAt(0)!)
    this.off = new Array<number>(this.rs.length + 1)
    this.off[0] = 0
    for (let i = 0; i < this.rs.length; i++) this.off[i + 1] = this.off[i]! + (this.rs[i]! > 0xffff ? 2 : 1)
    this.code = codeRanges(this.rs)
  }

  inCode(i: number) {
    return spanAt(this.code, i)
  }

  terminated(e: number): boolean {
    const rs = this.rs
    while (e < rs.length && isCloser(rs[e]!)) e++
    return e === rs.length || isSpace(rs[e]!)
  }

  boundary(i: number): boolean {
    return i === 0 || isSpace(this.rs[i - 1]!) || isOpener(this.rs[i - 1]!)
  }

  codeBefore(i: number): number {
    let end = this.rs.length
    for (const c of this.code) if (c.from >= i && c.from < end) end = c.from
    return end
  }

  tokens(): { toks: TextToken[]; spans: Span[] } {
    const toks: TextToken[] = []
    const spans: Span[] = []
    const tries = [this.url, this.label, this.tag, this.mention]
    for (let i = 0; i < this.rs.length; ) {
      const c = this.inCode(i)
      if (c) {
        i = c.to
        continue
      }
      if (!this.boundary(i)) {
        i++
        continue
      }
      const limit = this.codeBefore(i)
      let found: Found | null = null
      for (const t of tries) {
        found = t.call(this, i, limit)
        if (found) break
      }
      if (!found) {
        i++
        continue
      }
      const end = found.end
      const tok: TextToken = { kind: found.token.kind, start: this.off[i]!, end: this.off[end]!, text: str(this.rs, i, end), value: found.token.value }
      if (found.token.key !== undefined) tok.key = found.token.key
      toks.push(tok)
      // URLs stay in the title; the other kinds are removed from it.
      if (tok.kind !== 'url') spans.push({ from: i, to: end })
      i = end
    }
    return { toks, spans }
  }

  url(i: number, limit: number): Found | null {
    const rs = this.rs
    let j: number
    if (hasPrefixFold(rs, i, 'https://')) j = i + 8
    else if (hasPrefixFold(rs, i, 'http://')) j = i + 7
    else return null
    const hostStart = j
    while (j < limit && !isSpace(rs[j]!) && !URL_STOP.has(rs[j]!)) j++
    // Trim trailing punctuation and unbalanced closing brackets.
    while (j > hostStart) {
      const last = rs[j - 1]!
      if (URL_TRIM.has(last)) {
        j--
        continue
      }
      const pair = URL_PAIRS.get(last)
      if (pair !== undefined) {
        let open = 0
        let close = 0
        for (let k = i; k < j; k++) {
          if (rs[k] === pair) open++
          else if (rs[k] === last) close++
        }
        if (open < close) {
          j--
          continue
        }
      }
      break
    }
    if (j === hostStart || rs[hostStart] === cp('/') || rs[hostStart] === cp('?') || rs[hostStart] === cp('#')) return null
    return { token: { kind: 'url', value: str(rs, i, j) }, end: j }
  }

  label(i: number, limit: number): Found | null {
    const rs = this.rs
    if (!isLower(rs[i]!)) return null
    let j = i
    while (j < limit && (isLower(rs[j]!) || isDigit(rs[j]!) || rs[j] === 0x5f)) j++
    if (j - i > MAX_KEY_LEN || j >= limit || rs[j] !== EQ) return null
    const key = str(rs, i, j)
    const v = j + 1
    if (v >= limit || isSpace(rs[v]!) || rs[v] === EQ) return null
    let value: number[]
    let end: number
    if (rs[v] === QUOTE) {
      let k = v + 1
      while (k < limit && rs[k] !== QUOTE && rs[k] !== NL) k++
      if (k >= limit || rs[k] !== QUOTE) return null
      value = rs.slice(v + 1, k)
      end = k + 1
    } else {
      let k = v
      while (k < limit && !isSpace(rs[k]!)) k++
      while (k > v && isCloser(rs[k - 1]!)) k--
      value = rs.slice(v, k)
      end = k
    }
    const val = trimSpace(value)
    if (val.length === 0 || val.length > MAX_VALUE_LEN || !this.terminated(end)) return null
    return { token: { kind: 'label', key, value: str(val, 0, val.length) }, end }
  }

  tag(i: number, limit: number): Found | null {
    const rs = this.rs
    if (rs[i] !== cp('#') || i + 1 >= limit || !isAlnum(rs[i + 1]!)) return null
    let j = i + 1
    while (j < limit && (isAlnum(rs[j]!) || rs[j] === 0x5f || rs[j] === 0x2d)) j++
    if (j - i - 1 > MAX_TAG_LEN || !this.terminated(j)) return null
    return { token: { kind: 'tag', value: str(rs, i + 1, j).toLowerCase() }, end: j }
  }

  mention(i: number, limit: number): Found | null {
    const rs = this.rs
    if (rs[i] !== cp('@') || i + 1 >= limit) return null
    const first = rs[i + 1]!
    if (!isAlnum(first) && first !== 0x5f) return null
    let j = i + 1
    while (j < limit && (isAlnum(rs[j]!) || MENTION_INNER.has(rs[j]!))) j++
    while (j > i + 1 && (rs[j - 1] === 0x2e || rs[j - 1] === 0x2d)) j--
    if (j - i - 1 > MAX_MENTION_LEN || !this.terminated(j)) return null
    return { token: { kind: 'mention', value: str(rs, i + 1, j).toLowerCase() }, end: j }
  }
}

/** codeRanges finds fenced code blocks and inline code spans (code point indexes). */
function codeRanges(rs: number[]): Span[] {
  const out: Span[] = []
  const lines: Span[] = [] // to excludes the newline
  let start = 0
  for (let i = 0; i < rs.length; i++) {
    if (rs[i] === NL) {
      lines.push({ from: start, to: i })
      start = i + 1
    }
  }
  lines.push({ from: start, to: rs.length })
  const fence = (l: Span): { ch: number; n: number; rest: number[] } => {
    let i = l.from
    while (i < l.to && i - l.from < 3 && rs[i] === 0x20) i++
    if (i >= l.to || (rs[i] !== BACKTICK && rs[i] !== TILDE)) return { ch: 0, n: 0, rest: [] }
    const ch = rs[i]!
    let j = i
    while (j < l.to && rs[j] === ch) j++
    if (j - i < 3) return { ch: 0, n: 0, rest: [] }
    return { ch, n: j - i, rest: rs.slice(j, l.to) }
  }
  const fences: Span[] = []
  for (let li = 0; li < lines.length; li++) {
    const f = fence(lines[li]!)
    if (f.n === 0 || (f.ch === BACKTICK && f.rest.includes(BACKTICK))) continue
    let end = rs.length
    let closedAt = lines.length - 1
    for (let lj = li + 1; lj < lines.length; lj++) {
      const g = fence(lines[lj]!)
      if (g.ch === f.ch && g.n >= f.n && trimSpace(g.rest).length === 0) {
        end = lines[lj]!.to
        closedAt = lj
        break
      }
    }
    fences.push({ from: lines[li]!.from, to: end })
    li = closedAt
  }
  out.push(...fences)
  const runAt = (i: number) => {
    let j = i
    while (j < rs.length && rs[j] === BACKTICK) j++
    return j - i
  }
  for (let i = 0; i < rs.length; ) {
    const f = spanAt(fences, i)
    if (f) {
      i = f.to
      continue
    }
    if (rs[i] !== BACKTICK) {
      i++
      continue
    }
    const n = runAt(i)
    let closed = false
    for (let j = i + n; j < rs.length; ) {
      if (spanAt(fences, j)) break
      if (rs[j] !== BACKTICK) {
        j++
        continue
      }
      const m = runAt(j)
      if (m === n) {
        out.push({ from: i, to: j + m })
        i = j + m
        closed = true
        break
      }
      j += m
    }
    if (!closed) i += n
  }
  return out
}

/** collapse replaces whitespace runs with one space and trims. */
function collapse(rs: number[]): string {
  let out = ''
  let space = false
  for (const r of rs) {
    if (isSpace(r)) {
      space = true
      continue
    }
    if (space && out.length > 0) out += ' '
    space = false
    out += String.fromCodePoint(r)
  }
  return out
}

/** cleanBody drops leading blank lines and trailing whitespace; the rest is kept verbatim. */
function cleanBody(rs: number[]): string {
  let end = rs.length
  while (end > 0 && isSpace(rs[end - 1]!)) end--
  rs = rs.slice(0, end)
  for (;;) {
    let nl = -1
    for (let i = 0; i < rs.length; i++) {
      if (rs[i] === NL) {
        nl = i
        break
      }
      if (!isSpace(rs[i]!)) break
    }
    if (nl < 0) break
    rs = rs.slice(nl + 1)
  }
  return str(rs, 0, rs.length)
}

/** parse extracts tokens and splits the text into a cleaned title and body. */
export function parse(text: string): ParseResult {
  const s = new Scanner(text)
  const { toks, spans } = s.tokens()
  const res: ParseResult = { title: '', body_md: '', labels: {}, tags: [], mentions: [], urls: [], tokens: toks }
  const seen = new Set<string>()
  const add = (list: string[], kind: string, v: string) => {
    const k = kind + '\x00' + v
    if (!seen.has(k)) {
      seen.add(k)
      list.push(v)
    }
  }
  for (const t of toks) {
    if (t.kind === 'label') res.labels[t.key!] = t.value
    else if (t.kind === 'tag') add(res.tags, t.kind, t.value)
    else if (t.kind === 'mention') add(res.mentions, t.kind, t.value)
    else add(res.urls, t.kind, t.value)
  }

  const rs = s.rs
  let lineEnd = rs.length
  for (let i = 0; i < rs.length; i++) {
    if (rs[i] === NL) {
      lineEnd = i
      break
    }
  }
  // A removed token takes the opening punctuation right before it and the
  // closing punctuation right after it, so "Fix (#urgent)." becomes "Fix".
  const remove: Span[] = []
  for (const sp of spans) {
    if (sp.from >= lineEnd) break
    let from = sp.from
    let to = sp.to
    while (from > 0 && isOpener(rs[from - 1]!)) from--
    while (to < lineEnd && isCloser(rs[to]!)) to++
    remove.push({ from, to })
  }
  const title: number[] = []
  for (let i = 0; i < lineEnd; i++) {
    const sp = spanAt(remove, i)
    if (sp) {
      i = sp.to - 1
      title.push(0x20)
      continue
    }
    title.push(rs[i]!)
  }
  res.title = collapse(title)
  if (lineEnd < rs.length) res.body_md = cleanBody(rs.slice(lineEnd + 1))
  return res
}

/** codeRangesOf returns the fenced blocks and inline code spans of text in UTF-16 offsets. */
export function codeRangesOf(text: string): Range[] {
  const s = new Scanner(text)
  return s.code.map((c) => ({ from: s.off[c.from]!, to: s.off[c.to]! }))
}
