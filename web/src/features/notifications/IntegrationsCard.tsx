import { useQuery } from '@tanstack/react-query'
import { BellRing, CalendarDays, Send, Zap, type LucideIcon } from 'lucide-react'
import { ErrorState, Skeleton } from '@/components/ui/feedback'
import { SettingsSection } from '@/features/settings/SettingsPage'
import { cn } from '@/lib/utils'
import { integrationsQuery, type IntegrationsStatus } from './api'

export type Health = 'ok' | 'attention' | 'off'

export interface IntegrationRow {
  id: string
  label: string
  icon: LucideIcon
  health: Health
  status: string
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

/** integrationRows summarises /integrations/status (pure, so it is testable). */
export function integrationRows(s: IntegrationsStatus): IntegrationRow[] {
  const rows: IntegrationRow[] = []
  const t = s.telegram
  rows.push({
    id: 'telegram',
    label: 'Telegram',
    icon: Send,
    health: !t.configured ? 'off' : t.linked ? 'ok' : 'attention',
    status: !t.configured ? 'Not configured' : t.linked ? `Linked · ${plural(t.link_count, 'chat', 'chats')}` : 'Configured, no chat linked',
  })
  const w = s.web_push
  rows.push({
    id: 'web_push',
    label: 'Web push',
    icon: BellRing,
    health: !w.configured ? 'off' : w.subscriptions > 0 ? 'ok' : 'attention',
    status: !w.configured ? 'Off on this server' : w.subscriptions > 0 ? plural(w.subscriptions, 'device', 'devices') : 'No device enabled',
  })
  const p = s.pulse
  rows.push({
    id: 'pulse',
    label: 'Pulse',
    icon: Zap,
    health: !p.enabled ? 'off' : p.connected ? 'ok' : 'attention',
    status: !p.enabled ? 'Not configured' : p.connected ? 'Connected' : 'Not connected',
  })
  const accounts = s.calendar.accounts
  const reauth = accounts.filter((a) => a.status === 'needs_reauth').length
  rows.push({
    id: 'calendar',
    label: 'Calendar',
    icon: CalendarDays,
    health: accounts.length === 0 ? 'off' : reauth > 0 ? 'attention' : 'ok',
    status: accounts.length === 0 ? 'No account connected' : reauth > 0 ? 'Needs reconnecting' : plural(accounts.length, 'account', 'accounts'),
  })
  return rows
}

const DOT: Record<Health, string> = { ok: 'bg-location', attention: 'bg-time', off: 'bg-faint' }

/** IntegrationsCard: one line per integration with a status dot. */
export function IntegrationsCard() {
  const q = useQuery(integrationsQuery)
  return (
    <SettingsSection title="Integrations" description="What this server has set up, and what is connected for you." bare>
      {q.isPending && <Skeleton className="h-[156px] rounded-lg" />}
      {q.isError && (
        <div className="rounded-lg border border-subtle bg-surface">
          <ErrorState title="Could not load integrations" error={q.error} onRetry={() => void q.refetch()} className="py-8" />
        </div>
      )}
      {q.data && (
        <ul aria-label="Integrations" className="divide-y divide-subtle overflow-hidden rounded-lg border border-subtle bg-surface">
          {integrationRows(q.data).map((r) => (
            <li key={r.id} className="flex min-h-[52px] items-center gap-3 px-4 py-2.5">
              <r.icon className="size-4 shrink-0 text-muted" strokeWidth={1.75} aria-hidden="true" />
              <span className="min-w-0 flex-1 truncate text-item text-primary">{r.label}</span>
              <span className="flex shrink-0 items-center gap-2 text-meta font-normal text-secondary">
                <span aria-hidden="true" className={cn('size-2 rounded-full', DOT[r.health])} />
                {r.status}
              </span>
            </li>
          ))}
        </ul>
      )}
    </SettingsSection>
  )
}
