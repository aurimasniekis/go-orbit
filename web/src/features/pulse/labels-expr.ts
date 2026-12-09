/**
 * The `labels` field of a rule is one expression yielding a map. The editor
 * shows it as key → expression rows; these helpers turn rows into a map
 * literal and back, and remember where each row landed in the text so a
 * server error position can be put on the right row (positions are UTF-16
 * code units, which is what JavaScript string offsets are).
 */

export interface LabelRow {
  id: string
  key: string
  expr: string
}

export interface LabelSpan {
  rowId: string
  keyFrom: number
  keyTo: number
  exprFrom: number
  exprTo: number
}

export interface ComposedLabels {
  text: string
  spans: LabelSpan[]
}

let seq = 0
export const newRowId = () => `lr${++seq}`

/** composeLabels writes rows as `{"key": expr, …}`. */
export function composeLabels(rows: LabelRow[]): ComposedLabels {
  let text = '{'
  const spans: LabelSpan[] = []
  rows.forEach((r, i) => {
    if (i) text += ', '
    const keyFrom = text.length
    text += JSON.stringify(r.key)
    const keyTo = text.length
    text += ': '
    const exprFrom = text.length
    text += r.expr
    spans.push({ rowId: r.id, keyFrom, keyTo, exprFrom, exprTo: text.length })
  })
  return { text: text + '}', spans }
}

export type LabelPlace = { rowId: string; part: 'key' } | { rowId: string; part: 'expr'; offset: number } | { part: 'group' }

/**
 * placeInLabels finds the row a position in the composed text belongs to. A
 * position on a separator or the closing brace belongs to the row before it
 * (an expression cut short is reported where the next character would be).
 */
export function placeInLabels(c: ComposedLabels, position: number): LabelPlace {
  for (let i = 0; i < c.spans.length; i++) {
    const s = c.spans[i]!
    if (position >= s.keyFrom && position < s.keyTo) return { rowId: s.rowId, part: 'key' }
    const next = c.spans[i + 1]
    const end = next ? next.keyFrom : c.text.length + 1
    if (position >= s.keyTo && position < end) return { rowId: s.rowId, part: 'expr', offset: Math.max(0, Math.min(position, s.exprTo) - s.exprFrom) }
  }
  return { part: 'group' }
}

/**
 * parseLabels reads a map literal with constant keys back into rows. It
 * returns null for anything else (a computed map such as `payload.labels`),
 * which the editor then keeps as one expression.
 */
export function parseLabels(src: string, makeId: () => string = newRowId): LabelRow[] | null {
  let i = 0
  const n = src.length
  const ws = () => {
    while (i < n && /\s/.test(src[i]!)) i++
  }
  ws()
  if (src[i] !== '{') return null
  i++
  const rows: LabelRow[] = []
  for (;;) {
    ws()
    if (src[i] === '}') {
      i++
      break
    }
    const key = readKey()
    if (key === null) return null
    ws()
    if (src[i] !== ':') return null
    i++
    const from = i
    const end = scanValue()
    if (end < 0) return null
    const expr = src.slice(from, end).trim()
    if (!expr) return null
    rows.push({ id: makeId(), key, expr })
    i = end
    if (src[i] === ',') {
      i++
      continue
    }
    if (src[i] === '}') {
      i++
      break
    }
    return null
  }
  ws()
  return i === n ? rows : null

  function readKey(): string | null {
    const q = src[i]
    if (q === '"' || q === "'") {
      const start = i
      i++
      while (i < n && src[i] !== q) i += src[i] === '\\' ? 2 : 1
      if (i >= n) return null
      i++
      const raw = src.slice(start, i)
      try {
        return JSON.parse(q === '"' ? raw : `"${raw.slice(1, -1).replace(/\\'/g, "'").replace(/"/g, '\\"')}"`) as string
      } catch {
        return null
      }
    }
    const m = /^[A-Za-z_][A-Za-z0-9_]*/.exec(src.slice(i))
    if (!m) return null
    i += m[0].length
    return m[0]
  }

  /** scanValue returns the index of the top-level `,` or `}` that ends the value at i, or -1. */
  function scanValue(): number {
    let depth = 0
    let j = i
    while (j < n) {
      const c = src[j]!
      if (c === '"' || c === "'" || c === '`') {
        j++
        while (j < n && src[j] !== c) j += src[j] === '\\' && c !== '`' ? 2 : 1
        if (j >= n) return -1
        j++
        continue
      }
      if (c === '(' || c === '[' || c === '{') depth++
      else if (c === ')' || c === ']') depth--
      else if (c === '}') {
        if (depth === 0) return j
        depth--
      } else if (c === ',' && depth === 0) return j
      if (depth < 0) return -1
      j++
    }
    return -1
  }
}
