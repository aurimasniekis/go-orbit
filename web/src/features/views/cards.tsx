import { Link } from '@tanstack/react-router'
import { Users } from 'lucide-react'
import { resolveStyledIcon } from '@/lib/styled-icon'
import { Preview, layoutName } from './editor/LayoutPicker'
import { hasMenu, NodeMenu } from './NodeMenu'
import type { FolderNode, ViewNode } from './tree'

export const card =
  'group flex min-h-[76px] flex-col gap-2 rounded-lg border border-subtle bg-surface p-3 transition-colors duration-150 ease-orbit hover:border-default hover:bg-surface-hover active:bg-surface-hover data-[status=active]:border-accent/50'

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`

/** FolderCard: a folder as a card (icon, name, what is inside) with its "⋯" menu always visible. */
export function FolderCard({ node }: { node: FolderNode }) {
  const Icon = resolveStyledIcon(node.folder.icon || 'folder', node.folder.icon_style)
  const counts = [plural(node.viewCount, 'view'), node.folderCount > 0 ? plural(node.folderCount, 'folder') : null].filter(Boolean).join(' · ')
  return (
    <li className="relative">
      <Link to="/folders/$id" params={{ id: node.id }} className={`${card} flex-row items-center gap-3 ${hasMenu(node) ? 'pr-12' : ''}`}>
        <span className="flex size-10 shrink-0 items-center justify-center rounded-md bg-elevated text-accent-fg">
          <Icon className="size-5" strokeWidth={1.75} aria-hidden="true" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1.5">
            <span className="truncate text-[15px] leading-5 font-medium text-primary">{node.folder.name}</span>
            {(node.shareRoot || node.recipients.length > 0) && <Users className="size-3.5 shrink-0 text-muted" strokeWidth={1.75} aria-label={node.shareRoot ? 'Shared with you' : 'Shared with others'} />}
          </span>
          <span className="mt-0.5 block truncate text-meta font-normal text-muted">{counts}</span>
        </span>
      </Link>
      <NodeMenu node={node} className="absolute top-1/2 right-1.5 -translate-y-1/2" />
    </li>
  )
}

/** ViewCard: a custom view as a card (layout drawing, name, description, item count) with its "⋯" menu. */
export function ViewCard({ node }: { node: ViewNode }) {
  const v = node.view
  const Icon = resolveStyledIcon(v.icon, v.icon_style)
  return (
    <li className="relative">
      <Link to="/views/$slug" params={{ slug: v.slug }} className={`${card} flex-row items-center gap-3 ${hasMenu(node) ? 'pr-12' : ''}`}>
        <Preview layout={v.layout} className="h-14 w-20 shrink-0" />
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-2">
            <Icon className="size-4 shrink-0 text-accent-fg" strokeWidth={1.75} aria-hidden="true" />
            <span className="truncate text-[15px] leading-5 font-medium text-primary">{v.name}</span>
          </span>
          <span className="mt-0.5 block truncate text-meta font-normal text-muted">{v.description || layoutName(v.layout)}</span>
        </span>
        {v.item_count > 0 && <span className="font-mono text-meta text-muted tabular">{v.item_count}</span>}
      </Link>
      <NodeMenu node={node} className="absolute top-1/2 right-1.5 -translate-y-1/2" />
    </li>
  )
}
