import { useQueryClient } from '@tanstack/react-query'
import { CalendarDays, CircleCheck, KeyRound, Pencil, RefreshCw, Server, TriangleExclamationPoint, Unplug } from 'lucide-react'
import * as React from 'react'
import { Button } from '@/components/ui/button'
import { Chip } from '@/components/ui/chip'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { Spinner } from '@/components/ui/feedback'
import { Meta, SettingsRow } from '@/features/settings/SettingsPage'
import { notifyKeys } from '@/features/notifications/api'
import { announce } from '@/lib/announce'
import { errorMessage } from '@/lib/api/client'
import { qk } from '@/lib/api/queries'
import { formatDateTime } from '@/lib/format'
import { calendarAccountsKey, deleteAccount, googleConnectHref, testAccount, type Account } from './api'
import { accountStatus, linksLabel, providerName } from './status'

type TestState = { kind: 'running' } | { kind: 'ok'; calendars: number } | { kind: 'failed'; message: string }

/** AccountRow: one connected account with its status and actions (test, edit, reconnect, disconnect). */
export function AccountRow({ account, canWrite, onEdit }: { account: Account; canWrite: boolean; onEdit: (a: Account) => void }) {
  const qc = useQueryClient()
  const status = accountStatus(account)
  const google = account.provider === 'google'
  const [test, setTest] = React.useState<TestState>()
  const [disconnecting, setDisconnecting] = React.useState(false)
  const Icon = google ? CalendarDays : Server

  const runTest = async () => {
    setTest({ kind: 'running' })
    try {
      const r = await testAccount(account)
      setTest(r.ok ? { kind: 'ok', calendars: r.calendars } : { kind: 'failed', message: r.error || 'The provider refused the sign-in.' })
    } catch (e) {
      setTest({ kind: 'failed', message: errorMessage(e) })
    }
    // A test can change the status (needs_reauth either way) and the calendar list.
    void qc.invalidateQueries({ queryKey: calendarAccountsKey })
    void qc.invalidateQueries({ queryKey: notifyKeys.integrations })
  }

  const disconnect = async () => {
    try {
      await deleteAccount(account)
    } catch (e) {
      announce(errorMessage(e), 'error')
      throw e
    }
    announce(`${account.display_name} disconnected`)
    await Promise.all([
      qc.invalidateQueries({ queryKey: calendarAccountsKey }),
      qc.invalidateQueries({ queryKey: notifyKeys.integrations }),
      qc.invalidateQueries({ queryKey: qk.items }),
    ])
  }

  const defaultCal = account.default_calendar_name || 'none chosen'
  return (
    <SettingsRow className="sm:items-start">
      <div className="flex min-w-0 flex-1 items-start gap-3">
        <span className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-md bg-elevated text-secondary">
          <Icon className="size-4" strokeWidth={1.75} aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="flex flex-wrap items-center gap-2 text-item text-primary">
            <span className="min-w-0 truncate">{account.display_name}</span>
            <Chip tone={status.tone}>{status.label}</Chip>
          </p>
          <Meta items={[providerName(account.provider), <span key="u" className="break-all">{account.username}</span>, `Default calendar: ${defaultCal}`, linksLabel(account.links)]} />
          {status.error && (
            <p className="mt-2 flex items-start gap-2 text-[13px] leading-5 text-secondary">
              <TriangleExclamationPoint className={status.needsReauth ? 'mt-0.5 size-4 shrink-0 text-time-fg' : 'mt-0.5 size-4 shrink-0 text-urgent-fg'} strokeWidth={1.75} aria-hidden="true" />
              <span className="min-w-0 break-words">{status.error}</span>
            </p>
          )}
          {status.needsReauth && !status.error && (
            <p className="mt-2 text-[13px] leading-5 text-secondary">The provider refused the saved sign-in. Nothing is sent until you {google ? 'reconnect' : 'update the password'}; changes are waiting.</p>
          )}
          <div aria-live="polite" className="empty:hidden">
            {test?.kind === 'running' && (
              <p className="mt-2 flex items-center gap-2 text-[13px] text-muted">
                <Spinner size={14} label="Testing connection" /> Testing connection…
              </p>
            )}
            {test?.kind === 'ok' && (
              <p className="mt-2 flex items-center gap-2 text-[13px] text-location-fg">
                <CircleCheck className="size-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                Connected. {test.calendars === 1 ? '1 calendar' : `${test.calendars} calendars`} found{account.last_checked_at ? ` · checked ${formatDateTime(account.last_checked_at)}` : ''}.
              </p>
            )}
            {test?.kind === 'failed' && (
              <p className="mt-2 flex items-start gap-2 text-[13px] leading-5 text-urgent-fg">
                <TriangleExclamationPoint className="mt-0.5 size-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                <span className="min-w-0 break-words">{test.message}</span>
              </p>
            )}
          </div>
          {canWrite && (
            <div className="mt-3 flex flex-wrap gap-2">
              {status.needsReauth &&
                (google ? (
                  <Button asChild variant="primary" className="pointer-coarse:h-11">
                    <a href={googleConnectHref(account.id)}>
                      <RefreshCw aria-hidden="true" strokeWidth={1.75} /> Reconnect
                    </a>
                  </Button>
                ) : (
                  <Button variant="primary" className="pointer-coarse:h-11" onClick={() => onEdit(account)}>
                    <KeyRound aria-hidden="true" strokeWidth={1.75} /> Update password
                  </Button>
                ))}
              <Button className="pointer-coarse:h-11" onClick={() => void runTest()} disabled={test?.kind === 'running'} aria-label={`Test connection for ${account.display_name}`}>
                Test connection
              </Button>
              <Button className="pointer-coarse:h-11" onClick={() => onEdit(account)} aria-label={`Edit ${account.display_name}`}>
                <Pencil aria-hidden="true" strokeWidth={1.75} /> Edit
              </Button>
              <Button variant="danger" className="pointer-coarse:h-11" onClick={() => setDisconnecting(true)} aria-label={`Disconnect ${account.display_name}`}>
                <Unplug aria-hidden="true" strokeWidth={1.75} /> Disconnect
              </Button>
            </div>
          )}
        </div>
      </div>
      <ConfirmDialog
        open={disconnecting}
        onOpenChange={setDisconnecting}
        title={`Disconnect ${account.display_name}?`}
        description={`Orbit stops updating this calendar${google ? ' and revokes its access at Google' : ''}, and forgets how items map to events. Events already in the calendar stay there. To remove them, take the items off the calendar first.`}
        confirmLabel="Disconnect"
        tone="danger"
        onConfirm={disconnect}
      />
    </SettingsRow>
  )
}
