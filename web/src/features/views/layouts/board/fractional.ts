/**
 * Fractional order keys for Item.sort_key (lexicographic, ≤ 64 chars). A key
 * between two neighbours is found without touching any other item; when the
 * neighbours have no usable keys (new items start with ""), a column is
 * re-keyed evenly. Digits are base 62 in ASCII order, so the server's plain
 * string comparison agrees with ours. Keys never end in "0", which keeps a
 * gap below every key.
 */

export const DIGITS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz'
export const MAX_KEY = 64

function midpoint(a: string, b: string | null): string {
  if (b !== null && a >= b) throw new Error(`keyBetween: ${a} >= ${b}`)
  if (b !== null) {
    let n = 0
    while ((a[n] ?? '0') === b[n]) n++
    if (n > 0) return b.slice(0, n) + midpoint(a.slice(n), b.slice(n))
  }
  const da = a ? DIGITS.indexOf(a[0]!) : 0
  const db = b !== null ? DIGITS.indexOf(b[0]!) : DIGITS.length
  if (db - da > 1) return DIGITS[Math.round((da + db) / 2)]!
  if (b !== null && b.length > 1) return b.slice(0, 1)
  return DIGITS[da]! + midpoint(a.slice(1), null)
}

/** isKey: a non-empty key made of the digits, not ending in "0". */
export function isKey(k: string | undefined | null): k is string {
  return !!k && k.length <= MAX_KEY && k[k.length - 1] !== '0' && [...k].every((c) => DIGITS.includes(c))
}

/** keyBetween returns a key strictly between a and b (null = open end). */
export function keyBetween(a: string | null, b: string | null): string {
  return midpoint(a ?? '', b)
}

/** evenKeys returns n increasing keys spread over the key space (for re-keying a column). */
export function evenKeys(n: number): string[] {
  if (n <= 0) return []
  let width = 1
  while (DIGITS.length ** width < 4 * (n + 1)) width++
  const space = DIGITS.length ** width
  const out: string[] = []
  for (let i = 0; i < n; i++) {
    let v = Math.floor(((i + 1) * space) / (n + 1))
    let s = ''
    for (let w = 0; w < width; w++) {
      s = DIGITS[v % DIGITS.length]! + s
      v = Math.floor(v / DIGITS.length)
    }
    // Trailing zeros would leave no room below; the spacing (≥ 4) allows +1.
    if (s.endsWith('0')) s = s.slice(0, -1) + '1'
    out.push(s)
  }
  return out
}

/** increasing: every key usable and strictly ascending. */
export function increasing(keys: (string | null | undefined)[]): boolean {
  for (let i = 0; i < keys.length; i++) {
    if (!isKey(keys[i])) return false
    if (i > 0 && !(keys[i - 1]! < keys[i]!)) return false
  }
  return true
}
