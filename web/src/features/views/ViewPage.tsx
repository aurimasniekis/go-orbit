import * as React from 'react'
import { keepPreviousData, useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import type { LucideIcon } from 'lucide-react'
import { CalendarDays, Ellipsis, GalleryVerticalEnd, GanttChart, Inbox, Kanban, LayoutGrid, Layers, List, Plus, RotateCcw, SearchX, ShoppingBasket, SlidersHorizontal, Sun, Table } from 'lucide-react'
import { Button, IconButton } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { EmptyState, ErrorState, Skeleton } from '@/components/ui/feedback'
import { Segmented } from '@/components/ui/segmented'
import { PageContainer, PageHeader } from '@/components/shell/PageHeader'
import { openComposer, setViewDefaults } from '@/features/composer/composer-store'
import { useInspectorParam } from '@/features/items/inspector-route'
import { ItemInspector, useInspectorMode } from '@/features/items/inspector/Inspector'
import { usePendingDeletes, useItemActions } from '@/features/items/mutations'
import { isNote } from '@/features/items/notes'
import { flattenPages, itemListQuery, useLabelKeys } from '@/features/items/queries'
import type { ListParams } from '@/features/items/api'
import { viewsQuery } from '@/lib/api/queries'
import type { Item, View, ViewLayout } from '@/lib/api/types'
import { resolveStyledIcon } from '@/lib/styled-icon'
import { useShortcut } from '@/lib/shortcuts'
import { cn } from '@/lib/utils'
import { openEditView, updateDraft, usePreviewDraft, useViewEditor } from './editor/editor-store'
import { chipFields, mergeLingering } from './grouping'
import { useCollapsedGroups, useLinger, useNow } from './hooks'
import { resolveLayout } from './layouts'
import { layoutGroups, navItems } from './layouts/layout-groups'
import { mergeOptions, readOptions, type OptionsPatch } from './options'
import { applyQuickFilters } from './quick-filters'
import { QuickFilterBar, useQuickFilterState } from './QuickFilterBar'
import { smartView } from './smart-views'
import { applyTieBreakers } from './sorting'
import { useViews } from './useViews'
import { useViewSettings } from './view-prefs'

const todayFmt = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })

export const LAYOUT_META: { value: ViewLayout; label: string; icon: LucideIcon }[] = [
  { value: 'list', label: 'List', icon: List },
  { value: 'board', label: 'Board', icon: Kanban },
  { value: 'table', label: 'Table', icon: Table },
  { value: 'gallery', label: 'Gallery', icon: GalleryVerticalEnd },
  { value: 'timeline', label: 'Timeline', icon: GanttChart },
  { value: 'aisle', label: 'Aisle', icon: ShoppingBasket },
  { value: 'grid', label: 'Grid', icon: LayoutGrid },
]

const emptyCopy: Record<string, { icon: LucideIcon; title: string; description: string }> = {
  inbox: { icon: Inbox, title: 'Your inbox is clear.', description: 'Things your assistant, Telegram or Pulse capture land here until you sort them.' },
  today: { icon: Sun, title: 'Nothing planned for today.', description: 'Items due or scheduled today show up here.' },
  upcoming: { icon: CalendarDays, title: 'Nothing on the horizon.', description: 'Items with a date in the days ahead show up here.' },
  anytime: { icon: Layers, title: 'No open items without a date.', description: 'Undated ideas, errands and notes collect here.' },
}

/** Smart views keep working (without counts) when /views is unavailable; Upcoming groups by due date. */
const smartGroupBy: Record<string, string> = { upcoming: 'due' }

/** Layouts that use the wide page column (columns, tables, walls of cards). */
const WIDE: ReadonlySet<ViewLayout> = new Set(['board', 'table', 'gallery', 'grid'])

/** dragging: a board card is being dragged (with the keyboard, its keys belong to the drag). */
function dragging(): boolean {
  return !!document.querySelector('[data-dnd-active]')
}

/** isPlainTarget: the key press is not aimed at a control (Enter and arrows belong to focused buttons and menus). */
function isPlainTarget(e: KeyboardEvent): boolean {
  if (dragging()) return false
  const t = e.target as HTMLElement | null
  if (!t || t === document.body || t.id === 'main') return true
  return !!t.closest?.('[data-item-list]') && !t.closest('button, [role="menuitem"], [role="menu"], [role="checkbox"], [role="separator"], [data-sortable-handle]')
}

/**
 * ViewPage renders one view: the four smart views and custom views
 * (/views/$slug). It loads the view's items (all pages: grouping happens in
 * the browser), groups them by `group_by`, owns selection, keyboard
 * shortcuts and the inspector (`?item=`), and hands rendering to the view's
 * layout (layouts/index.ts).
 */
