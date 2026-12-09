/** Handle rules from docs/contracts/people.md: 1-48 of a-z 0-9 _ . -, starting and ending with a letter, digit or _. */
export const HANDLE_MAX = 48
const RESERVED = new Set(['me'])
const CHARS = /^[a-z0-9_.-]+$/
const EDGE = /^[a-z0-9_]$/

/** normalizeHandle drops a leading @ and lower-cases, as the server does. */
export function normalizeHandle(raw: string): string {
  return raw.trim().replace(/^@+/, '').toLowerCase()
}

/** validateHandle returns a user-facing problem, or undefined when the handle is fine. `taken` holds the other people's handles. */
export function validateHandle(raw: string, taken: Iterable<string> = []): string | undefined {
  const h = normalizeHandle(raw)
  if (!h) return 'Enter a handle, such as home-bot'
  if (h.length > HANDLE_MAX) return `Use at most ${HANDLE_MAX} characters`
  if (!CHARS.test(h)) return 'Use lower-case letters, digits and _ . - only'
  if (!EDGE.test(h[0]!) || !EDGE.test(h[h.length - 1]!)) return 'Start and end with a letter, digit or _'
  if (RESERVED.has(h)) return `“${h}” is reserved`
  for (const t of taken) if (normalizeHandle(t) === h) return `@${h} is already taken`
  return undefined
}
