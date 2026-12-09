import { useNavigate } from '@tanstack/react-router'
import { ArrowRightLeft, Ellipsis, FolderPlus, FolderOpen, Pencil, Plus, Share2, SlidersHorizontal, Trash2 } from 'lucide-react'
import { IconButton } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { cn } from '@/lib/utils'
import { openEditView } from './editor/editor-store'
import { openDeleteFolder, openEditFolder, openMoveTo, openNewFolder, openShareFolder } from './folder-dialogs'
import { openNewView } from './new-view'
import { MAX_DEPTH, type TreeNode } from './tree'

/** nodeActions tells whether a node has any menu: yours (everything), a shared folder you placed (Move to…), nothing inside a share. */
export function hasMenu(node: TreeNode): boolean {
  return node.kind === 'folder' ? node.mine || node.shareRoot : node.mine || node.movable
}

/**
 * NodeMenu is the "⋯" menu of a folder or view row, card or page header:
 * Open, Edit, Share…, New view here, New folder here, Move to…, Delete.
 * Things inside a folder shared with you are read-only and have no menu.
 */
export function NodeMenu({ node, className, align = 'end' }: { node: TreeNode; className?: string; align?: 'start' | 'end' }) {
  const navigate = useNavigate()
  if (!hasMenu(node)) return null
  const name = node.kind === 'folder' ? node.folder.name : node.view.name
  const open = () => void (node.kind === 'folder' ? navigate({ to: '/folders/$id', params: { id: node.id } }) : navigate({ to: '/views/$slug', params: { slug: node.view.slug } }))
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <IconButton label={`Actions for ${name}`} icon={<Ellipsis />} size="icon-sm" tooltip={false} className={cn('pointer-coarse:size-11', className)} />
      </DropdownMenuTrigger>
      <DropdownMenuContent align={align} className="w-56">
        <DropdownMenuItem onSelect={open}>
          <FolderOpen strokeWidth={1.75} /> Open
        </DropdownMenuItem>
        {node.kind === 'folder' && node.mine && (
          <>
            <DropdownMenuItem onSelect={() => openEditFolder(node.folder)}>
              <Pencil strokeWidth={1.75} /> Edit folder
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => openShareFolder(node.folder)}>
              <Share2 strokeWidth={1.75} /> Share…
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => openNewView(node.id)}>
              <Plus strokeWidth={1.75} /> New view here
            </DropdownMenuItem>
            <DropdownMenuItem disabled={node.depth >= MAX_DEPTH} onSelect={() => openNewFolder(node.id)}>
              <FolderPlus strokeWidth={1.75} /> New folder here
            </DropdownMenuItem>
          </>
        )}
        {node.kind === 'view' && node.mine && (
          <DropdownMenuItem onSelect={() => openEditView(node.view)}>
            <SlidersHorizontal strokeWidth={1.75} /> Edit view
          </DropdownMenuItem>
        )}
        {(node.kind === 'folder' ? node.mine || node.shareRoot : node.movable) && (
          <DropdownMenuItem onSelect={() => openMoveTo(node)}>
            <ArrowRightLeft strokeWidth={1.75} /> Move to…
          </DropdownMenuItem>
        )}
        {node.kind === 'folder' && node.mine && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem destructive onSelect={() => openDeleteFolder(node)}>
              <Trash2 strokeWidth={1.75} /> Delete…
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