export function ViewPage({ slug }: { slug: string }) {
  const views = useViews()
  const smart = smartView(slug)
  const custom = views.custom.find((v) => v.slug === slug)
  const view: View | undefined = smart ? views.smart.find((v) => v.slug === slug)?.view : custom

  // A slug missing from the list may only mean the list is old (restored
  // offline copy, a view created a moment ago): check once with the server.
  const missing = !smart && !custom && views.status === 'ready'
  const [rechecked, setRechecked] = React.useState<string | null>(null)
  const { refetch, isFetching } = useQuery(viewsQuery)
  React.useEffect(() => {
    if (missing && rechecked !== slug) {
      setRechecked(slug)
      void refetch()
    }
  }, [missing, rechecked, slug, refetch])

  if (!smart && !custom) {
    if (views.status === 'loading' || (missing && (rechecked !== slug || isFetching))) return <ViewSkeleton />
    return (
      <PageContainer>
        <PageHeader title="View not found" />
        <EmptyState
          icon={SearchX}
          title="This view does not exist or was deleted."
          action={
            <Button asChild>
              <Link to="/today">Go to Today</Link>
            </Button>
          }
        />
      </PageContainer>
    )
  }
  return <ViewBody key={slug} slug={slug} view={view} viewParam={custom ? custom.id : slug} />
}

