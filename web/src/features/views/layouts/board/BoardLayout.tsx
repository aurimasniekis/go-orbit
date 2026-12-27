import * as React from 'react'
import { NOTE_NO_DONE } from '@/features/items/notes'
import { announce } from '@/lib/announce'
import {
  closestCorners,
  DndContext,
  DragOverlay,
  KeyboardSensor,
  MouseSensor,
  TouchSensor,
  useDroppable,
  useSensor,
  useSensors,
  type Announcements,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
} from '@dnd-kit/core'
import { arrayMove, SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { Check, ChevronsLeftRight, ChevronsRightLeft } from 'lucide-react'
import { Sheet, SheetContent } from '@/components/ui/sheet'
import { IconButton } from '@/components/ui/button'
import { toneDot } from '@/components/ui/chip'
import type { Item } from '@/lib/api/types'
import { useIsMobile } from '@/lib/platform'
import { cn } from '@/lib/utils'
import type { ItemGroup } from '../../grouping'
import { prefillFromFilter } from '../../filter/builder'
import { AddButton, useKeepSelectedVisible } from '../shared'
import type { LayoutProps } from '../types'
import { addPrefill, boardGroupBy, canDrag, canEnter, columnTarget, planMove } from './board'
import { BoardCard } from './BoardCard'

type Containers = Record<string, string[]>

function toContainers(cols: ItemGroup[]): Containers {
  return Object.fromEntries(cols.map((c) => [c.key, c.items.map((i) => i.id)]))
}

const COL = 'col:'

/**
 * BoardLayout: columns from the view's group_by (or chosen tags), cards
 * dragged between them with @dnd-kit (mouse, long-press on touch, keyboard
 * with announcements). A drop writes the column's value, and in a manually
 * ordered view (sort_key ascending) the position; both optimistically, rolled
 * back with a toast when the save fails. "Move to…" in the card menu is the
 * non-drag path. Phones scroll the columns sideways with snap.
 */
export function BoardLayout(p: LayoutProps) {
  const mobile = useIsMobile()
  const rootRef = React.useRef<HTMLDivElement>(null)
  useKeepSelectedVisible(p.selectedId, rootRef)
  const columns = p.groups
  const groupBy = boardGroupBy(p.groupBy)
  const opts = p.options.board
  const draggable = canDrag(p.groupBy, opts)
  const manual = p.sort === 'sort_key:asc'
  const hideLabel = opts.source === 'group' && groupBy.startsWith('labels.') ? groupBy.slice(7) : undefined
  const base = React.useMemo(() => prefillFromFilter(p.filter), [p.filter])
  const byId = React.useMemo(() => new Map(p.allItems.map((i) => [i.id, i])), [p.allItems])
  const cover = p.view?.options?.card_cover !== false

  // Local placement while dragging (and until the optimistic update lands).
  const [containers, setContainers] = React.useState<Containers>(() => toContainers(columns))
  const [activeId, setActiveId] = React.useState<string | null>(null)
  const origin = React.useRef<{ column: string; index: number } | null>(null)
  React.useEffect(() => setContainers(toContainers(columns)), [columns])

  const [moving, setMoving] = React.useState<Item | null>(null)

  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 280, tolerance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates, keyboardCodes: { start: ['Space'], cancel: ['Escape'], end: ['Space', 'Enter'] } }),
  )

  const columnOf = React.useCallback(
    (id: string): string | undefined => {
      if (id.startsWith(COL)) return id.slice(COL.length)
      return Object.keys(containers).find((k) => containers[k]!.includes(id))
    },
    [containers],
  )
  const colName = (key: string | undefined) => columns.find((c) => c.key === key)?.name ?? 'the board'

  const move = (item: Item, fromKey: string, toKey: string, toIds: string[], index: number) => {
    const toItems = toIds.filter((id) => id !== item.id).map((id) => byId.get(id)).filter((x): x is Item => !!x)
    for (const plan of planMove({ item, fromKey, toKey, groupBy: p.groupBy, opts, toItems, index, manual })) void p.actions.update(plan.item, plan.patch)
  }

  const onDragStart = (e: DragStartEvent) => {
    const id = String(e.active.id)
    const column = columnOf(id)
    setActiveId(id)
    p.onSelect(id)
    origin.current = column ? { column, index: containers[column]!.indexOf(id) } : null
  }

  const onDragOver = ({ active, over }: DragOverEvent) => {
    if (!over) return
    const from = columnOf(String(active.id))
    const to = columnOf(String(over.id))
    if (!from || !to || from === to) return
    setContainers((c) => {
      const src = c[from]!.filter((x) => x !== active.id)
      const dst = c[to]!.filter((x) => x !== active.id)
      const overIndex = dst.indexOf(String(over.id))
      const at = String(over.id).startsWith(COL) || overIndex < 0 ? dst.length : overIndex
      dst.splice(at, 0, String(active.id))
      return { ...c, [from]: src, [to]: dst }
    })
  }

  const onDragEnd = ({ active, over }: DragEndEvent) => {
    setActiveId(null)
    const id = String(active.id)
    const o = origin.current
    origin.current = null
    const item = byId.get(id)
    const to = over ? columnOf(String(over.id)) : undefined
    if (!item || !o || !to || (to !== o.column && !columnTarget(to, p.groupBy, opts))) {
      setContainers(toContainers(columns))
      return
    }
    if (to !== o.column && !canEnter(item, columnTarget(to, p.groupBy, opts))) {
      setContainers(toContainers(columns))
      announce(NOTE_NO_DONE, 'info')
      return
    }
    const ids = containers[to] ?? []
    const from = ids.indexOf(id)
    const overId = String(over!.id)
    const target = overId.startsWith(COL) ? ids.length - 1 : ids.indexOf(overId)
    const next = from >= 0 && target >= 0 && from !== target ? arrayMove(ids, from, target) : ids.includes(id) ? ids : [...ids, id]
    const index = next.indexOf(id)
    setContainers((c) => ({ ...c, [to]: next }))
    if (to === o.column && index === o.index) return
    move(item, o.column, to, next, index)
  }

  const announcements: Announcements = {
    onDragStart: ({ active }) => {
      const id = String(active.id)
      const col = columnOf(id)
      return `Picked up ${byId.get(id)?.title ?? 'card'} in ${colName(col)}, position ${(containers[col ?? '']?.indexOf(id) ?? 0) + 1} of ${containers[col ?? '']?.length ?? 0}.`
    },
    onDragOver: ({ active, over }) => (over ? `${byId.get(String(active.id))?.title ?? 'Card'} is over ${colName(columnOf(String(over.id)))}.` : undefined),
    onDragEnd: ({ active, over }) =>
      over ? `${byId.get(String(active.id))?.title ?? 'Card'} moved to ${colName(columnOf(String(over.id)))}.` : `${byId.get(String(active.id))?.title ?? 'Card'} was dropped outside the board.`,
    onDragCancel: ({ active }) => `Moving ${byId.get(String(active.id))?.title ?? 'the card'} was cancelled.`,
  }

  const active = activeId ? byId.get(activeId) : undefined
  const cardProps = {
    labelKeys: p.labelKeys,
    fields: p.fields,
    hideLabel,
    actions: p.actions,
    onOpen: p.onOpen,
    onSelect: p.onSelect,
    onToggleDone: p.onToggleDone,
    onMoveTo: draggable ? setMoving : undefined,
    cover,
    now: p.now,
  }

  const board = (
    <div
      ref={rootRef}
      data-item-list=""
      data-dnd-active={activeId ? '' : undefined}
      role="region"
      aria-label="Board"
      className={cn(
        'no-scrollbar relative -mx-4 flex snap-x snap-mandatory scroll-px-4 items-start gap-3 overflow-x-auto px-4 pb-6 sm:-mx-6 sm:scroll-px-6 sm:px-6 lg:-mx-10 lg:scroll-px-10 lg:px-10',
        'md:snap-none',
      )}
    >
      {columns.map((col) => {
        const ids = containers[col.key] ?? []
        const target = columnTarget(col.key, p.groupBy, opts)
        return (
          <BoardColumn
            key={col.key}
            col={col}
            count={ids.length}
            collapsed={p.collapsed.has(col.key)}
            onToggle={() => p.onToggleGroup(col.key)}
            draggable={draggable}
            mobile={mobile}
            add={addPrefill(target, base)}
          >
            <SortableContext id={col.key} items={ids} strategy={verticalListSortingStrategy}>
              {ids.map((id) => {
                const item = byId.get(id)
                if (!item) return null
                return draggable ? (
                  <SortableCard key={id} id={id} title={item.title}>
                    <BoardCard item={item} selected={id === p.selectedId} dragging={id === activeId} {...cardProps} />
                  </SortableCard>
                ) : (
                  <BoardCard key={id} item={item} selected={id === p.selectedId} {...cardProps} />
                )
              })}
            </SortableContext>
          </BoardColumn>
        )
      })}
    </div>
  )

  return (
    <>
      {draggable ? (
        <DndContext
          sensors={sensors}
          collisionDetection={closestCorners}
          onDragStart={onDragStart}
          onDragOver={onDragOver}
          onDragEnd={onDragEnd}
          onDragCancel={() => {
            setActiveId(null)
            origin.current = null
            setContainers(toContainers(columns))
          }}
          accessibility={{
            announcements,
            screenReaderInstructions: {
              draggable: 'To move a card, press Space. Use the arrow keys to move it between columns and positions, Space to drop it, Escape to cancel.',
            },
          }}
        >
          {board}
          <DragOverlay dropAnimation={{ duration: 150, easing: 'cubic-bezier(0.16, 1, 0.3, 1)' }}>
            {active ? <BoardCard item={active} selected={false} overlay {...cardProps} /> : null}
          </DragOverlay>
        </DndContext>
      ) : (
        board
      )}
      <MoveToSheet
        item={moving}
        columns={columns.filter((c) => columnTarget(c.key, p.groupBy, opts) && (!moving || canEnter(moving, columnTarget(c.key, p.groupBy, opts))))}
        current={moving ? columnOf(moving.id) : undefined}
        onClose={() => setMoving(null)}
        onPick={(key) => {
          const item = moving
          const from = item ? columnOf(item.id) : undefined
          setMoving(null)
          if (item && from && key !== from) move(item, from, key, containers[key] ?? [], containers[key]?.length ?? 0)
        }}
      />
    </>
  )
}

