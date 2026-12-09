import * as React from 'react'
import { keepPreviousData, useInfiniteQuery } from '@tanstack/react-query'
import { useNavigate, useSearch } from '@tanstack/react-router'
import { History, Search as SearchIcon, SearchX, TextSearch, X } from 'lucide-react'
import { PageContainer, PageHeader } from '@/components/shell/PageHeader'
import { Button } from '@/components/ui/button'
import { EmptyState, ErrorState, Skeleton, Spinner } from '@/components/ui/feedback'
import { Kbd } from '@/components/ui/kbd'
import { useInspectorParam } from '@/features/items/inspector-route'
import { ItemInspector, useInspectorMode } from '@/features/items/inspector/Inspector'
import { usePendingDeletes, useItemActions } from '@/features/items/mutations'
import { flattenPages, itemListQuery, useLabelKeys } from '@/features/items/queries'
import type { Item } from '@/lib/api/types'
import { ItemRow } from '@/features/views/layouts/list/ItemRow'
import { useIsMobile } from '@/lib/platform'
import { overlayDepth } from '@/lib/overlay-stack'
import { isTypingTarget, useShortcut } from '@/lib/shortcuts'
import { cn } from '@/lib/utils'
import { searchTerms } from './highlight'
import { clearRecent, loadRecent, pushRecent, removeRecent } from './recent'
import { ClearFiltersButton, SearchFilters } from './SearchFilters'
import {
  DEFAULT_STATE,
  hasFilters,
  isSearching,
  listParamsFor,
  paramsFromState,
  stateFromParams,
  type SearchRouteParams,
  type SearchState,
} from './search-state'

/** DEBOUNCE_MS is how long typing pauses before the query is sent. */
export const DEBOUNCE_MS = 250

/** Search results show every chip a row can carry (no view decides here). */
const RESULT_FIELDS = { labels: true, tags: true, source: true, attachments: true } as const

/**
 * SearchPage: a large field, debounced full-text search over the items list
 * (`q`), filter chips, sort, recent searches and the item inspector. The
 * state lives in the URL. Enter opens the first (or the selected) result,
 * ↑ ↓ move the selection, `/` focuses the field from anywhere.
 */
