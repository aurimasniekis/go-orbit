/** splitAtPosition cuts an expression at a UTF-16 offset reported by /filters/validate, so the offending character can be marked. */
export function splitAtPosition(expr: string, position: number): { before: string; at: string; after: string } {
  const p = Math.max(0, Math.min(position, expr.length))
  const cp = expr.codePointAt(p)
  const len = cp !== undefined && cp > 0xffff ? 2 : 1
  return { before: expr.slice(0, p), at: expr.slice(p, p + len), after: expr.slice(p + len) }
}
