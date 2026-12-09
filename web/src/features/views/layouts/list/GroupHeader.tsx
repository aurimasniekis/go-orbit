import { ChevronRight } from 'lucide-react'
import { toneDot } from '@/components/ui/chip'
import { keyName } from '@/features/items/labels'
import { GroupFieldMenu } from '@/features/labels/EditFieldMenu'
import type { LabelKey } from '@/lib/api/types'
import { cn } from '@/lib/utils'
import type { ItemGroup } from '../../grouping'

/** groupField names the label key a view groups by ("labels.urgency"), for the header's "Edit field…". */
export function groupField(groupBy: string, labelKeys: Map<string, LabelKey>): { key: string; name: string } | undefined {
  if (!groupBy.startsWith('labels.')) return undefined
  const key = groupBy.slice(7)
  return { key, name: keyName(key, labelKeys.get(key)) }
}

/** GroupHeader (DESIGN.md "Group header"): coloured dot, display name, count; collapsible. Grouped by a label, a menu edits the field. */
export function GroupHeader({ group, collapsed, onToggle, first, field }: { group: ItemGroup; collapsed: boolean; onToggle: () => void; first?: boolean; field?: { key: string; name: string } }) {
  return (
    <h2 className={cn('flex items-center gap-0.5', first ? 'pt-0' : 'pt-5', 'pb-2')}>
      <button
        type="button"
        aria-expanded={!collapsed}
        onClick={onToggle}
        className="group/gh -ml-1.5 flex h-8 items-center gap-2 rounded-md pr-2 pl-1.5 text-section text-primary transition-colors hover:bg-surface-hover pointer-coarse:h-11"
      >
        <ChevronRight
          className={cn('size-3.5 text-muted transition-transform duration-150 ease-orbit', !collapsed && 'rotate-90')}
          strokeWidth={1.75}
          aria-hidden="true"
        />
        <span aria-hidden="true" className={cn('size-2 rounded-full', toneDot[group.tone])} />
        <span>{group.name}</span>{' '}
        <span className="font-mono text-micro font-medium text-muted tabular">
          {group.items.length}
          <span className="sr-only">{group.items.length === 1 ? ' item' : ' items'}</span>
        </span>
      </button>
      {field && <GroupFieldMenu labelKey={field.key} name={group.name} />}
    </h2>
  )
}
