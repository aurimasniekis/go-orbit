import * as React from 'react'
import {
  columnOrderingFeature,
  columnResizingFeature,
  columnSizingFeature,
  createSortedRowModel,
  rowSortingFeature,
  tableFeatures,
  useTable,
  type ColumnDef,
  type ColumnSizingState,
  type columnResizingState,
  type SortingState,
} from '@tanstack/react-table'
import { useVirtualizer } from '@tanstack/react-virtual'
import { closestCenter, DndContext, KeyboardSensor, MouseSensor, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core'
import { horizontalListSortingStrategy, SortableContext, sortableKeyboardCoordinates, useSortable } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { ArrowDown, ArrowUp, ChevronRight, GripVertical, Save, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { toneDot } from '@/components/ui/chip'
import { ItemCheck } from '@/features/items/components/ItemCheck'
import { RepeatMarker } from '@/features/items/components/ItemChips'
import { isFinished } from '@/features/items/notes'
import { ItemMenu } from '@/features/items/components/ItemMenu'
import type { Item } from '@/lib/api/types'
import { useIsMobile } from '@/lib/platform'
import { cn } from '@/lib/utils'
import { buildRows, groupItems } from '../../grouping'
import { compareItems, sortValue } from '../../sorting'
import { cardClass, cardClick, TitleLink, useKeepSelectedVisible } from '../shared'
import type { LayoutProps } from '../types'
import { CellContent, type CellContext } from './cells'
import { ACTIONS, defaultWidth, fieldName, moveColumn, orderColumns, sameTableState, serverSortable, TITLE, tableColumnIds, tablePatch } from './columns'

const features = tableFeatures({
  columnSizingFeature,
  columnResizingFeature,
  columnOrderingFeature,
  rowSortingFeature,
  sortedRowModel: createSortedRowModel(),
})

const RESIZE_IDLE: columnResizingState = { columnSizingStart: [], deltaOffset: null, deltaPercentage: null, isResizingColumn: false, startOffset: null, startSize: null }

/**
 * TableLayout: TanStack Table over the view's items. Columns come from
 * visible_fields (title pinned); headers sort the loaded rows (saved to the
 * view only through "Save to view"), resize and reorder, and the column
 * order and widths are kept in the view's options. Rows are virtualised in
 * the table's own scroll area under a sticky header; group_by adds
 * collapsible group rows. Label cells edit in place. Phones get cards.
 */
export function TableLayout(p: LayoutProps) {
  const mobile = useIsMobile()
  const ids = React.useMemo(() => tableColumnIds(p.visibleFields, p.labelKeys, p.allItems), [p.visibleFields, p.labelKeys, p.allItems])
  if (mobile) return <TableCards {...p} columns={ids} />
  return <DesktopTable {...p} columns={ids} />
}

function DesktopTable(p: LayoutProps & { columns: string[] }) {
  const saved = p.options.table
  const compact = saved.density === 'compact'
  const rowHeight = compact ? 36 : 46
  const [order, setOrder] = React.useState(() => orderColumns(p.columns, saved.order))
  const [sizing, setSizing] = React.useState<ColumnSizingState>(() => ({ ...saved.sizing }))
  const [sorting, setSorting] = React.useState<SortingState>([])
  const [columnResizing, setColumnResizing] = React.useState<columnResizingState>(RESIZE_IDLE)
  const resizing = columnResizing.isResizingColumn

  // Follow stored changes (another device, the drawer) when not mid-gesture.
  React.useEffect(() => setOrder(orderColumns(p.columns, saved.order)), [p.columns, saved.order])
  React.useEffect(() => {
    if (!resizing) setSizing({ ...saved.sizing })
  }, [saved.sizing, resizing])

  // Persist order and widths a moment after they settle.
  const { setOptions } = p
  React.useEffect(() => {
    if (resizing) return
    const patch = tablePatch(order, sizing, p.columns).table!
    if (sameTableState({ order: patch.order!, sizing: patch.sizing! }, { order: saved.order.filter((id) => p.columns.includes(id)), sizing: saved.sizing })) return
    const t = setTimeout(() => setOptions({ table: patch }), 500)
    return () => clearTimeout(t)
  }, [order, sizing, resizing, p.columns, saved.order, saved.sizing, setOptions])

  const labelKeys = p.labelKeys
  const columns = React.useMemo<ColumnDef<typeof features, Item, unknown>[]>(
    () =>
      [...p.columns, ACTIONS].map((id) => ({
        id,
        accessorFn: (it: Item) => sortValue(it, id === TITLE ? 'title' : id, labelKeys),
        header: fieldName(id, labelKeys),
        size: defaultWidth(id, labelKeys),
        minSize: id === TITLE ? 200 : id === ACTIONS ? 48 : 72,
        maxSize: 900,
        enableSorting: id !== ACTIONS && id !== 'mentions',
        enableResizing: id !== ACTIONS,
        sortUndefined: 'last' as const,
        sortFn: (a, b) => compareItems(a.original, b.original, [{ field: id === TITLE ? 'title' : id, desc: false }], labelKeys),
      })),
    [p.columns, labelKeys],
  )

  const columnOrder = React.useMemo(() => [...order, ACTIONS], [order])
  const table = useTable({
    features,
    columns,
    data: p.allItems,
    getRowId: (it: Item) => it.id,
    state: { sorting, columnSizing: sizing, columnOrder, columnResizing },
    onSortingChange: setSorting,
    onColumnSizingChange: setSizing,
    onColumnOrderChange: (u) => setOrder((o) => (typeof u === 'function' ? u([...o, ACTIONS]) : u).filter((x) => x !== ACTIONS)),
    onColumnResizingChange: setColumnResizing,
    columnResizeMode: 'onChange',
    enableSortingRemoval: true,
    enableMultiSort: false,
  })

  const sortedItems = React.useMemo(() => table.getRowModel().rows.map((r) => r.original), [table, sorting, p.allItems]) // eslint-disable-line react-hooks/exhaustive-deps
  const groups = React.useMemo(() => (p.groupBy ? groupItems(sortedItems, p.groupBy, p.labelKeys, p.now) : [{ key: 'all', name: '', tone: 'neutral' as const, items: sortedItems }]), [sortedItems, p.groupBy, p.labelKeys, p.now])
  const rows = React.useMemo(() => buildRows(groups, p.collapsed), [groups, p.collapsed])

  const scrollRef = React.useRef<HTMLDivElement>(null)
  const [height, setHeight] = React.useState(480)
  React.useLayoutEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const measure = () => setHeight(Math.max(320, window.innerHeight - el.getBoundingClientRect().top - window.scrollY * 0 - 24))
    measure()
    window.addEventListener('resize', measure)
    return () => window.removeEventListener('resize', measure)
  }, [])

  const v = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: (i) => (rows[i]?.type === 'header' ? 44 : rowHeight),
    overscan: 12,
    getItemKey: (i) => {
      const r = rows[i]!
      return r.type === 'header' ? `h:${r.group.key}` : `i:${r.item.id}`
    },
  })
  const selectedIndex = p.selectedId ? rows.findIndex((r) => r.type === 'item' && r.item.id === p.selectedId) : -1
  React.useEffect(() => {
    if (selectedIndex >= 0) v.scrollToIndex(selectedIndex, { align: 'auto' })
  }, [selectedIndex, v])

  const headers = table.getHeaderGroups()[0]?.headers ?? []
  const width = headers.reduce((s, h) => s + h.getSize(), 0)
  const sizeOf = new Map(headers.map((h) => [h.column.id, h.getSize()]))
  const ctxBase = { labelKeys: p.labelKeys, actions: p.actions, now: p.now, onOpen: p.onOpen, onSelect: p.onSelect, compact }

  const sensors = useSensors(useSensor(MouseSensor, { activationConstraint: { distance: 4 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }))
  const onColumnDrop = ({ active, over }: DragEndEvent) => {
    if (over) setOrder((o) => moveColumn(o, String(active.id), String(over.id)))
  }

  const sort = sorting[0]
  const sortField = sort ? (sort.id === TITLE ? 'title' : sort.id) : null
  const sortString = sort && sortField ? `${sortField}:${sort.desc ? 'desc' : 'asc'}` : ''

  return (
    <div data-item-list="" role="region" aria-label="Items" className="-mx-1">
      {sort && (
        <div className="mb-2 flex flex-wrap items-center gap-2 px-1 text-[13px] text-secondary">
          <span>
            Sorted by <span className="font-medium text-primary">{fieldName(sort.id, p.labelKeys)}</span> {sort.desc ? 'descending' : 'ascending'}
            {sortString === p.sort ? ' (the view’s sort)' : ' for now'}
          </span>
          {sortString !== p.sort && serverSortable(sort.id) && (
            <Button size="sm" variant="secondary" onClick={() => p.onEditView?.({ sort: sortString })}>
              <Save aria-hidden="true" /> Save to view…
            </Button>
          )}
          <Button size="sm" variant="ghost" onClick={() => setSorting([])}>
            <X aria-hidden="true" /> Clear
          </Button>
        </div>
      )}
      <div
        ref={scrollRef}
        role="table"
        aria-label="Items"
        aria-rowcount={rows.length + 1}
        style={{ height: Math.min(height, 46 + v.getTotalSize() + 2) }}
        className="relative overflow-auto overscroll-contain rounded-lg border border-subtle"
      >
        <div style={{ width, minWidth: '100%' }}>
          <DndContext
            sensors={sensors}
            collisionDetection={closestCenter}
            onDragEnd={onColumnDrop}
            // The live region must not sit inside role="table" (only rows may).
            accessibility={{ container: typeof document === 'undefined' ? undefined : document.body }}
          >
            <div role="row" className="sticky top-0 z-[3] flex h-[42px] border-b border-default bg-canvas">
              <SortableContext items={order.filter((x) => x !== TITLE)} strategy={horizontalListSortingStrategy}>
                {headers.map((h) => (
                  <HeaderCell
                    key={h.id}
                    id={h.column.id}
                    label={String(h.column.columnDef.header ?? '')}
                    width={h.getSize()}
                    sorted={h.column.getIsSorted()}
                    canSort={h.column.getCanSort()}
                    onSort={() => h.column.toggleSorting(undefined, false)}
                    resizeHandler={h.column.getCanResize() ? h.getResizeHandler() : undefined}
                    resizingNow={h.column.getIsResizing()}
                    onNudge={(d) => setSizing((s) => ({ ...s, [h.column.id]: Math.max(72, Math.min(900, h.getSize() + d)) }))}
                  />
                ))}
              </SortableContext>
            </div>
          </DndContext>
          <div role="rowgroup" className="relative" style={{ height: v.getTotalSize() }}>
            {v.getVirtualItems().map((vi) => {
              const r = rows[vi.index]!
              if (r.type === 'header') {
                const c = r.collapsed
                return (
                  <div key={vi.key} role="row" data-index={vi.index} className="absolute left-0 w-full" style={{ transform: `translateY(${vi.start}px)`, height: 44 }}>
                    <div role="cell" className="sticky left-0 flex h-full w-fit items-center px-2">
                      <button
                        type="button"
                        aria-expanded={!c}
                        onClick={() => p.onToggleGroup(r.group.key)}
                        className="flex h-8 items-center gap-2 rounded-md pr-2 pl-1.5 text-section text-primary transition-colors hover:bg-surface-hover"
                      >
                        <ChevronRight className={cn('size-3.5 text-muted transition-transform duration-150 ease-orbit', !c && 'rotate-90')} strokeWidth={1.75} aria-hidden="true" />
                        <span aria-hidden="true" className={cn('size-2 rounded-full', toneDot[r.group.tone])} />
                        {r.group.name}
                        <span className="font-mono text-micro text-muted tabular">
                          {r.group.items.length}
                          <span className="sr-only">{r.group.items.length === 1 ? ' item' : ' items'}</span>
                        </span>
                      </button>
                    </div>
                  </div>
                )
              }
              const item = r.item
              const selected = item.id === p.selectedId
              const ctx: CellContext = { ...ctxBase, item }
              return (
                // eslint-disable-next-line jsx-a11y/click-events-have-key-events -- the title link is the keyboard path
                <div
                  key={vi.key}
                  role="row"
                  tabIndex={-1}
                  data-index={vi.index}
                  data-item-id={item.id}
                  data-selected={selected || undefined}
                  onClick={(e) => {
                    if ((e.target as HTMLElement).closest('a, button, input, select, [role="combobox"], [role="menuitem"]')) return
                    p.onSelect(item.id)
                  }}
                  className={cn(
                    'group/row absolute left-0 flex w-full border-b border-subtle bg-canvas transition-colors duration-100 hover:bg-surface-hover',
                    'data-[selected]:shadow-[inset_0_0_0_9999px_var(--accent-primary-bg)]',
                    item.status === 'done' && 'text-muted',
                  )}
                  style={{ transform: `translateY(${vi.start}px)`, height: rowHeight }}
                >
                  {order.map((id) => (
                    <div
                      key={id}
                      role="cell"
                      style={{ width: sizeOf.get(id) }}
                      className={cn(
                        'flex shrink-0 items-center overflow-hidden px-2.5',
                        id === TITLE &&
                          'sticky left-0 z-[1] gap-2.5 border-r border-subtle bg-canvas pl-3 group-hover/row:bg-surface-hover group-data-[selected]/row:shadow-[inset_0_0_0_9999px_var(--accent-primary-bg)]',
                      )}
                    >
                      {id === TITLE && <ItemCheck item={item} onToggle={() => p.onToggleDone(item)} />}
                      <CellContent id={id} ctx={ctx} />
                      {id === TITLE && !isFinished(item) && <RepeatMarker item={item} />}
                    </div>
                  ))}
                  <div role="cell" style={{ width: sizeOf.get(ACTIONS) }} className="flex shrink-0 items-center justify-center">
                    <ItemMenu item={item} actions={p.actions} onOpen={() => p.onOpen(item.id)} triggerClassName="text-faint hover:text-primary data-[state=open]:text-primary group-hover/row:text-secondary" />
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      </div>
    </div>
  )
}

interface HeaderCellProps {
  id: string
  label: string
  width: number
  sorted: false | 'asc' | 'desc'
  canSort: boolean
  onSort: () => void
  resizeHandler?: (e: unknown) => void
  resizingNow: boolean
  onNudge: (delta: number) => void
}

function HeaderCell({ id, label, width, sorted, canSort, onSort, resizeHandler, resizingNow, onNudge }: HeaderCellProps) {
  const pinned = id === TITLE || id === ACTIONS
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id, disabled: pinned })
  const SortIcon = sorted === 'desc' ? ArrowDown : ArrowUp
  return (
    <div
      ref={setNodeRef}
      role="columnheader"
      aria-sort={sorted === 'asc' ? 'ascending' : sorted === 'desc' ? 'descending' : 'none'}
      style={{ width, transform: CSS.Translate.toString(transform), transition }}
      className={cn(
        'group/h relative flex shrink-0 items-center gap-0.5 bg-canvas px-1.5',
        id === TITLE && 'sticky left-0 z-[2] border-r border-subtle pl-3',
        isDragging && 'z-[4] rounded-md bg-elevated shadow-float',
      )}
    >
      {!pinned && (
        <button
          type="button"
          {...attributes}
          {...listeners}
          aria-label={`Move column ${label}`}
          className="flex h-7 w-5 shrink-0 cursor-grab items-center justify-center rounded-xs text-faint transition-colors hover:text-secondary active:cursor-grabbing"
        >
          <GripVertical className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
        </button>
      )}
      {id === ACTIONS ? (
        <span className="sr-only">Actions</span>
      ) : canSort ? (
        <button
          type="button"
          onClick={onSort}
          className={cn(
            'flex h-7 min-w-0 items-center gap-1 rounded-sm px-1 text-meta whitespace-nowrap transition-colors hover:text-primary',
            sorted ? 'text-primary' : 'text-muted',
          )}
        >
          <span className="truncate">{label}</span>
          <SortIcon className={cn('size-3.5 shrink-0 transition-opacity', sorted ? 'opacity-100' : 'opacity-0 group-hover/h:opacity-60')} strokeWidth={1.75} aria-hidden="true" />
        </button>
      ) : (
        <span className="truncate px-1 text-meta text-muted">{label}</span>
      )}
      {resizeHandler && (
        // A focusable separator is the ARIA splitter widget: arrows resize the column.
        // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions
        <div
          role="separator"
          // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
          tabIndex={0}
          aria-orientation="vertical"
          aria-label={`Resize column ${label}`}
          aria-valuenow={Math.round(width)}
          aria-valuemin={72}
          aria-valuemax={900}
          onMouseDown={resizeHandler}
          onTouchStart={resizeHandler}
          onDoubleClick={() => onNudge(0)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowLeft') onNudge(-16)
            if (e.key === 'ArrowRight') onNudge(16)
          }}
          className="absolute top-1.5 -right-1 bottom-1.5 z-[1] flex w-2 cursor-col-resize touch-none justify-center outline-offset-0 select-none"
        >
          <span className={cn('h-full w-px transition-colors', resizingNow ? 'bg-accent' : 'bg-default group-hover/h:bg-strong')} />
        </div>
      )}
    </div>
  )
}

/** TableCards: the table on phones, one card per item with its columns as label · value rows. */
function TableCards(p: LayoutProps & { columns: string[] }) {
  const rootRef = React.useRef<HTMLDivElement>(null)
  useKeepSelectedVisible(p.selectedId, rootRef)
  const fields = p.columns.filter((c) => c !== TITLE)
  const ctxBase = { labelKeys: p.labelKeys, actions: p.actions, now: p.now, onOpen: p.onOpen, onSelect: p.onSelect, compact: false }
  const named = !(p.groups.length === 1 && p.groups[0]!.name === '')
  return (
    <div ref={rootRef} data-item-list="" role="region" aria-label="Items" className="flex flex-col gap-2">
      {p.groups.map((g) => (
        <section key={g.key} aria-label={g.name || undefined} className="flex flex-col gap-2">
          {named && (
            <h2 className="flex pt-3 pb-1">
              <button type="button" aria-expanded={!p.collapsed.has(g.key)} onClick={() => p.onToggleGroup(g.key)} className="-ml-1.5 flex h-11 items-center gap-2 rounded-md pr-2 pl-1.5 text-section text-primary">
                <ChevronRight className={cn('size-3.5 text-muted transition-transform', !p.collapsed.has(g.key) && 'rotate-90')} strokeWidth={1.75} aria-hidden="true" />
                <span aria-hidden="true" className={cn('size-2 rounded-full', toneDot[g.tone])} />
                {g.name}
                <span className="font-mono text-micro text-muted tabular">{g.items.length}</span>
              </button>
            </h2>
          )}
          {!p.collapsed.has(g.key) &&
            g.items.map((item) => (
              // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions -- the title link is the keyboard path
              <div key={item.id} data-item-id={item.id} data-selected={item.id === p.selectedId || undefined} onClick={cardClick(item, p.onSelect, p.onOpen)} className={cn(cardClass, 'px-3 pt-2.5 pb-1')}>
                <div className="flex items-start gap-3">
                  <ItemCheck item={item} onToggle={() => p.onToggleDone(item)} className="mt-0.5" />
                  <TitleLink item={item} onOpen={p.onOpen} onSelect={p.onSelect} className="min-w-0 flex-1 py-0.5 text-[15px] leading-5" />
                  {!isFinished(item) && <RepeatMarker item={item} className="mt-0.5" />}
                  <ItemMenu item={item} actions={p.actions} onOpen={() => p.onOpen(item.id)} triggerClassName="-mt-2 -mr-2 text-faint" />
                </div>
                <dl className="mt-1.5 grid grid-cols-[auto_1fr] items-center gap-x-4 border-t border-subtle py-1 pl-8">
                  {fields.map((f) => (
                    <React.Fragment key={f}>
                      <dt className="text-meta font-normal text-muted">{fieldName(f, p.labelKeys)}</dt>
                      <dd className="flex min-h-10 min-w-0 items-center">
                        <CellContent id={f} ctx={{ ...ctxBase, item }} />
                      </dd>
                    </React.Fragment>
                  ))}
                </dl>
              </div>
            ))}
        </section>
      ))}
    </div>
  )
}
