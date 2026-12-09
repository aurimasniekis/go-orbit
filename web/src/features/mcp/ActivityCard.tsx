import { useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { Activity, Lock, RefreshCw } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { EmptyState, ErrorState, Skeleton } from '@/components/ui/feedback'
import { SettingsList, SettingsRow, SettingsSection } from '@/features/settings/SettingsPage'
import type { AuditEntry } from '@/lib/api/types'
import { formatDateTime } from '@/lib/format'
import { activityQuery, toolsQuery } from './api'
import { toolNames } from './tools'

const OUTCOME: Record<string, { label: string; tone: 'neutral' | 'urgent' | 'time' }> = {
  success: { label: 'Success', tone: 'neutral' },
  failure: { label: 'Failed', tone: 'urgent' },
  denied: { label: 'Denied', tone: 'time' },
}

/** itemId finds the item an entry is about, when it names one. */
export function itemId(e: AuditEntry): string | undefined {
  if (e.target_kind === 'item' && e.target_id) return e.target_id
  const d = e.details as { item_id?: unknown } | null
  return typeof d?.item_id === 'string' && d.item_id.startsWith('itm_') ? d.item_id : undefined
}

/** ActivityCard shows what assistants did: audit entries written on the MCP channel. */
export function ActivityCard({ canRead }: { canRead: boolean }) {
  const q = useInfiniteQuery({ ...activityQuery, enabled: canRead })
  const tools = useQuery(toolsQuery)
  const names = toolNames(tools.data ?? [])
  const entries = q.data?.pages.flatMap((p) => p.items) ?? []
  return (
    <SettingsSection
      title="Activity"
      description="Changes assistants made, newest first. Reads are not logged."
      bare
      actions={
        canRead && (
          <Button size="md" variant="ghost" onClick={() => void q.refetch()} disabled={q.isFetching} aria-label="Refresh activity" className="pointer-coarse:h-11">
            <RefreshCw aria-hidden="true" className={q.isFetching ? 'animate-spin' : undefined} /> Refresh
          </Button>
        )
      }
    >
      {!canRead && (
        <p className="flex items-start gap-2 rounded-lg border border-subtle bg-surface p-4 text-[13px] leading-5 text-muted">
          <Lock className="mt-0.5 size-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />
          Assistant activity needs the audit.read permission, which your account does not have.
        </p>
      )}
      {canRead && q.isPending && (
        <div className="flex flex-col gap-2" aria-busy="true">
          <Skeleton className="h-14 rounded-lg" />
          <Skeleton className="h-14 rounded-lg" />
          <Skeleton className="h-14 rounded-lg" />
        </div>
      )}
      {canRead && q.isError && (
        <div className="rounded-lg border border-subtle bg-surface">
          <ErrorState title="Could not load activity" error={q.error} onRetry={() => void q.refetch()} className="py-10" />
        </div>
      )}
      {canRead && q.data && entries.length === 0 && (
        <div className="rounded-lg border border-dashed border-default">
          <EmptyState icon={Activity} title="No assistant activity yet." description="When an assistant captures or changes something, it shows up here." className="py-10" />
        </div>
      )}
      {entries.length > 0 && (
        <>
          <SettingsList label="Assistant activity">
            {entries.map((e) => (
              <ActivityRow key={e.id} e={e} tool={e.action === 'api.write' ? (names.get(e.target_id ?? '') ?? e.target_id ?? e.action) : e.action} />
            ))}
          </SettingsList>
          {q.hasNextPage && (
            <div className="mt-3 flex justify-center">
              <Button size="lg" onClick={() => void q.fetchNextPage()} disabled={q.isFetchingNextPage}>
                {q.isFetchingNextPage ? 'Loading…' : 'Show older'}
              </Button>
            </div>
          )}
        </>
      )}
    </SettingsSection>
  )
}

function ActivityRow({ e, tool }: { e: AuditEntry; tool: string }) {
  const outcome = OUTCOME[e.outcome] ?? { label: e.outcome, tone: 'neutral' as const }
  const item = itemId(e)
  const d = e.details as { method?: string; path?: string } | null
  const target = item ? undefined : d?.method && d?.path ? `${d.method} ${d.path}` : e.target_id ? `${e.target_kind ?? 'target'} ${e.target_id}` : undefined
  return (
    <SettingsRow className="sm:gap-3">
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <code className="font-mono text-[13px] text-primary">{tool}</code>
          <Badge tone={outcome.tone}>{outcome.label}</Badge>
        </p>
        <p className="mt-0.5 truncate text-meta font-normal text-muted">
          {item ? (
            <Link to="/today" search={{ item }} className="inline-flex min-h-6 items-center font-mono text-accent-fg hover:underline pointer-coarse:min-h-11">
              Open item {item}
            </Link>
          ) : (
            <span className="font-mono">{target ?? 'No target'}</span>
          )}
        </p>
      </div>
      <time dateTime={e.at} className="shrink-0 font-mono text-micro text-muted tabular">
        {formatDateTime(e.at)}
      </time>
    </SettingsRow>
  )
}
