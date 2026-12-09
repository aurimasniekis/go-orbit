/**
 * A small reader for the filter language (docs/contracts/core-api.md "Filter
 * language", expr-lang syntax). The server is the authority on what is valid
 * (POST /filters/validate); this parser exists so the Edit View drawer can
 * colour the expression, offer completions and turn common expressions back
 * into builder rows. Anything it does not understand is simply "not
 * representable" in the builder.
 */

export type TokenType = 'ws' | 'str' | 'num' | 'ident' | 'op' | 'punct' | 'error'

export interface Token {
  type: TokenType
  /** Source text of the token. */
  text: string
  /** Decoded value for strings. */
  value?: string
  start: number
  end: number
}

const OPS = ['==', '!=', '<=', '>=', '&&', '||', '<', '>', '!', '+', '-', '*', '/', '%']
const PUNCT = '()[],.'

/** tokenize splits an expression into tokens; it never throws (bad input becomes `error` tokens). */
export function tokenize(src: string): Token[] {
  const out: Token[] = []
  let i = 0
  while (i < src.length) {
    const c = src[i]!
    const start = i
    if (/\s/.test(c)) {
      while (i < src.length && /\s/.test(src[i]!)) i++
      out.push({ type: 'ws', text: src.slice(start, i), start, end: i })
      continue
    }
    if (c === '"' || c === "'" || c === '`') {
      i++
      let value = ''
      let closed = false
      while (i < src.length) {
        const d = src[i]!
        if (d === '\\' && c !== '`' && i + 1 < src.length) {
          const e = src[i + 1]!
          value += e === 'n' ? '\n' : e === 't' ? '\t' : e === 'r' ? '\r' : e
          i += 2
          continue
        }
        if (d === c) {
          closed = true
          i++
          break
        }
        value += d
        i++
      }
      out.push({ type: closed ? 'str' : 'error', text: src.slice(start, i), value, start, end: i })
      continue
    }
    if (/[0-9]/.test(c)) {
      while (i < src.length && /[0-9_]/.test(src[i]!)) i++
      if (src[i] === '.' && /[0-9]/.test(src[i + 1] ?? '')) {
        i++
        while (i < src.length && /[0-9_]/.test(src[i]!)) i++
      }
      out.push({ type: 'num', text: src.slice(start, i), start, end: i })
      continue
    }
    if (/[A-Za-z_$]/.test(c)) {
      while (i < src.length && /[A-Za-z0-9_$]/.test(src[i]!)) i++
      out.push({ type: 'ident', text: src.slice(start, i), start, end: i })
      continue
    }
    const op = OPS.find((o) => src.startsWith(o, i))
    if (op) {
      i += op.length
      out.push({ type: 'op', text: op, start, end: i })
      continue
    }
    if (PUNCT.includes(c)) {
      i++
      out.push({ type: 'punct', text: c, start, end: i })
      continue
    }
    i++
    out.push({ type: 'error', text: c, start, end: i })
  }
  return out
}

// ---- AST ----------------------------------------------------------------------

export type Node =
  | { t: 'ident'; name: string }
  | { t: 'str'; v: string }
  | { t: 'num'; v: number }
  | { t: 'bool'; v: boolean }
  | { t: 'nil' }
  | { t: 'call'; name: string; args: Node[] }
  | { t: 'list'; items: Node[] }
  | { t: 'not'; x: Node }
  | { t: 'and'; items: Node[] }
  | { t: 'or'; items: Node[] }
  | { t: 'bin'; op: BinOp; l: Node; r: Node }

export type BinOp = '==' | '!=' | '<' | '<=' | '>' | '>=' | 'in' | 'contains' | 'startsWith' | 'endsWith' | '+' | '-' | '*' | '/'

export class ParseError extends Error {
  constructor(
    message: string,
    public position: number,
  ) {
    super(message)
  }
}

const COMPARE = new Set(['==', '!=', '<', '<=', '>', '>='])
const WORD_OPS = new Set(['in', 'contains', 'startsWith', 'endsWith'])

/**
 * parse reads an expression into a normalised AST: `and`/`or` chains are
 * flattened, `and`/`or`/`not` words become their symbols, `a not in b` is
 * `!(a in b)`, `x == true` is `x` and `x == false` is `!x`. Throws ParseError.
 */