/**
 * SortableCard: the whole card drags with a pointer (long-press on touch).
 * Keyboard dragging starts from a "Move" handle that appears on focus, so
 * the card's own links and buttons are not nested inside a button.
 */
function SortableCard({ id, title, children }: { id: string; title: string; children: React.ReactNode }) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition } = useSortable({ id })
  return (
    <div ref={setNodeRef} style={{ transform: CSS.Translate.toString(transform), transition }} {...listeners} className="relative rounded-lg [touch-action:manipulation]">
      {children}
      <button
        ref={setActivatorNodeRef}
        type="button"
        {...attributes}
        className="sr-only rounded-md bg-elevated px-2 text-meta text-primary shadow-float focus-visible:not-sr-only focus-visible:absolute focus-visible:right-2 focus-visible:bottom-2 focus-visible:z-10 focus-visible:h-7"
      >
        Move<span className="sr-only"> {title}</span>
      </button>
    </div>
  )
}

interface BoardColumnProps {
  col: ItemGroup
  count: number
  collapsed: boolean
  onToggle: () => void
  draggable: boolean
  mobile: boolean
  add: string | null
  children: React.ReactNode
}

function BoardColumn({ col, count, collapsed, onToggle, draggable, mobile, add, children }: BoardColumnProps) {
  const { setNodeRef, isOver } = useDroppableSafe(`${COL}${col.key}`, draggable)
  const headingId = React.useId()
  if (collapsed) {
    return (
      <section ref={setNodeRef} aria-labelledby={headingId} className={cn('shrink-0 snap-start rounded-lg border border-subtle bg-sidebar transition-colors', isOver && 'border-accent/60 bg-accent-soft')}>
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={false}
          className="flex w-11 flex-col items-center gap-3 rounded-lg px-1 py-3 text-section text-primary transition-colors hover:bg-surface-hover"
        >
          <ChevronsLeftRight className="size-4 text-muted" strokeWidth={1.75} aria-hidden="true" />
          <span aria-hidden="true" className={cn('size-2 rounded-full', toneDot[col.tone])} />
          <span id={headingId} className="[writing-mode:vertical-rl]">
            {col.name}
          </span>
          <span className="font-mono text-micro text-muted tabular">{count}</span>
        </button>
      </section>
    )
  }
  return (
    <section
      aria-labelledby={headingId}
      className={cn('flex shrink-0 snap-start flex-col rounded-xl border border-subtle bg-sidebar/60', mobile ? 'w-[calc(100vw-48px)] max-w-[340px]' : 'w-[296px]')}
    >
      <header className="flex h-11 items-center gap-2 pr-1.5 pl-3">
        <span aria-hidden="true" className={cn('size-2 shrink-0 rounded-full', toneDot[col.tone])} />
        <h2 id={headingId} className="min-w-0 flex-1 truncate text-section text-primary">
          {col.name}
        </h2>
        <span className="rounded-full bg-elevated px-1.5 font-mono text-micro leading-5 text-secondary tabular">
          {count}
          <span className="sr-only">{count === 1 ? ' item' : ' items'}</span>
        </span>
        <IconButton label={`Collapse ${col.name}`} icon={<ChevronsRightLeft />} size="icon-sm" tooltip={false} aria-expanded onClick={onToggle} className="text-muted pointer-coarse:size-10" />
      </header>
      <div ref={setNodeRef} className={cn('flex min-h-24 flex-1 flex-col gap-2 rounded-b-xl px-2 pb-2 transition-colors', isOver && 'bg-accent-soft')}>
        {children}
        {count === 0 && <p className="flex h-16 items-center justify-center rounded-md border border-dashed border-subtle text-meta font-normal text-muted">{draggable ? 'Drop cards here' : 'Nothing here'}</p>}
        <AddButton prefill={add} className="mt-auto border-transparent hover:border-default" />
      </div>
    </section>
  )
}