function ViewBody({ slug, view: savedView, viewParam }: { slug: string; view: View | undefined; viewParam: string }) {
  const smart = smartView(slug)
  const now = useNow()
  const settings = useViewSettings(savedView, slug)
  const preview = usePreviewDraft(savedView?.id)
  const editorOpen = useViewEditor((s) => s.open)

  // The page shows the saved view, this device's quick changes, and while the
  // Edit View drawer is open on it, the unsaved draft.
  const view = React.useMemo<View | undefined>(() => {
    if (!settings.view || !preview) return settings.view
    const d = preview.draft
    return { ...settings.view, name: d.name || settings.view.name, icon: d.icon, description: d.description, layout: d.layout, group_by: d.group_by, sort: d.sort, visible_fields: d.visible_fields, options: d.options, filter: preview.filter }
  }, [settings.view, preview])

  // A changed filter or sort in the draft lists by that instead of the saved view.
  const params = React.useMemo<ListParams>(() => {
    if (preview && savedView && (preview.filter !== savedView.filter || preview.draft.sort !== savedView.sort)) return { filter: preview.filter, sort: preview.draft.sort || undefined }
    return { view: viewParam }
  }, [preview, savedView, viewParam])
  const q = useInfiniteQuery({ ...itemListQuery(params), placeholderData: keepPreviousData })
  const labelKeys = useLabelKeys()
  const pendingDeletes = usePendingDeletes()
  const actions = useItemActions()
  const linger = useLinger()
  const inspector = useInspectorParam()
  const mode = useInspectorMode()
  const [collapsed, toggleGroup] = useCollapsedGroups(savedView?.id ?? slug)
  const [quick, setQuick] = useQuickFilterState(savedView?.id ?? slug)
  const [selectedId, setSelectedId] = React.useState<string | undefined>(inspector.itemId)

  const name = view?.name || smart?.name || slug
  const icon = resolveStyledIcon(view?.icon || smart?.icon, view?.icon_style)
  const description = view?.description || smart?.description
  const groupBy = view?.group_by ?? smartGroupBy[slug] ?? ''
  const sort = view?.sort ?? ''
  const filter = view?.filter ?? ''
  const fields = React.useMemo(() => chipFields(view), [view])
  const visibleFields = React.useMemo(() => view?.visible_fields ?? [], [view])
  const options = React.useMemo(() => readOptions(view?.options ?? settings.options, view), [view, settings.options])
  const { layout, Component } = resolveLayout(view?.layout ?? settings.layout)

  const setLayout = React.useCallback(
    (l: ViewLayout) => {
      if (preview) updateDraft({ layout: l })
      else settings.setLayout(l)
    },
    [preview, settings],
  )
  const setOptions = React.useCallback(
    (patch: OptionsPatch) => {
      if (preview) updateDraft({ options: mergeOptions(preview.draft.options, patch) })
      else settings.setOptions(patch)
    },
    [preview, settings],
  )
  const editView = React.useCallback(
    (patch?: { sort?: string }) => {
      if (!savedView || !view) return
      inspector.close()
      openEditView(savedView, { layout: view.layout, options: view.options })
      if (patch?.sort !== undefined) updateDraft({ sort: patch.sort })
    },
    [savedView, view, inspector],
  )

  // Grouping needs the whole list: keep fetching pages (personal-scale views).
  const { hasNextPage, isFetchingNextPage, fetchNextPage } = q
  const pages = q.data?.pages.length ?? 0
  React.useEffect(() => {
    if (hasNextPage && !isFetchingNextPage && pages < 10) void fetchNextPage()
  }, [hasNextPage, isFetchingNextPage, fetchNextPage, pages])

  const serverItems = React.useMemo(() => flattenPages(q.data?.pages), [q.data])
  const loaded = React.useMemo(
    () => applyTieBreakers(mergeLingering(pendingDeletes.size ? serverItems.filter((i) => !pendingDeletes.has(i.id)) : serverItems, linger.map), sort, options.sort_more, labelKeys.byKey),
    [serverItems, pendingDeletes, linger.map, sort, options.sort_more, labelKeys.byKey],
  )
  const items = React.useMemo(() => applyQuickFilters(loaded, options.quick_filters, quick), [loaded, options.quick_filters, quick])
  const groups = React.useMemo(() => layoutGroups(layout, items, { groupBy, options, labelKeys: labelKeys.byKey, now }), [layout, items, groupBy, options, labelKeys.byKey, now])
  const visible = React.useMemo(() => navItems(layout, groups, collapsed), [layout, groups, collapsed])

  // The inspector's item is the selection.
  React.useEffect(() => {
    if (inspector.itemId) setSelectedId(inspector.itemId)
  }, [inspector.itemId])

  // The composer starts on what this view makes: a task or a note.
  const newKind = options.new_items.kind
  const newText = options.new_items.text
  React.useEffect(() => setViewDefaults({ kind: newKind, text: newText }), [newKind, newText])

  const onToggleDone = React.useCallback(
    (item: Item) => {
      // A note is not completed (toggleDone says so), so nothing lingers as done.
      if (item.status !== 'done' && !isNote(item)) linger.hold(item, Math.max(0, serverItems.findIndex((i) => i.id === item.id)))
      void actions.toggleDone(item)
    },
    [actions, serverItems, linger],
  )

  const move = (delta: number) => {
    if (visible.length === 0) return
    const i = visible.findIndex((x) => x.id === selectedId)
    const next = visible[i < 0 ? (delta > 0 ? 0 : visible.length - 1) : Math.max(0, Math.min(visible.length - 1, i + delta))]!
    setSelectedId(next.id)
    if (inspector.itemId) inspector.open(next.id)
  }
  const selected = visible.find((x) => x.id === selectedId)
  const listKeys = { scope: 'List', when: isPlainTarget }
  const free = { scope: 'List', when: () => !dragging() }
  useShortcut('j', () => move(1), { description: 'Next item', ...free })
  useShortcut('k', () => move(-1), { description: 'Previous item', ...free })
  useShortcut('arrowdown', () => move(1), { description: 'Next item', ...listKeys, hidden: true })
  useShortcut('arrowup', () => move(-1), { description: 'Previous item', ...listKeys, hidden: true })
  useShortcut('enter', () => selected && inspector.open(selected.id), { description: 'Open item', ...listKeys })
  useShortcut('x', () => selected && onToggleDone(selected), { description: 'Mark done or reopen', ...free })
  useShortcut('e', () => {
    if (!selected || selected.triaged_at !== null) return
    const i = visible.indexOf(selected)
    const next = visible[i + 1] ?? visible[i - 1]
    void actions.triage(selected)
    if (slug === 'inbox' && next) {
      setSelectedId(next.id)
      if (inspector.itemId === selected.id) inspector.open(next.id)
    }
  }, { description: 'Move out of Inbox', ...free })

  const copy = emptyCopy[slug] ?? { icon, title: 'No items match this view yet.', description: 'Items that match its filter appear here as you capture them.' }
  const count = items.length
  const narrowed = items.length !== loaded.length
  const eyebrow = [
    slug === 'today' ? todayFmt.format(now) : null,
    q.isSuccess ? (narrowed ? `${count} of ${loaded.length} items` : `${count} ${count === 1 ? 'item' : 'items'}`) : null,
    preview ? 'Previewing changes' : null,
  ]
    .filter(Boolean)
    .join(' · ')
  const pushed = (!!inspector.itemId || editorOpen) && mode === 'push'

  let body: React.ReactNode
  if (q.isPending) body = <ListSkeleton />
  else if (q.isError && serverItems.length === 0) body = <ErrorState title="Could not load this view" error={q.error} onRetry={() => void q.refetch()} />
  else if (items.length === 0 && narrowed)
    body = (
      <div className="rounded-lg border border-dashed border-default">
        <EmptyState
          icon={SearchX}
          title="No items match these quick filters."
          action={
            <Button variant="secondary" onClick={() => setQuick(new Set())}>
              Clear quick filters
            </Button>
          }
        />
      </div>
    )
  else if (items.length === 0 && layout !== 'aisle' && layout !== 'board')
    body = (
      <div className="rounded-lg border border-dashed border-default">
        <EmptyState
          icon={copy.icon}
          title={copy.title}
          description={copy.description}
          action={
            <Button variant="secondary" onClick={() => openComposer()}>
              <Plus aria-hidden="true" /> New item
            </Button>
          }
        />
      </div>
    )
  else
    body = (
      <Component
        view={view}
        layout={layout}
        groups={groups}
        items={visible}
        allItems={items}
        groupBy={groupBy}
        labelKeys={labelKeys.byKey}
        fields={fields}
        visibleFields={visibleFields}
        options={options}
        setOptions={setOptions}
        sort={sort}
        filter={filter}
        onEditView={savedView ? editView : undefined}
        selectedId={selectedId}
        onSelect={setSelectedId}
        onOpen={inspector.open}
        onToggleDone={onToggleDone}
        actions={actions}
        collapsed={collapsed}
        onToggleGroup={toggleGroup}
        hasMore={!!hasNextPage}
        fetchingMore={isFetchingNextPage}
        fetchMore={() => void fetchNextPage()}
        now={now}
      />
    )

  const canEdit = !!savedView
  return (
    <div className={cn('transition-[margin] duration-200 ease-orbit motion-reduce:transition-none', pushed && 'mr-[400px]')}>
      <PageContainer wide={WIDE.has(layout)} className={cn(layout === 'aisle' && 'max-w-[720px]', layout === 'timeline' && 'max-w-[860px]')}>
        <PageHeader
          title={name}
          icon={icon}
          eyebrow={eyebrow || undefined}
          description={description}
          actions={
            <>
              <Segmented
                label="Layout"
                value={layout}
                onValueChange={setLayout}
                options={LAYOUT_META.map((l) => ({ value: l.value, label: l.label, icon: <l.icon strokeWidth={1.75} />, iconOnly: true }))}
                className="max-md:hidden"
              />
              <Button variant="secondary" onClick={() => editView()} disabled={!canEdit} aria-pressed={!!preview} className="max-md:hidden">
                <SlidersHorizontal aria-hidden="true" strokeWidth={1.75} /> Edit view
              </Button>
              <MobileViewMenu layout={layout} onLayout={setLayout} onEdit={canEdit ? () => editView() : undefined} onReset={settings.personalized && !preview ? () => void settings.resetToDefault() : undefined} />
            </>
          }
        />
        <QuickFilterBar filters={options.quick_filters} active={quick} onChange={setQuick} items={loaded} labelKeys={labelKeys.byKey} />
        <div className={cn('transition-opacity duration-150', q.isPlaceholderData && 'opacity-60')} aria-busy={q.isPlaceholderData || undefined}>
          {body}
        </div>
      </PageContainer>
      {inspector.itemId && <ItemInspector key={inspector.itemId} itemId={inspector.itemId} onClose={inspector.close} />}
    </div>
  )
}

