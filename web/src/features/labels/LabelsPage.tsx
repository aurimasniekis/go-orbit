import { useQuery } from '@tanstack/react-query'
import { ChevronRight, Plus, Tags } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { toneDot } from '@/components/ui/chip'
import { EmptyState, ErrorState, Skeleton } from '@/components/ui/feedback'
import { colorTone } from '@/features/items/labels'
import { SettingsPage } from '@/features/settings/SettingsPage'
import type { LabelKey } from '@/lib/api/types'
import { resolveStyledIcon } from '@/lib/styled-icon'
import { can, useSession } from '@/lib/session'
import { cn } from '@/lib/utils'
import { labelKeysWithValuesQuery } from './api'
import { openLabelKeyEditor } from './editor-store'
import { typeName, undefinedValues } from './model'

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

/**
 * LabelsPage (Settings → Labels & fields) lists the household's label keys,
 * the custom fields on items: icon, name, key, type, choices and how many
 * items carry each. A row opens the editor sheet.
 */
export function LabelsPage() {
  // Counts and values in use change with every item: always ask on arrival (the restored offline copy may be old).
  const q = useQuery({ ...labelKeysWithValuesQuery, refetchOnMount: 'always' })
  const { data: s } = useSession()
  const canWrite = can(s, 'items.write')
  const keys = [...(q.data ?? [])].sort((a, b) => a.position - b.position || a.key.localeCompare(b.key))
  const newButton = canWrite ? (
    <Button variant="primary" onClick={() => openLabelKeyEditor(null)}>
      <Plus aria-hidden="true" strokeWidth={1.75} /> New field
    </Button>
  ) : undefined
  return (
    <SettingsPage
      title="Labels & fields"
      description="Custom fields items can carry, like urgency, store or budget. Type key=value when capturing; a field's choices set their colours and the order of groups and sorting."
      actions={q.data && q.data.length === 0 ? undefined : newButton}
    >
      {q.isPending && (
        <div className="flex flex-col gap-2" aria-busy="true">
          <Skeleton className="h-16 rounded-lg" />
          <Skeleton className="h-16 rounded-lg" />
          <Skeleton className="h-16 rounded-lg" />
        </div>
      )}
      {q.isError && <ErrorState title="Could not load fields" error={q.error} onRetry={() => void q.refetch()} />}
      {q.data && q.data.length === 0 && (
        <div className="rounded-lg border border-dashed border-default">
          <EmptyState icon={Tags} title="No fields yet." description="Add one here, or type a label like store=rimi when capturing and it appears here to set up." action={newButton} />
        </div>
      )}
      {keys.length > 0 && (
        <ul aria-label="Fields" className="divide-y divide-subtle overflow-hidden rounded-lg border border-subtle bg-surface">
          {keys.map((k) => (
            <li key={k.id}>
              <KeyRow k={k} />
            </li>
          ))}
        </ul>
      )}
    </SettingsPage>
  )
}

function KeyRow({ k }: { k: LabelKey }) {
  const Icon = resolveStyledIcon(k.icon || 'tag', k.icon_style)
  const pending = k.id.startsWith('lbk_pending_')
  const unlisted = k.type === 'enum' ? undefinedValues(k, k.values).length : 0
  return (
    <button
      type="button"
      onClick={() => openLabelKeyEditor(k.key)}
      disabled={pending}
      aria-label={`${k.name}, ${typeName(k.type)}, ${plural(k.item_count, 'item')}. Edit`}
      className="flex w-full items-center gap-3 px-4 py-3 text-left transition-colors duration-150 ease-orbit hover:bg-surface-hover focus-visible:bg-surface-hover focus-visible:outline-none disabled:opacity-60"
      data-label-key={k.key}
    >
      <span className="flex size-9 shrink-0 items-center justify-center rounded-md bg-elevated text-secondary">
        <Icon className="size-4" strokeWidth={1.75} aria-hidden="true" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="truncate text-item text-primary">{k.name}</span>
          <code className="rounded-xs bg-elevated px-1.5 py-px font-mono text-micro text-secondary">{k.key}</code>
          <Badge>{typeName(k.type)}</Badge>
        </span>
        <span className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-meta font-normal text-muted">
          {k.type === 'enum' && k.values.length > 0 && (
            <span className="flex items-center gap-1" aria-hidden="true">
              {k.values.slice(0, 8).map((v) => (
                <span key={v.value} className={cn('size-2 rounded-full', toneDot[colorTone(v.color)])} />
              ))}
            </span>
          )}
          {k.type === 'enum' && <span>{plural(k.values.length, 'choice')}</span>}
          {k.type !== 'enum' && <span>{plural(k.known_values?.length ?? 0, 'value')} in use</span>}
          <span aria-hidden="true">·</span>
          <span>{plural(k.item_count, 'item')}</span>
          {unlisted > 0 && (
            <>
              <span aria-hidden="true">·</span>
              <span className="text-time-fg">{plural(unlisted, 'value')} not listed</span>
            </>
          )}
        </span>
      </span>
      <ChevronRight className="size-4 shrink-0 text-muted" strokeWidth={1.75} aria-hidden="true" />
    </button>
  )
}
