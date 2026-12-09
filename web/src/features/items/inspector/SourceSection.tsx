import * as React from 'react'
import { Bot, ChevronRight, Sparkles, UserRound, Webhook } from 'lucide-react'
import { Tooltip } from '@/components/ui/tooltip'
import type { Item } from '@/lib/api/types'
import { cn } from '@/lib/utils'
import { formatAge, formatFull, formatRelative } from '../dates'
import { sourceAgent } from '../labels'
import { Section } from './Section'

const sourceIcon = { user: UserRound, mcp: Sparkles, pulse: Webhook, telegram: Bot, api: Bot }

/** SourceSection: who captured the item and when, with the raw provenance collapsed. */
export function SourceSection({ item, now }: { item: Item; now: Date }) {
  const [open, setOpen] = React.useState(false)
  const Icon = sourceIcon[item.source]
  const meta = item.source_meta ?? {}
  const hasMeta = Object.keys(meta).length > 0 || !!item.source_event_id
  const raw = JSON.stringify({ source: item.source, ...(item.source_event_id ? { source_event_id: item.source_event_id } : {}), source_meta: meta }, null, 2)
  const id = React.useId()
  return (
    <Section icon={Icon} title="Source">
      <dl className="grid grid-cols-[96px_1fr] gap-x-3 gap-y-1.5 text-[13px]">
        <dt className="text-secondary">Captured by</dt>
        <dd className={cn('min-w-0 truncate', item.source === 'mcp' ? 'text-mcp-fg' : 'text-primary')}>{sourceAgent(item.source, meta)}</dd>
        <dt className="text-secondary">Created</dt>
        <dd className="text-primary">
          <Tooltip content={formatRelative(item.created_at, now)}>
            <time dateTime={item.created_at}>{formatFull(item.created_at)}</time>
          </Tooltip>
        </dd>
        <dt className="text-secondary">Updated</dt>
        <dd className="text-primary">
          <Tooltip content={formatFull(item.updated_at)}>
            <time dateTime={item.updated_at}>{formatAge(item.updated_at, now) === 'now' ? 'Just now' : formatRelative(item.updated_at, now)}</time>
          </Tooltip>
        </dd>
        {item.completed_at && (
          <>
            <dt className="text-secondary">Completed</dt>
            <dd className="text-primary">
              <time dateTime={item.completed_at}>{formatFull(item.completed_at)}</time>
            </dd>
          </>
        )}
      </dl>
      {hasMeta && (
        <div className="mt-3">
          <button
            type="button"
            aria-expanded={open}
            aria-controls={id}
            onClick={() => setOpen((o) => !o)}
            className="-ml-1 flex h-7 items-center gap-1.5 rounded-sm px-1 text-meta text-muted transition-colors hover:text-secondary pointer-coarse:h-10"
          >
            <ChevronRight className={cn('size-3.5 transition-transform duration-150', open && 'rotate-90')} strokeWidth={1.75} aria-hidden="true" />
            Raw metadata
          </button>
          {open && (
            <pre id={id} className="mt-1.5 max-h-64 overflow-auto rounded-md border border-subtle bg-canvas p-3 font-mono text-[12px] leading-[18px] text-secondary">
              {raw}
            </pre>
          )}
        </div>
      )}
    </Section>
  )
}