export function SearchPage() {
  const raw = useSearch({ strict: false }) as SearchRouteParams
  const state = React.useMemo(() => stateFromParams(raw), [raw.q, raw.status, raw.att, raw.labels, raw.tags, raw.sort]) // eslint-disable-line react-hooks/exhaustive-deps -- the individual fields are the identity
  const navigate = useNavigate()
  const inspector = useInspectorParam()
  const inspectorMode = useInspectorMode()
  const mobile = useIsMobile()
  const labelKeys = useLabelKeys()
  const actions = useItemActions()
  const pendingDeletes = usePendingDeletes()
  const inputRef = React.useRef<HTMLInputElement>(null)
  const [now] = React.useState(() => new Date())

  const update = React.useCallback(
    (patch: Partial<SearchState>) => {
      void navigate({
        to: '.',
        replace: true,
        resetScroll: false,
        // The item parameter (inspector) is kept; defaults are dropped from the URL.
        search: ((prev: SearchRouteParams) => ({ ...prev, ...paramsFromState({ ...stateFromParams(prev), ...patch }) })) as never,
      })
    },
    [navigate],
  )

  // The field holds what is typed; the URL holds what was sent after the pause.
  const [text, setText] = React.useState(state.q)
  const sent = React.useRef(new Set([state.q]))
  React.useEffect(() => {
    if (sent.current.has(state.q)) return
    sent.current.add(state.q)
    setText(state.q)
  }, [state.q])
  React.useEffect(() => {
    const q = text.trim()
    if (q === state.q) return
    const t = setTimeout(() => {
      sent.current.add(q)
      update({ q })
    }, DEBOUNCE_MS)
    return () => clearTimeout(t)
  }, [text, state.q, update])

  const [recent, setRecent] = React.useState(loadRecent)
  const searching = isSearching(state)
  const params = React.useMemo(() => listParamsFor(state), [state])
  const query = useInfiniteQuery({ ...itemListQuery(params), enabled: searching, placeholderData: keepPreviousData })
  const terms = React.useMemo(() => searchTerms(state.q), [state.q])
  const serverItems = React.useMemo(() => flattenPages(query.data?.pages), [query.data])
  const items = React.useMemo(() => (pendingDeletes.size ? serverItems.filter((i) => !pendingDeletes.has(i.id)) : serverItems), [serverItems, pendingDeletes])
  // Rows are memoised; they open by id through a stable callback that reads the latest list.
  const itemsRef = React.useRef(items)
  React.useEffect(() => {
    itemsRef.current = items
  }, [items])

  // Selection: the inspector's item, else what the arrows chose, else the first result
  // (Enter opens it; phones have no Enter to point at, so nothing is marked there until opened).
  const [selectedId, setSelectedId] = React.useState<string | undefined>(inspector.itemId)
  React.useEffect(() => {
    if (inspector.itemId) setSelectedId(inspector.itemId)
  }, [inspector.itemId])
  const activeId = items.some((i) => i.id === selectedId) ? selectedId : items[0]?.id
  const settled = !query.isFetching && !query.isPlaceholderData

  const open = React.useCallback(
    (item: Item) => {
      if (state.q) setRecent(pushRecent(state.q))
      setSelectedId(item.id)
      inspector.open(item.id)
    },
    [inspector, state.q],
  )
  const openById = React.useCallback((id: string) => {
    const item = itemsRef.current.find((i) => i.id === id)
    if (item) open(item)
  }, [open])
  const move = (delta: number) => {
    if (items.length === 0) return
    const i = items.findIndex((x) => x.id === activeId)
    const next = items[Math.max(0, Math.min(items.length - 1, (i < 0 ? 0 : i) + delta))]!
    setSelectedId(next.id)
    document.getElementById(`result-${next.id}`)?.scrollIntoView({ block: 'nearest' })
    if (inspector.itemId) inspector.open(next.id)
  }

  // Enter before the pause ended sends the query now and opens the first result when it arrives.
  const [openFirstFor, setOpenFirstFor] = React.useState<string | null>(null)
  React.useEffect(() => {
    if (openFirstFor === null || state.q !== openFirstFor || !settled) return
    setOpenFirstFor(null)
    if (items[0]) open(items[0])
  }, [openFirstFor, state.q, settled, items, open])

  const submit = () => {
    const q = text.trim()
    if (q) setRecent(pushRecent(q))
    if (q !== state.q) {
      sent.current.add(q)
      update({ q })
      if (q) setOpenFirstFor(q)
      return
    }
    const target = items.find((i) => i.id === activeId)
    if (target) open(target)
  }

  useShortcut('j', () => move(1), { description: 'Next result', scope: 'List' })
  useShortcut('k', () => move(-1), { description: 'Previous result', scope: 'List' })

  // "/" focuses the field, also when the shell's own "/" (go to Search) is already satisfied.
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey || e.isComposing || isTypingTarget(e.target) || overlayDepth() > 0) return
      e.preventDefault()
      inputRef.current?.focus()
      inputRef.current?.select()
    }
    document.addEventListener('keydown', onKey, true)
    return () => document.removeEventListener('keydown', onKey, true)
  }, [])
  // On a desktop, arriving at Search puts the cursor in the field (a phone would raise the keyboard unasked).
  React.useEffect(() => {
    if (!window.matchMedia('(pointer: coarse)').matches) inputRef.current?.focus()
  }, [])

  const runRecent = (q: string) => {
    sent.current.add(q)
    setText(q)
    setRecent(pushRecent(q))
    update({ q })
    inputRef.current?.focus()
  }
  const clearFilters = () => update({ status: DEFAULT_STATE.status, attachments: false, labels: {}, tags: [] })
  const pushed = !!inspector.itemId && inspectorMode === 'push'

  let body: React.ReactNode
  if (!searching) {
    body = (
      <RecentOrIntro
        recent={recent}
        onRun={runRecent}
        onRemove={(q) => setRecent(removeRecent(q))}
        onClear={() => setRecent(clearRecent())}
      />
    )
  } else if (query.isPending) body = <ResultsSkeleton />
  else if (query.isError && items.length === 0) body = <ErrorState title="Search failed" error={query.error} onRetry={() => void query.refetch()} />
  else if (items.length === 0 && settled)
    body = (
      <EmptyState
        icon={SearchX}
        title={state.q ? `Nothing matches “${state.q}”.` : 'No items match these filters.'}
        description={state.q ? 'Each word has to match the start of a word, so try fewer words or drop a filter.' : 'Try dropping a filter.'}
        action={hasFilters(state) ? <ClearFiltersButton onClick={clearFilters} /> : undefined}
      />
    )
  else
    body = (
      <div id="search-results" data-item-list="" role="region" aria-label="Search results" className={cn('transition-opacity', query.isPlaceholderData && 'opacity-60')}>
        {items.map((item) => (
          <div key={item.id} className="pb-1.5">
            <ItemRow
              item={item}
              rowId={`result-${item.id}`}
              selected={item.id === (mobile ? selectedId : activeId)}
              labelKeys={labelKeys.byKey}
              fields={RESULT_FIELDS}
              groupBy=""
              highlight={terms}
              actions={actions}
              onOpen={openById}
              onSelect={setSelectedId}
              onToggleDone={(i) => void actions.toggleDone(i)}
              mobile={mobile}
              now={now}
            />
          </div>
        ))}
        {query.hasNextPage && (
          <div className="flex justify-center pt-3 pb-2">
            <Button variant="secondary" size="lg" disabled={query.isFetchingNextPage} onClick={() => void query.fetchNextPage()}>
              {query.isFetchingNextPage ? <Spinner label="Loading more results" /> : null} Show more
            </Button>
          </div>
        )}
      </div>
    )

  const status = !searching ? '' : query.isPending || (query.isFetching && items.length === 0) ? 'Searching…' : `${items.length}${query.hasNextPage ? '+' : ''} ${items.length === 1 && !query.hasNextPage ? 'result' : 'results'}`

  return (
    <div className={cn('transition-[margin] duration-200 ease-orbit', pushed && 'mr-[400px]')}>
      <PageContainer>
        <PageHeader title="Search" icon={SearchIcon} />
        <div className="flex flex-col gap-3">
          <div className="relative">
            <SearchIcon className="pointer-events-none absolute top-1/2 left-3.5 size-[18px] -translate-y-1/2 text-muted" strokeWidth={1.75} aria-hidden="true" />
            <input
              ref={inputRef}
              id="search-q"
              type="search"
              aria-label="Search items"
              aria-describedby="search-status"
              aria-keyshortcuts="/"
              enterKeyHint="search"
              autoComplete="off"
              autoCapitalize="off"
              spellCheck={false}
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing) return
                if (e.key === 'Enter') {
                  e.preventDefault()
                  submit()
                } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                  e.preventDefault()
                  move(e.key === 'ArrowDown' ? 1 : -1)
                } else if (e.key === 'Escape' && text) {
                  e.preventDefault()
                  setText('')
                }
              }}
              placeholder="Search everything you have captured…"
              className="h-12 w-full rounded-lg border border-default bg-surface pr-24 pl-11 text-[15px] text-primary transition-[border-color,box-shadow] placeholder:text-muted focus-visible:border-accent focus-visible:ring-[3px] focus-visible:ring-accent/25 focus-visible:outline-none pointer-coarse:h-13 pointer-coarse:text-base [&::-webkit-search-cancel-button]:hidden"
            />
            <div className="absolute top-1/2 right-2 flex -translate-y-1/2 items-center gap-1">
              {text ? (
                <button
                  type="button"
                  aria-label="Clear search"
                  onClick={() => {
                    setText('')
                    inputRef.current?.focus()
                  }}
                  className="flex size-8 items-center justify-center rounded-md text-muted transition-colors hover:bg-surface-hover hover:text-primary pointer-coarse:size-11"
                >
                  <X className="size-4" strokeWidth={1.75} aria-hidden="true" />
                </button>
              ) : (
                <Kbd aria-hidden="true" className="mr-1.5 max-md:hidden">
                  /
                </Kbd>
              )}
            </div>
          </div>
          <SearchFilters state={state} onChange={update} labelKeys={labelKeys.list} labelKeyMap={labelKeys.byKey} />
        </div>
        <p id="search-status" role="status" className="mt-4 mb-2 min-h-4 text-meta text-muted">
          {status}
        </p>
        {body}
      </PageContainer>
      {inspector.itemId && <ItemInspector key={inspector.itemId} itemId={inspector.itemId} onClose={inspector.close} />}
    </div>
  )
}

