import { Ellipsis, SlidersHorizontal } from 'lucide-react'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { can, useSession } from '@/lib/session'
import { cn } from '@/lib/utils'
import { openLabelKeyEditor } from './editor-store'

/** useCanEditFields: editing label keys needs items.write. */
export function useCanEditFields(): boolean {
  const { data: s } = useSession()
  return can(s, 'items.write')
}

/**
 * FieldNameMenu shows a label key's name as a small menu button ("Edit
 * field…"), for the inspector's Details rows. Without items.write it is the
 * plain name.
 */
export function FieldNameMenu({ labelKey, name, className }: { labelKey: string; name: string; className?: string }) {
  const canEdit = useCanEditFields()
  if (!canEdit) return <span className={className}>{name}</span>
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={`${name}: field options`}
          className={cn('-ml-1 max-w-full truncate rounded-sm px-1 text-left transition-colors hover:bg-surface-hover hover:text-primary data-[state=open]:bg-surface-hover data-[state=open]:text-primary', className)}
        >
          {name}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent>
        <DropdownMenuItem onSelect={() => openLabelKeyEditor(labelKey)}>
          <SlidersHorizontal strokeWidth={1.75} /> Edit field…
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** GroupFieldMenu is the "…" next to a group header when a view groups by a label. */
export function GroupFieldMenu({ labelKey, name }: { labelKey: string; name: string }) {
  const canEdit = useCanEditFields()
  if (!canEdit) return null
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={`${name} group options`}
          className="flex size-8 shrink-0 items-center justify-center rounded-md text-faint transition-colors hover:bg-surface-hover hover:text-primary data-[state=open]:bg-surface-hover data-[state=open]:text-primary pointer-coarse:size-11"
        >
          <Ellipsis className="size-4" strokeWidth={1.75} aria-hidden="true" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent>
        <DropdownMenuItem onSelect={() => openLabelKeyEditor(labelKey)}>
          <SlidersHorizontal strokeWidth={1.75} /> Edit field…
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
