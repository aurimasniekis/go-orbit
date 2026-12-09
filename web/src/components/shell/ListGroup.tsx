import * as React from 'react'
import { Link } from '@tanstack/react-router'
import type { LucideIcon } from 'lucide-react'
import { ChevronRight } from 'lucide-react'
import { cn } from '@/lib/utils'

/** ListGroup is an inset grouped list (phone menus: Views, More, Settings). */
export function ListGroup({ label, children, className }: { label?: string; children: React.ReactNode; className?: string }) {
  const id = React.useId()
  return (
    <section aria-labelledby={label ? id : undefined} className={className}>
      {label && (
        <h2 id={id} className="mb-2 px-1 text-micro text-muted">
          {label}
        </h2>
      )}
      <ul className="divide-y divide-subtle overflow-hidden rounded-lg border border-subtle bg-surface">{children}</ul>
    </section>
  )
}

interface ListRowProps {
  label: string
  icon: LucideIcon
  description?: string
  count?: number
  to?: string
  onClick?: () => void
  muted?: boolean
  destructive?: boolean
}

/** ListRow: 52 px row with an icon tile, label, optional count and a chevron for links. */
export function ListRow({ label, icon: Icon, description, count, to, onClick, muted, destructive }: ListRowProps) {
  const inner = (
    <>
      <span
        className={cn(
          'flex size-8 shrink-0 items-center justify-center rounded-md',
          destructive ? 'bg-urgent-soft text-urgent-fg' : muted ? 'bg-transparent text-muted' : 'bg-elevated text-secondary group-data-[status=active]:text-accent-fg',
        )}
      >
        <Icon className="size-4" strokeWidth={1.75} aria-hidden="true" />
      </span>
      <span className="min-w-0 flex-1">
        <span className={cn('block truncate text-[15px] leading-5 md:text-[14px]', destructive ? 'text-urgent-fg' : muted ? 'text-muted' : 'text-primary')}>{label}</span>
        {description && <span className="block truncate text-meta font-normal text-muted">{description}</span>}
      </span>
      {count !== undefined && count > 0 && <span className="font-mono text-meta text-muted tabular">{count}</span>}
      {to && <ChevronRight className="size-4 shrink-0 text-faint" aria-hidden="true" />}
    </>
  )
  const cls = cn(
    'group flex min-h-[52px] w-full items-center gap-3 px-3 py-2 text-left transition-colors duration-150 ease-orbit hover:bg-surface-hover active:bg-surface-hover',
    'data-[status=active]:bg-surface-hover',
  )
  return (
    <li>
      {to ? (
        // eslint-disable-next-line @typescript-eslint/no-explicit-any -- data-driven paths
        <Link to={to as any} className={cls}>
          {inner}
        </Link>
      ) : (
        <button type="button" onClick={onClick} className={cls}>
          {inner}
        </button>
      )}
    </li>
  )
}
