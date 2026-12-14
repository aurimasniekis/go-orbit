import * as React from 'react'
import { Link, useRouterState } from '@tanstack/react-router'
import { DndContext, KeyboardSensor, PointerSensor, closestCenter, useSensor, useSensors, type DragEndEvent, type Modifier } from '@dnd-kit/core'
import { SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { ChevronRight, GripVertical, Users } from 'lucide-react'
import { Tooltip } from '@/components/ui/tooltip'
import { resolveStyledIcon } from '@/lib/styled-icon'
import { useSession } from '@/lib/session'
import { setFolderOpen, uiStore, useUI } from '@/lib/ui-store'
import { cn } from '@/lib/utils'
import { useArrange } from './arrange-saver'
import { hasMenu, NodeMenu } from './NodeMenu'
import { ancestorsOf, reorder, type FolderNode, type TreeNode, type ViewNode, type ViewTree } from './tree'
import { useViewTree } from './useViewTree'

/** Rows move up and down only. */
const restrictToVerticalAxis: Modifier = ({ transform }) => ({ ...transform, x: 0 })

const itemClass = (collapsed: boolean) =>
  cn(
    'group relative flex items-center rounded-md text-[14px] font-medium text-secondary transition-colors duration-150 ease-orbit',
    'hover:bg-surface-hover hover:text-primary',
    'data-[status=active]:bg-surface-hover data-[status=active]:text-primary',
    collapsed ? 'size-10 justify-center' : 'h-8 gap-2.5 px-2.5',
  )

/** INDENT_MAX is the deepest indent (px steps stop here; deeper shared folders line up with level 4). */
const INDENT_MAX = 4
const indent = (depth: number) => Math.min(depth, INDENT_MAX) - 1

/** activeIds is the folder or view the current page shows, to open the folders above it. */
function useActiveNode(tree: ViewTree): TreeNode | undefined {
  const path = useRouterState({ select: (s) => s.location.pathname })
  return React.useMemo(() => {
    const folder = /^\/folders\/([^/]+)/.exec(path)
    if (folder) return tree.folders.get(decodeURIComponent(folder[1]!))
    const view = /^\/views\/([^/]+)/.exec(path)
    if (view) return [...tree.views.values()].find((v) => v.view.slug === decodeURIComponent(view[1]!))
    return undefined
  }, [path, tree])
}

/**
 * SidebarViews: your custom views and folders in the sidebar. Folders nest
 * (chevron to open, per device); the name opens the folder page; each row has
 * a "⋯" menu (Move to…, Edit, Share, Delete). Drag a row (or move it with the
 * keyboard from the grip) to reorder it among its siblings: one arrange-views
 * call saves it. Moving between folders is "Move to…". Things inside a folder
 * shared with you are read-only.
 */
export function SidebarViews({ collapsed }: { collapsed: boolean }) {
  const tree = useViewTree()
  const arrange = useArrange()
  const { data: session } = useSession()
  const signedIn = !!session?.user?.id
  const open = useUI((s) => s.openFolders)
  const active = useActiveNode(tree)
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }))

  // The folders above the page you are on open themselves.
  React.useEffect(() => {
    if (!active) return
    for (const f of ancestorsOf(tree, active)) if (!uiStore.state.openFolders[f.id]) setFolderOpen(f.id, true)
  }, [active, tree])

  const name = (id: unknown) => {
    const n = tree.folders.get(String(id)) ?? tree.views.get(String(id))
    return n ? (n.kind === 'folder' ? n.folder.name : n.view.name) : 'item'
  }

  if (collapsed) {
    return (
      <>
        {tree.roots.map((n) => (n.kind === 'folder' ? <RailFolder key={n.id} node={n} /> : <ViewLink key={n.id} node={n} collapsed />))}
      </>
    )
  }

  const onDragEnd = (e: DragEndEvent) => {
    if (!e.over || e.active.id === e.over.id) return
    const a = reorder(tree, String(e.active.id), String(e.over.id))
    if (a) void arrange(a)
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
          onDragEnd: ({ active, over }) => (over ? `${name(active.id)} moved next to ${name(over.id)}.` : 'Dropped.'),
          onDragCancel: ({ active }) => `Moving ${name(active.id)} was cancelled.`,
        },
      }}
    >
      <Rows nodes={tree.roots} tree={tree} open={open} draggable={signedIn} />
    </DndContext>
  )
}

function Rows({ nodes, tree, open, draggable }: { nodes: TreeNode[]; tree: ViewTree; open: Record<string, boolean>; draggable: boolean }) {
  const folders = nodes.filter((n) => n.kind === 'folder')
  const views = nodes.filter((n) => n.kind === 'view')
  const render = (list: TreeNode[]) => (
    <SortableContext items={list.map((n) => n.id)} strategy={verticalListSortingStrategy}>
      {list.map((n) => (n.kind === 'folder' ? <FolderRow key={n.id} node={n} tree={tree} open={open} draggable={draggable} /> : <ViewRow key={n.id} node={n} draggable={draggable} />))}
    </SortableContext>
  )
  return (
    <>
      {render(folders)}
      {render(views)}
    </>
  )
}

/** A parent's children can be arranged by you when the parent is the top level or yours. */
function arrangeable(node: TreeNode, tree: ViewTree): boolean {
  const parent = node.parentId ? tree.folders.get(node.parentId) : null
  return !parent || parent.mine
}

/** GRIP_GAP: the grip sits this far left of where its row's content starts, at every depth. */
const GRIP_GAP = 10

