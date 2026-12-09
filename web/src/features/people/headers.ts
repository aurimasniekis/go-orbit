/**
 * Static headers are write-only: the API returns only their names. The patch
 * operation replaces the whole set, so an untouched set is left out of the
 * request, and a changed set needs every value typed again.
 */
export interface HeaderRow {
  id: string
  name: string
  value: string
}

export type HeadersMode = 'keep' | 'replace'

const TOKEN = /^[A-Za-z0-9!#$%&'*+.^_`|~-]+$/
let seq = 0
export const newHeaderRow = (name = ''): HeaderRow => ({ id: `h${++seq}`, name, value: '' })

/** rowsFromNames starts a replacement from the names that are already set; their values must be entered again. */
export function rowsFromNames(names: string[]): HeaderRow[] {
  return names.map((n) => newHeaderRow(n))
}

const blank = (r: HeaderRow) => !r.name.trim() && !r.value

export interface HeaderRowError {
  name?: string
  value?: string
}

/** headerErrors checks every non-blank row; the result is keyed by row id. */
export function headerErrors(rows: HeaderRow[]): Record<string, HeaderRowError> {
  const out: Record<string, HeaderRowError> = {}
  const seen = new Set<string>()
  for (const r of rows) {
    if (blank(r)) continue
    const e: HeaderRowError = {}
    const name = r.name.trim()
    if (!name) e.name = 'Enter a header name'
    else if (!TOKEN.test(name)) e.name = 'Use letters, digits and - only'
    else if (seen.has(name.toLowerCase())) e.name = 'Already listed'
    else if (/^orbit-/i.test(name)) e.name = 'Orbit-* headers are reserved'
    if (name) seen.add(name.toLowerCase())
    if (!r.value) e.value = 'Enter a value'
    if (e.name || e.value) out[r.id] = e
  }
  return out
}

/** buildHeaders turns rows into the request map, skipping blank rows. */
export function buildHeaders(rows: HeaderRow[]): Record<string, string> {
  const out: Record<string, string> = {}
  for (const r of rows) if (!blank(r)) out[r.name.trim()] = r.value
  return out
}

/** headersPatch is the `headers` field of an update: undefined keeps the stored set, `{}` removes all. */
export function headersPatch(mode: HeadersMode, rows: HeaderRow[]): Record<string, string> | undefined {
  return mode === 'keep' ? undefined : buildHeaders(rows)
}