function RecentOrIntro({ recent, onRun, onRemove, onClear }: { recent: string[]; onRun: (q: string) => void; onRemove: (q: string) => void; onClear: () => void }) {
  if (recent.length === 0)
    return <EmptyState icon={TextSearch} title="Find anything you have captured." description="Search titles and notes, then narrow by status, label or tag." />
  return (
    <section aria-labelledby="recent-h" className="mt-2">
      <div className="mb-1 flex items-center justify-between">
        <h2 id="recent-h" className="text-section text-primary">
          Recent searches
        </h2>
        <Button variant="ghost" size="sm" onClick={onClear} className="-mr-2 pointer-coarse:h-11">
          Clear
        </Button>
      </div>
      <ul>
        {recent.map((q) => (
          <li key={q} className="flex items-center rounded-md hover:bg-surface-hover">
            <button type="button" onClick={() => onRun(q)} className="flex h-10 min-w-0 flex-1 items-center gap-2.5 px-2 text-left text-[14px] text-secondary hover:text-primary pointer-coarse:h-12">
              <History className="size-4 shrink-0 text-muted" strokeWidth={1.75} aria-hidden="true" />
              <span className="truncate">{q}</span>
            </button>
            <button
              type="button"
              aria-label={`Remove “${q}” from recent searches`}
              onClick={() => onRemove(q)}
              className="flex size-9 shrink-0 items-center justify-center rounded-md text-faint transition-colors hover:text-primary pointer-coarse:size-12"
            >
              <X className="size-4" strokeWidth={1.75} aria-hidden="true" />
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}

function ResultsSkeleton() {
  return (
    <div className="flex flex-col gap-1.5" aria-busy="true" aria-label="Searching">
      {[0, 1, 2, 3].map((i) => (
        <div key={i} className="flex items-start gap-3 rounded-lg border border-subtle bg-surface px-3 py-3">
          <Skeleton className="size-5 rounded-full" />
          <div className="flex-1">
            <Skeleton className="h-4 w-1/2" />
            <Skeleton className="mt-2 h-3 w-3/4" />
          </div>
        </div>
      ))}
    </div>
  )
}
