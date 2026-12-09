import * as React from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { BellRing, Send, Zap } from 'lucide-react'
import { ErrorState, Skeleton } from '@/components/ui/feedback'
import { Switch } from '@/components/ui/switch'
import { SettingsSection } from '@/features/settings/SettingsPage'
import { announce } from '@/lib/announce'
import { ApiError, errorMessage } from '@/lib/api/client'
import { can, useSession } from '@/lib/session'
import { integrationsQuery, notifyKeys, preferencesQuery, savePreferences, type Preferences, type PreferencesInput } from './api'

type Channel = 'web_push' | 'telegram' | 'pulse'

interface Row {
  id: Channel
  label: string
  icon: typeof BellRing
  description: string
  note?: { text: string; tone: 'muted' | 'time' }
}

/**
 * ChannelsCard switches whole channels on or off for the account
 * (get / update-notification-preferences). The contract has no per-kind
 * preferences: every reminder goes to every channel that is on. Pulse is a
 * default for new reminders only (reminder.fired is always published).
 */
export function ChannelsCard() {
  const qc = useQueryClient()
  const { data: s } = useSession()
  const canWrite = can(s, 'items.write')
  const prefs = useQuery(preferencesQuery)
  const integrations = useQuery(integrationsQuery)
  const save = useMutation({
    mutationFn: ({ next, revision }: { next: PreferencesInput; revision: number }) => savePreferences(next, revision),
    onMutate: async ({ next }) => {
      await qc.cancelQueries({ queryKey: notifyKeys.preferences })
      const before = qc.getQueryData<Preferences>(notifyKeys.preferences)
      if (before) qc.setQueryData<Preferences>(notifyKeys.preferences, { ...before, ...next })
      return { before }
    },
    onSuccess: (p) => {
      qc.setQueryData(notifyKeys.preferences, p)
      announce('Notification channels saved.', 'success')
    },
    onError: (e, _v, ctx) => {
      if (ctx?.before) qc.setQueryData(notifyKeys.preferences, ctx.before)
      if (e instanceof ApiError && e.status === 412) {
        announce('These settings changed on another device. Showing the latest.', 'info')
        void qc.invalidateQueries({ queryKey: notifyKeys.preferences })
      } else announce(errorMessage(e), 'error')
    },
  })

  const toggle = (ch: Channel, on: boolean) => {
    const p = prefs.data
    if (!p) return
    save.mutate({ next: { telegram: p.telegram, web_push: p.web_push, pulse: p.pulse, [ch]: on }, revision: p.revision })
  }

  const i = integrations.data
  const rows: Row[] = [
    {
      id: 'web_push',
      label: 'Web push',
      icon: BellRing,
      description: 'Browsers and apps you enable below.',
      note: i && !i.web_push.configured ? { text: 'Off on this server', tone: 'muted' } : i && i.web_push.subscriptions === 0 ? { text: 'No device yet', tone: 'time' } : undefined,
    },
    {
      id: 'telegram',
      label: 'Telegram',
      icon: Send,
      description: 'Your linked Telegram chats.',
      note: i && !i.telegram.configured ? { text: 'Not set up on this server', tone: 'muted' } : i && !i.telegram.linked ? { text: 'No chat linked yet', tone: 'time' } : undefined,
    },
    {
      id: 'pulse',
      label: 'Pulse',
      icon: Zap,
      description: 'New reminders include Pulse, so your automations hear when they fire.',
      note: i && !i.pulse.enabled ? { text: 'Off on this server', tone: 'muted' } : undefined,
    },
  ]

  return (
    <SettingsSection title="Channels" description="Each reminder goes to every channel that is on." bare>
      {prefs.isPending && <Skeleton className="h-[178px] rounded-lg" />}
      {prefs.isError && (
        <div className="rounded-lg border border-subtle bg-surface">
          <ErrorState title="Could not load your channels" error={prefs.error} onRetry={() => void prefs.refetch()} className="py-8" />
        </div>
      )}
      {prefs.data && (
        <ul aria-label="Notification channels" className="divide-y divide-subtle overflow-hidden rounded-lg border border-subtle bg-surface">
          {rows.map((r) => (
            <ChannelRow key={r.id} row={r} checked={prefs.data[r.id]} disabled={!canWrite || save.isPending} onChange={(on) => toggle(r.id, on)} />
          ))}
        </ul>
      )}
    </SettingsSection>
  )
}

function ChannelRow({
  row,
  checked,
  disabled,
  onChange,
}: {
  row: Row
  checked: boolean
  disabled: boolean
  onChange: (on: boolean) => void
}) {
  const id = React.useId()
  return (
    <li className="flex min-h-[60px] items-center gap-3 px-4 py-3">
      <span className="flex size-9 shrink-0 items-center justify-center rounded-md bg-elevated text-secondary">
        <row.icon className="size-4" strokeWidth={1.75} aria-hidden="true" />
      </span>
      <div className="min-w-0 flex-1">
        <label htmlFor={id} className="block text-item text-primary">
          {row.label}
        </label>
        <p id={`${id}-d`} className="text-[13px] leading-5 text-muted">
          {row.description}
          {row.note && <span className={row.note.tone === 'time' ? 'text-time-fg' : undefined}> · {row.note.text}</span>}
        </p>
      </div>
      <Switch id={id} checked={checked} disabled={disabled} onCheckedChange={onChange} aria-describedby={`${id}-d`} />
    </li>
  )
}
