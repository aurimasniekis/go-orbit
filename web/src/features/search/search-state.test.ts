import { describe, expect, it } from 'vitest'
import {
  buildFilter,
  effectiveSort,
  DEFAULT_STATE,
  formatLabels,
  hasFilters,
  isSearching,
  listParamsFor,
  paramsFromState,
  parseLabels,
  parseTags,
  sortOptions,
  stateFromParams,
  validateSearchParams,
  type SearchState,
} from './search-state'

const state = (over: Partial<SearchState> = {}): SearchState => ({ ...DEFAULT_STATE, ...over })

describe('buildFilter', () => {
  it('is empty without chips', () => {
    expect(buildFilter(state())).toBe('')
    expect(hasFilters(state({ q: 'x' }))).toBe(false)
  })

  it('writes each chip in the filter language and joins them with &&', () => {
    expect(buildFilter(state({ status: 'done' }))).toBe('status == "done"')
    expect(buildFilter(state({ status: 'open', attachments: true, labels: { urgency: 'high' }, tags: ['plumbing'] }))).toBe(
      '(status != "done" && status != "archived") && has_attachments && labels.urgency == "high" && "plumbing" in tags',
    )
  })

  it('does not parenthesise a lone status filter', () => {
    expect(buildFilter(state({ status: 'open' }))).toBe('status != "done" && status != "archived"')
  })

  it('escapes quotes and backslashes in label values', () => {
    expect(buildFilter(state({ labels: { note: 'say "hi" \\ bye' } }))).toBe('labels.note == "say \\"hi\\" \\\\ bye"')
  })
})

describe('list parameters', () => {
  it('sends the query, the filter, the sort and a page size', () => {
    expect(listParamsFor(state({ q: '  faucet ', status: 'open' }))).toEqual({
      q: 'faucet',
      filter: 'status != "done" && status != "archived"',
      sort: 'relevance:desc',
      limit: 25,
    })
    // Relevance needs a query: chips alone list the most recently updated first.
    expect(listParamsFor(state({ status: 'open' })).sort).toBe('updated_at:desc')
    expect(listParamsFor(state({ q: 'x', sort: 'updated' })).sort).toBe('updated_at:desc')
    expect(listParamsFor(state({ sort: 'due' })).sort).toBe('due_at:asc')
    expect(listParamsFor(state()).q).toBeUndefined()
  })

  it('searches only when there is a query or a chip', () => {
    expect(isSearching(state())).toBe(false)
    expect(isSearching(state({ q: ' ' }))).toBe(false)
    expect(isSearching(state({ q: 'a' }))).toBe(true)
    expect(isSearching(state({ tags: ['x'] }))).toBe(true)
  })
})

describe('URL state', () => {
  it('round-trips through the URL parameters, leaving defaults out', () => {
    const s = state({ q: 'oat milk', status: 'open', attachments: true, labels: { project: 'home', note: 'a,b=c' }, tags: ['groceries', 'x-y'], sort: 'title' })
    const params = paramsFromState(s)
    expect(stateFromParams(validateSearchParams(params as Record<string, unknown>))).toEqual(s)
    expect(paramsFromState(DEFAULT_STATE)).toEqual({ q: undefined, status: undefined, att: undefined, labels: undefined, tags: undefined, sort: undefined })
  })

  it('drops malformed values and keeps a valid item id', () => {
    const p = validateSearchParams({ q: 42, status: 'weird', sort: 'best', item: 'itm_01ABC', att: 'nope', labels: 'Bad Key=x,ok=1', tags: 'Fine,not fine!' })
    expect(p).toEqual({ q: '42', item: 'itm_01ABC', labels: 'Bad Key=x,ok=1', tags: 'Fine,not fine!' })
    const s = stateFromParams(p)
    expect(s.labels).toEqual({ ok: '1' })
    expect(s.tags).toEqual(['fine'])
    expect(s.status).toBe('all')
    expect(s.sort).toBe('relevance')
    expect(validateSearchParams({ sort: 'updated' }).sort).toBe('updated')
  })

  it('offers Relevance only with a query', () => {
    expect(sortOptions({ q: 'milk' }).map((o) => o.value)).toEqual(['relevance', 'updated', 'created', 'due', 'title'])
    expect(sortOptions({ q: ' ' }).map((o) => o.value)).toEqual(['updated', 'created', 'due', 'title'])
    expect(effectiveSort({ q: '', sort: 'relevance' })).toBe('updated')
    expect(effectiveSort({ q: 'a', sort: 'relevance' })).toBe('relevance')
  })

  it('parses and formats label pairs and tags', () => {
    expect(formatLabels({})).toBeUndefined()
    expect(parseLabels('urgency=high,project=ho%2Cme')).toEqual({ urgency: 'high', project: 'ho,me' })
    expect(parseLabels('=x,novalue=,%E0=1')).toEqual({})
    expect(parseTags('a,A,b-c,,x y')).toEqual(['a', 'b-c'])
  })
})