export function parse(src: string): Node | null {
  const toks = tokenize(src).filter((t) => t.type !== 'ws')
  if (toks.length === 0) return null
  let p = 0
  const peek = () => toks[p]
  const at = (text: string) => peek()?.text === text && peek()?.type !== 'str'
  const fail = (msg: string): never => {
    throw new ParseError(msg, peek()?.start ?? src.length)
  }
  const expect = (text: string) => {
    if (!at(text)) fail(`expected ${text}`)
    p++
  }

  function orExpr(): Node {
    const items = [andExpr()]
    while (at('||') || at('or')) {
      p++
      items.push(andExpr())
    }
    return items.length === 1 ? items[0]! : { t: 'or', items }
  }
  function andExpr(): Node {
    const items = [cmpExpr()]
    while (at('&&') || at('and')) {
      p++
      items.push(cmpExpr())
    }
    return items.length === 1 ? items[0]! : { t: 'and', items }
  }
  function cmpExpr(): Node {
    let l = addExpr()
    for (;;) {
      const tok = peek()
      if (!tok || tok.type === 'str') return l
      if (tok.type === 'op' && COMPARE.has(tok.text)) {
        p++
        l = { t: 'bin', op: tok.text as BinOp, l, r: addExpr() }
        continue
      }
      if (tok.type === 'ident' && WORD_OPS.has(tok.text)) {
        p++
        l = { t: 'bin', op: tok.text as BinOp, l, r: addExpr() }
        continue
      }
      if (tok.type === 'ident' && tok.text === 'not' && toks[p + 1]?.text === 'in') {
        p += 2
        l = { t: 'not', x: { t: 'bin', op: 'in', l, r: addExpr() } }
        continue
      }
      return l
    }
  }
  function addExpr(): Node {
    let l = mulExpr()
    while ((at('+') || at('-')) && peek()?.type === 'op') {
      const op = peek()!.text as BinOp
      p++
      l = { t: 'bin', op, l, r: mulExpr() }
    }
    return l
  }
  function mulExpr(): Node {
    let l = unary()
    while ((at('*') || at('/')) && peek()?.type === 'op') {
      const op = peek()!.text as BinOp
      p++
      l = { t: 'bin', op, l, r: unary() }
    }
    return l
  }
  function unary(): Node {
    if (at('!') || (at('not') && toks[p + 1]?.text !== 'in')) {
      p++
      return { t: 'not', x: unary() }
    }
    if (at('-') && toks[p + 1]?.type === 'num') {
      p++
      const n = primary()
      return n.t === 'num' ? { t: 'num', v: -n.v } : n
    }
    return primary()
  }
  function primary(): Node {
    const tok = peek()
    if (!tok) return fail('unexpected end of the filter')
    if (tok.type === 'str') {
      p++
      return { t: 'str', v: tok.value ?? '' }
    }
    if (tok.type === 'num') {
      p++
      return { t: 'num', v: Number(tok.text.replace(/_/g, '')) }
    }
    if (tok.type === 'punct' && tok.text === '(') {
      p++
      const e = orExpr()
      expect(')')
      return e
    }
    if (tok.type === 'punct' && tok.text === '[') {
      p++
      const items: Node[] = []
      while (!at(']')) {
        items.push(orExpr())
        if (at(',')) p++
        else break
      }
      expect(']')
      return { t: 'list', items }
    }
    if (tok.type === 'ident') {
      p++
      if (tok.text === 'true' || tok.text === 'false') return { t: 'bool', v: tok.text === 'true' }
      if (tok.text === 'nil') return { t: 'nil' }
      if (at('(')) {
        p++
        const args: Node[] = []
        while (!at(')')) {
          args.push(orExpr())
          if (at(',')) p++
          else break
        }
        expect(')')
        return { t: 'call', name: tok.text, args }
      }
      let name = tok.text
      while (at('.') && toks[p + 1]?.type === 'ident') {
        name += '.' + toks[p + 1]!.text
        p += 2
      }
      return { t: 'ident', name }
    }
    return fail(`unexpected ${JSON.stringify(tok.text)}`)
  }

  const root = orExpr()
  if (p < toks.length) fail(`unexpected ${JSON.stringify(toks[p]!.text)}`)
  return normalise(root)
}

/** normalise flattens nested chains and rewrites boolean comparisons; parse already applies it. */
export function normalise(n: Node): Node {
  switch (n.t) {
    case 'and':
    case 'or': {
      const items: Node[] = []
      for (const x of n.items.map(normalise)) {
        if (x.t === n.t) items.push(...x.items)
        else items.push(x)
      }
      return { t: n.t, items }
    }
    case 'not': {
      const x = normalise(n.x)
      return x.t === 'not' ? x.x : { t: 'not', x }
    }
    case 'bin': {
      const l = normalise(n.l)
      const r = normalise(n.r)
      if ((n.op === '==' || n.op === '!=') && r.t === 'bool' && l.t === 'ident') {
        return (n.op === '==') === r.v ? l : { t: 'not', x: l }
      }
      return { t: 'bin', op: n.op, l, r }
    }
    case 'list':
      return { t: 'list', items: n.items.map(normalise) }
    case 'call':
      return { t: 'call', name: n.name, args: n.args.map(normalise) }
    default:
      return n
  }
}

/** sameNode compares two normalised ASTs. */
export function sameNode(a: Node | null, b: Node | null): boolean {
  return JSON.stringify(a) === JSON.stringify(b)
}

/** quote writes a string literal the server reads back verbatim. */
export function quote(s: string): string {
  return JSON.stringify(s)
}

/** tryParse returns the AST, or null with the error. */
export function tryParse(src: string): { ok: true; node: Node | null } | { ok: false; error: ParseError } {
  try {
    return { ok: true, node: parse(src) }
  } catch (e) {
    if (e instanceof ParseError) return { ok: false, error: e }
    throw e
  }
}