/** MobileViewMenu: on phones the layout switcher and "Edit view" fold into one menu. */
function MobileViewMenu({ layout, onLayout, onEdit, onReset }: { layout: ViewLayout; onLayout: (l: ViewLayout) => void; onEdit?: () => void; onReset?: () => void }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <IconButton label="View options" icon={<Ellipsis />} variant="secondary" tooltip={false} className="size-11 md:hidden" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        <DropdownMenuLabel>Layout</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={layout} onValueChange={(v) => onLayout(v as ViewLayout)}>
          {LAYOUT_META.map((l) => (
            <DropdownMenuRadioItem key={l.value} value={l.value}>
              <l.icon strokeWidth={1.75} /> {l.label}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
        {onEdit && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={onEdit}>
              <SlidersHorizontal strokeWidth={1.75} /> Edit view
            </DropdownMenuItem>
          </>
        )}
        {onReset && (
          <DropdownMenuItem onSelect={onReset}>
            <RotateCcw strokeWidth={1.75} /> Reset to default
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function ListSkeleton() {
  return (
    <div className="flex flex-col gap-1.5" aria-busy="true" aria-label="Loading items">
      {[0, 1, 2, 3, 4].map((i) => (
        <div key={i} className="flex items-start gap-3 rounded-lg border border-subtle bg-surface px-3 py-3">
          <Skeleton className="size-5 rounded-full" />
          <div className="flex-1">
            <Skeleton className="h-4 w-1/2" />
            <Skeleton className="mt-2 h-3 w-3/4" />
          </div>
          <Skeleton className="h-3 w-8" />
        </div>
      ))}
    </div>
  )
}

function ViewSkeleton() {
  return (
    <PageContainer aria-busy="true">
      <div className="pt-9 pb-6">
        <Skeleton className="h-7 w-48" />
        <Skeleton className="mt-2 h-4 w-72" />
      </div>
      <ListSkeleton />
    </PageContainer>
  )
}
