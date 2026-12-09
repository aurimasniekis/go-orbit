import type { ListParams } from '../items/api'
import { validateItemSearch, type ItemSearch } from '../items/inspector-route'

/**
 * The search page keeps its state in the URL (`/search?q=faucet&status=open`)
 * so a search can be linked, and Back restores it. This file turns the URL's
 * search parameters into a SearchState and a SearchState into the items-list
 * parameters (docs/contracts/core-api.md "list-items").
 */

export type StatusFilter = 'open' | 'done' | 'all'
/**
 * Relevance (best match first, title matches weigh more) is the default and
 * needs a query; without one the results are the most recently updated.
 */
export type SortKey = 'relevance' | 'updated' | 'created' | 'due' | 'title'

export const SORTS: { value: SortKey; label: string; param: string }[] = [
  { value: 'relevance', label: 'Relevance', param: 'relevance:desc' },
  { value: 'updated', label: 'Recently updated', param: 'updated_at:desc' },
  { value: 'created', label: 'Newest', param: 'created_at:desc' },
  { value: 'due', label: 'Due date', param: 'due_at:asc' },
  { value: 'title', label: 'Title', param: 'title:asc' },
]

export interface SearchState {
  q: string
  status: StatusFilter
  attachments: boolean
  /** label key → value; one value per key. */
  labels: Record<string, string>
  tags: string[]
  sort: SortKey
}

export const DEFAULT_STATE: SearchState = { q: '', status: 'all', attachments: false, labels: {}, tags: [], sort: 'relevance' }

/** The route's search parameters as they sit in the URL (all optional, defaults omitted). */
export interface SearchRouteParams extends ItemSearch {
  q?: string
  status?: 'open' | 'done'
  att?: true
  /** "key=value" pairs, each part percent-encoded, joined by commas. */
  labels?: string
  tags?: string
  sort?: Exclude<SortKey, 'relevance'>
}

const KEY_RE = /^[a-z][a-z0-9_]{0,31}$/
const TAG_RE = /^[a-z0-9][a-z0-9_-]{0,47}$/

function text(v: unknown): string {
  return typeof v === 'string' ? v : typeof v === 'number' ? String(v) : ''
}

/** validateSearchParams is the route's validateSearch: unknown or malformed values are dropped. */
export function validateSearchParams(raw: Record<string, unknown>): SearchRouteParams {
  const out: SearchRouteParams = { ...validateItemSearch(raw) }
  const q = text(raw.q).trim().slice(0, 200)
  if (q) out.q = q
  if (raw.status === 'open' || raw.status === 'done') out.status = raw.status
  if (raw.att === true || raw.att === 1 || raw.att === '1' || raw.att === 'true') out.att = true
  const labels = text(raw.labels)
  if (labels) out.labels = labels
  const tags = text(raw.tags)
  if (tags) out.tags = tags
  if (raw.sort === 'updated' || raw.sort === 'created' || raw.sort === 'due' || raw.sort === 'title') out.sort = raw.sort
  return out
}

export function parseLabels(s: string | undefined): Record<string, string> {
  const out: Record<string, string> = {}
  for (const pair of (s ?? '').split(',')) {
    const i = pair.indexOf('=')
    if (i < 1) continue
    let key: string
    let value: string
    try {
      key = decodeURIComponent(pair.slice(0, i))
      value = decodeURIComponent(pair.slice(i + 1))
    } catch {
      continue
    }
    if (KEY_RE.test(key) && value) out[key] = value
  }
  return out
}

export function formatLabels(labels: Record<string, string>): string | undefined {
  const s = Object.entries(labels)
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .join(',')
  return s || undefined
}

export function parseTags(s: string | undefined): string[] {
  return [...new Set((s ?? '').split(',').map((t) => t.trim().toLowerCase()).filter((t) => TAG_RE.test(t)))]
}

/** stateFromParams reads the URL parameters into a SearchState. */
export function stateFromParams(p: SearchRouteParams): SearchState {
  return {
    q: p.q ?? '',
    status: p.status ?? 'all',
    attachments: !!p.att,
    labels: parseLabels(p.labels),
    tags: parseTags(p.tags),
    sort: p.sort ?? 'relevance',
  }
}

/** effectiveSort is the order results come in: relevance needs a query, so without one it is "Recently updated". */
export function effectiveSort(s: Pick<SearchState, 'q' | 'sort'>): SortKey {
  return s.sort === 'relevance' && !s.q.trim() ? 'updated' : s.sort
}

/** sortOptions lists the sort choices; "Relevance" only while there is a query to rank by. */
export function sortOptions(s: Pick<SearchState, 'q'>): typeof SORTS {
  return s.q.trim() ? SORTS : SORTS.filter((x) => x.value !== 'relevance')
}

/** paramsFromState is the inverse: defaults are left out so the URL stays short. */
export function paramsFromState(s: SearchState): Omit<SearchRouteParams, 'item'> {
  return {
    q: s.q.trim() || undefined,
    status: s.status === 'all' ? undefined : s.status,
    att: s.attachments ? true : undefined,
    labels: formatLabels(s.labels),
    tags: s.tags.length ? s.tags.join(',') : undefined,
    sort: s.sort === 'relevance' ? undefined : s.sort,
  }
}

/** quote writes a string literal for the filter language. */
function quote(v: string): string {
  return `"${v.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`
}

/** buildFilter is the filter expression the chips stand for; "" when there are none. */
export function buildFilter(s: SearchState): string {
  const parts: string[] = []
  if (s.status === 'open') parts.push('status != "done" && status != "archived"')
  if (s.status === 'done') parts.push('status == "done"')
  if (s.attachments) parts.push('has_attachments')
  for (const [k, v] of Object.entries(s.labels)) parts.push(`labels.${k} == ${quote(v)}`)
  for (const t of s.tags) parts.push(`${quote(t)} in tags`)
  return parts.map((p) => (parts.length > 1 && p.includes('&&') ? `(${p})` : p)).join(' && ')
}

/** hasFilters: any chip is on (the query itself does not count). */
export function hasFilters(s: SearchState): boolean {
  return s.status !== 'all' || s.attachments || Object.keys(s.labels).length > 0 || s.tags.length > 0
}

/** isSearching: there is something to ask the server (a query or a chip). */
export function isSearching(s: SearchState): boolean {
  return s.q.trim() !== '' || hasFilters(s)
}

export const SEARCH_PAGE_SIZE = 25

/** listParamsFor builds the items-list parameters of a search. */
export function listParamsFor(s: SearchState): ListParams {
  return {
    q: s.q.trim() || undefined,
    filter: buildFilter(s) || undefined,
    sort: SORTS.find((x) => x.value === effectiveSort(s))!.param,
    limit: SEARCH_PAGE_SIZE,
  }
}