function Grip({ id, label, left, setRef, attributes, listeners, dragging }: { id: string; label: string; left: number; setRef: (el: HTMLElement | null) => void; attributes: object; listeners: object | undefined; dragging: boolean }) {
  return (
    <button
      ref={setRef}
      type="button"
      data-grip={id}
      {...attributes}
      {...listeners}
      aria-label={`Reorder ${label}`}
      style={{ left }}
      className={cn(
        'absolute top-1/2 flex h-6 w-3.5 -translate-y-1/2 cursor-grab touch-none items-center justify-center rounded-sm text-faint opacity-0 transition-opacity',
        'group-hover/v:opacity-100 focus-visible:opacity-100 active:cursor-grabbing pointer-coarse:opacity-60',
        dragging && 'opacity-100',
      )}
    >
      <GripVertical className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
    </button>
  )
}

const menuClass = 'shrink-0 opacity-0 transition-opacity group-hover/v:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100 pointer-coarse:opacity-70'

function FolderRow({ node, tree, open, draggable }: { node: FolderNode; tree: ViewTree; open: Record<string, boolean>; draggable: boolean }) {
  const canDrag = draggable && arrangeable(node, tree)
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id: node.id, disabled: !canDrag })
  const isOpen = !!open[node.id]
  const Icon = resolveStyledIcon(node.folder.icon || 'folder', node.folder.icon_style)
  const hasKids = node.children.length > 0
  const label = node.folder.name
  return (
    <li ref={setNodeRef} style={{ transform: CSS.Transform.toString(transform), transition }} className={cn('group/v relative', isDragging && 'z-10 rounded-md bg-elevated shadow-float')}>
      <div className="relative flex items-center" style={{ paddingLeft: `${indent(node.depth) * 12}px` }}>
        {canDrag && <Grip id={node.id} label={label} left={indent(node.depth) * 12 - GRIP_GAP} setRef={setActivatorNodeRef} attributes={attributes} listeners={listeners} dragging={isDragging} />}
        <button
          type="button"
          aria-expanded={isOpen}
          aria-label={`${isOpen ? 'Collapse' : 'Expand'} ${label}`}
          disabled={!hasKids}
          onClick={() => setFolderOpen(node.id, !isOpen)}
          className="flex size-7 shrink-0 items-center justify-center rounded-sm text-muted transition-colors hover:text-primary disabled:opacity-30 pointer-coarse:size-11"
        >
          <ChevronRight className={cn('size-3.5 transition-transform duration-150', isOpen && 'rotate-90')} strokeWidth={1.75} aria-hidden="true" />
        </button>
        <Link to="/folders/$id" params={{ id: node.id }} className={cn(itemClass(false), 'min-w-0 flex-1 pl-1')} title={node.shareRoot ? 'Shared with you' : undefined}>
          <Icon className="size-4 shrink-0 text-muted transition-colors group-hover:text-secondary group-data-[status=active]:text-accent-fg" strokeWidth={1.75} aria-hidden="true" />
          <span className="min-w-0 flex-1 truncate">{label}</span>
          {node.shareRoot && <Users className="size-3.5 shrink-0 text-muted" strokeWidth={1.75} aria-label="Shared with you" />}
          {node.recipients.length > 0 && <Users className="size-3.5 shrink-0 text-muted" strokeWidth={1.75} aria-label="Shared with others" />}
        </Link>
        {hasMenu(node) && <NodeMenu node={node} className={menuClass} />}
      </div>
      {isOpen && hasKids && (
        <ul aria-label={label} className="flex flex-col gap-px">
          <Rows nodes={node.children} tree={tree} open={open} draggable={draggable} />
        </ul>
      )}
    </li>
  )
}

function ViewRow({ node, draggable }: { node: ViewNode; draggable: boolean }) {
  const canDrag = draggable && node.movable
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id: node.id, disabled: !canDrag })
  return (
    <li ref={setNodeRef} style={{ transform: CSS.Transform.toString(transform), transition }} className={cn('group/v relative', isDragging && 'z-10 rounded-md bg-elevated shadow-float')}>
      <div className="relative flex items-center" style={{ paddingLeft: `${indent(node.depth) * 12 + 28}px` }}>
        {canDrag && <Grip id={node.id} label={node.view.name} left={indent(node.depth) * 12 + 28 - GRIP_GAP} setRef={setActivatorNodeRef} attributes={attributes} listeners={listeners} dragging={isDragging} />}
        <ViewLink node={node} collapsed={false} />
        {hasMenu(node) && <NodeMenu node={node} className={menuClass} />}
      </div>
    </li>
  )
}

function RailFolder({ node }: { node: FolderNode }) {
  const Icon = resolveStyledIcon(node.folder.icon || 'folder', node.folder.icon_style)
  return (
    <li>
      <Tooltip content={`${node.folder.name} · ${node.viewCount === 1 ? '1 view' : `${node.viewCount} views`}`} side="right">
        <Link to="/folders/$id" params={{ id: node.id }} className={itemClass(true)} aria-label={node.folder.name}>
          <Icon className="size-4 shrink-0 text-muted transition-colors group-hover:text-secondary group-data-[status=active]:text-accent-fg" strokeWidth={1.75} aria-hidden="true" />
        </Link>
      </Tooltip>
    </li>
  )
}

function ViewLink({ node, collapsed }: { node: ViewNode; collapsed: boolean }) {
  const view = node.view
  const Icon = resolveStyledIcon(view.icon, view.icon_style)
  const count = view.item_count
  const link = (
    <Link to="/views/$slug" params={{ slug: view.slug }} className={cn(itemClass(collapsed), !collapsed && 'min-w-0 flex-1')} aria-label={collapsed ? (count ? `${view.name}, ${count}` : view.name) : undefined}>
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
