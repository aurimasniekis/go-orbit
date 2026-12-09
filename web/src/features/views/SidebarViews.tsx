import * as React from 'react'
import { Link } from '@tanstack/react-router'
import { DndContext, KeyboardSensor, PointerSensor, closestCenter, useSensor, useSensors, type DragEndEvent, type Modifier } from '@dnd-kit/core'
import { SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { GripVertical } from 'lucide-react'
import { Tooltip } from '@/components/ui/tooltip'
import type { View } from '@/lib/api/types'
import { resolveIcon } from '@/lib/icons'
import { useSession } from '@/lib/session'
import { cn } from '@/lib/utils'
import { useViews } from './useViews'
import { reorderIds, useSaveViewOrder } from './view-order'

/** Views move up and down only. */
const restrictToVerticalAxis: Modifier = ({ transform }) => ({ ...transform, x: 0 })

const itemClass = (collapsed: boolean) =>
  cn(
    'group relative flex items-center rounded-md text-[14px] font-medium text-secondary transition-colors duration-150 ease-orbit',
    'hover:bg-surface-hover hover:text-primary',
    'data-[status=active]:bg-surface-hover data-[status=active]:text-primary',
    collapsed ? 'size-10 justify-center' : 'h-8 gap-2.5 px-2.5',
  )

/**
 * SidebarViews: the custom views in the sidebar, in their saved order
 * (position, then name). Drag a view (or move it with the keyboard from the
 * grip) to reorder: one order-views call saves the whole order. Your own
 * views move for everyone who sees them, views shared with you for you only.
 */
export function SidebarViews({ collapsed }: { collapsed: boolean }) {
  const views = useViews()
  const saveOrder = useSaveViewOrder()
  const { data: session } = useSession()
  const signedIn = !!session?.user?.id
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }))
  const list = views.custom
  const ids = React.useMemo(() => list.map((v) => v.id), [list])
  const name = (id: unknown) => list.find((v) => v.id === id)?.name ?? 'view'

  if (collapsed) {
    return (
      <>
        {list.map((v) => (
          <ViewLink key={v.id} view={v} collapsed />
        ))}
      </>
    )
  }

  const onDragEnd = (e: DragEndEvent) => {
    if (!e.over || e.active.id === e.over.id) return
    const ids = reorderIds(list, String(e.active.id), String(e.over.id))
    if (ids) void saveOrder(ids)
  }

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      modifiers={[restrictToVerticalAxis]}
      onDragEnd={onDragEnd}
      accessibility={{
        // The live region and instructions go to the body: they must not sit inside the list.
        container: typeof document === 'undefined' ? undefined : document.body,
        announcements: {
          onDragStart: ({ active }) => `Picked up ${name(active.id)}.`,
          onDragOver: ({ active, over }) => (over ? `${name(active.id)} is over ${name(over.id)}.` : ''),
          onDragEnd: ({ active, over }) => (over ? `${name(active.id)} moved to position ${ids.indexOf(String(over.id)) + 1} of ${ids.length}.` : 'Dropped.'),
          onDragCancel: ({ active }) => `Moving ${name(active.id)} was cancelled.`,
        },
      }}
    >
      <SortableContext items={ids} strategy={verticalListSortingStrategy}>
        {list.map((v) => (
          <SortableViewLink key={v.id} view={v} draggable={signedIn} />
        ))}
      </SortableContext>
    </DndContext>
  )
}

function SortableViewLink({ view, draggable }: { view: View; draggable: boolean }) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id: view.id, disabled: !draggable })
  return (
    <li ref={setNodeRef} style={{ transform: CSS.Transform.toString(transform), transition }} className={cn('group/v relative', isDragging && 'z-10 rounded-md bg-elevated shadow-float')}>
      <ViewLink view={view} collapsed={false} />
      {draggable && (
        <button
          ref={setActivatorNodeRef}
          type="button"
          {...attributes}
          {...listeners}
          aria-label={`Reorder ${view.name}`}
          className={cn(
            'absolute top-1/2 -left-2.5 flex h-6 w-3.5 -translate-y-1/2 cursor-grab touch-none items-center justify-center rounded-sm text-faint opacity-0 transition-opacity',
            'group-hover/v:opacity-100 focus-visible:opacity-100 active:cursor-grabbing pointer-coarse:opacity-60',
            isDragging && 'opacity-100',
          )}
        >
          <GripVertical className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
        </button>
      )}
    </li>
  )
}

function ViewLink({ view, collapsed }: { view: View; collapsed: boolean }) {
  const Icon = resolveIcon(view.icon)
  const count = view.item_count
  const link = (
    <Link to="/views/$slug" params={{ slug: view.slug }} className={itemClass(collapsed)} aria-label={collapsed ? (count ? `${view.name}, ${count}` : view.name) : undefined}>
      <Icon className="size-4 shrink-0 text-muted transition-colors group-hover:text-secondary group-data-[status=active]:text-accent-fg" strokeWidth={1.75} aria-hidden="true" />
      {!collapsed && <span className="min-w-0 flex-1 truncate">{view.name}</span>}
      {!collapsed && count > 0 && <span className="font-mono text-micro text-muted tabular group-data-[status=active]:text-secondary">{count}</span>}
      {collapsed && count > 0 && <span aria-hidden="true" className="absolute top-1.5 right-1.5 size-1.5 rounded-full bg-accent" />}
    </Link>
  )
  if (!collapsed) return link
  return (
    <li>
      <Tooltip content={count ? `${view.name} · ${count}` : view.name} side="right">
        {link}
      </Tooltip>
    </li>
  )
}