/** useDroppableSafe registers a drop zone only inside a DndContext (read-only boards have none). */
function useDroppableSafe(id: string, enabled: boolean) {
  const d = useDroppable({ id, disabled: !enabled })
  return enabled ? d : { setNodeRef: () => {}, isOver: false }
}

function MoveToSheet({ item, columns, current, onClose, onPick }: { item: Item | null; columns: ItemGroup[]; current: string | undefined; onClose: () => void; onPick: (key: string) => void }) {
  return (
    <Sheet open={!!item} onOpenChange={(o) => !o && onClose()}>
      <SheetContent title="Move to…" description={item?.title} width={360}>
        <ul className="flex flex-col gap-1">
          {columns.map((c) => (
            <li key={c.key}>
              <button
                type="button"
                onClick={() => onPick(c.key)}
                aria-current={c.key === current || undefined}
                className="flex h-11 w-full items-center gap-3 rounded-md px-3 text-left text-[14px] text-primary transition-colors hover:bg-surface-hover aria-[current]:bg-surface-hover"
              >
                <span aria-hidden="true" className={cn('size-2 rounded-full', toneDot[c.tone])} />
                <span className="flex-1 truncate">{c.name}</span>
                {c.key === current && <Check className="size-4 text-accent-fg" strokeWidth={1.75} aria-label="Current column" />}
              </button>
            </li>
          ))}
        </ul>
      </SheetContent>
    </Sheet>
  )
}
