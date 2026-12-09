import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate, useSearch } from '@tanstack/react-router'
import { ArrowRight, CalendarDays, Info, Plus, Server, TriangleExclamationPoint, X } from 'lucide-react'
import * as React from 'react'
import { Button, IconButton } from '@/components/ui/button'
import { ErrorState, Skeleton } from '@/components/ui/feedback'
import { SettingsList, SettingsSection, SettingsPage } from '@/features/settings/SettingsPage'
import { integrationsQuery, notifyKeys } from '@/features/notifications/api'
import { announce } from '@/lib/announce'
import { can, useSession } from '@/lib/session'
import { accountsQuery, calendarAccountsKey, googleConnectHref, type Account } from './api'
import { AccountRow } from './AccountRow'
import { AddCalDAVSheet } from './AddCalDAVSheet'
import { readCallback, type CalendarSearch } from './callback'
import { EditAccountSheet } from './EditAccountSheet'

/** CalendarPage: Settings → Calendar (accounts, adding CalDAV or Google, how it works). */
export function CalendarPage() {
  const qc = useQueryClient()
  const navigate = useNavigate()
  const search = useSearch({ strict: false }) as CalendarSearch
  const { data: s } = useSession()
  const canWrite = can(s, 'items.write')
  const accounts = useQuery(accountsQuery)
  const integrations = useQuery(integrationsQuery)
  const [adding, setAdding] = React.useState(false)
  const [editing, setEditing] = React.useState<Account | null>(null)
  const [callbackError, setCallbackError] = React.useState<string>()

  // Read the Google callback result once, then strip it from the URL.
  const handled = React.useRef('')
  React.useEffect(() => {
    const r = readCallback(search)
    if (!r) return
    const key = `${search.connected ?? ''}|${search.error ?? ''}`
    if (handled.current === key) return
    handled.current = key
    if (r.kind === 'connected') {
      setCallbackError(undefined)
      announce('Google Calendar connected', 'success')
      void qc.invalidateQueries({ queryKey: calendarAccountsKey })
      void qc.invalidateQueries({ queryKey: notifyKeys.integrations })
    } else {
      setCallbackError(r.message)
    }
    void navigate({ to: '/settings/calendar', search: {}, replace: true })
  }, [search, qc, navigate])

  const list = accounts.data ?? []
  const google = integrations.data?.calendar.google.configured

  return (
    <SettingsPage title="Calendar" description="Put items with a time on your own calendar.">
      {callbackError && (
        <div role="alert" className="flex items-start gap-2.5 rounded-lg border border-urgent/25 bg-urgent-soft px-4 py-3 text-[13px] leading-5 text-urgent-fg">
          <TriangleExclamationPoint className="mt-0.5 size-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />
          <p className="min-w-0 flex-1">{callbackError}</p>
          <IconButton label="Dismiss" icon={<X />} size="icon-sm" tooltip={false} onClick={() => setCallbackError(undefined)} />
        </div>
      )}

      <SettingsSection title="Accounts" description="Your own calendar accounts. Nobody else can see or use them." bare>
        {accounts.isPending && <Skeleton className="h-[120px] rounded-lg" />}
        {accounts.isError && (
          <div className="rounded-lg border border-subtle bg-surface">
            <ErrorState title="Could not load your calendars" error={accounts.error} onRetry={() => void accounts.refetch()} className="py-8" />
          </div>
        )}
        {accounts.data && list.length === 0 && (
          // Compact, so the ways to add one (next section) stay above the fold on a phone.
          <div className="flex items-start gap-3 rounded-lg border border-subtle bg-surface px-4 py-3">
            <span className="flex size-9 shrink-0 items-center justify-center rounded-md border border-subtle bg-canvas text-muted">
              <CalendarDays className="size-4" strokeWidth={1.75} aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <p className="text-item text-primary">No calendar connected yet</p>
              <p className="mt-0.5 text-[13px] leading-5 text-muted">Connect one below, then use “Add to calendar” on any item that has a time.</p>
            </div>
          </div>
        )}
        {list.length > 0 && (
          <SettingsList label="Calendar accounts">
            {list.map((a) => (
              <AccountRow key={a.id} account={a} canWrite={canWrite} onEdit={setEditing} />
            ))}
          </SettingsList>
        )}
      </SettingsSection>

      <SettingsSection title="Add an account" bare>
        {!canWrite ? (
          <p className="text-[13px] leading-5 text-muted">Connecting a calendar needs the items.write permission.</p>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="flex flex-col gap-3 rounded-lg border border-subtle bg-surface p-4">
              <div className="flex items-start gap-3">
                <span className="flex size-9 shrink-0 items-center justify-center rounded-md bg-elevated text-secondary">
                  <Server className="size-4" strokeWidth={1.75} aria-hidden="true" />
                </span>
                <div className="min-w-0">
                  <p className="text-item text-primary">CalDAV</p>
                  <p className="mt-0.5 text-[13px] leading-5 text-muted">iCloud, Fastmail, Nextcloud, Radicale and others, with an app password.</p>
                </div>
              </div>
              <Button size="lg" variant={list.length === 0 ? 'primary' : 'secondary'} className="mt-auto w-full sm:w-fit" onClick={() => setAdding(true)}>
                <Plus aria-hidden="true" strokeWidth={1.75} /> Add CalDAV account
              </Button>
            </div>
            <div className="flex flex-col gap-3 rounded-lg border border-subtle bg-surface p-4">
              <div className="flex items-start gap-3">
                <span className="flex size-9 shrink-0 items-center justify-center rounded-md bg-elevated text-secondary">
                  <CalendarDays className="size-4" strokeWidth={1.75} aria-hidden="true" />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-item text-primary">Google Calendar</p>
                  {integrations.isPending && <Skeleton className="mt-2 h-10 rounded-md" />}
                  {integrations.isError && (
                    <p className="mt-0.5 text-[13px] leading-5 text-muted">
                      Could not check whether Google is set up.{' '}
                      <button type="button" className="rounded-xs text-accent-fg underline underline-offset-2 pointer-coarse:min-h-11" onClick={() => void integrations.refetch()}>
                        Try again
                      </button>
                    </p>
                  )}
                  {google === true && <p className="mt-0.5 text-[13px] leading-5 text-muted">Sign in with Google and allow Orbit to write events and list your calendars.</p>}
                  {google === false && (
                    <div className="mt-0.5 text-[13px] leading-5 text-muted">
                      <p>Not set up on this server. An administrator sets these, then restarts Orbit:</p>
                      <pre className="mt-2 rounded-md border border-subtle bg-canvas px-3 py-2 font-mono text-[12px] leading-5 break-all whitespace-pre-wrap text-secondary">
                        {'calendar.google.client_id\ncalendar.google.client_secret_file'}
                      </pre>
                      <p className="mt-1.5">
                        The secret can also come from <code className="font-mono text-[12px] break-all text-secondary">ORBIT_CALENDAR_GOOGLE_CLIENT_SECRET</code>.
                      </p>
                    </div>
                  )}
                </div>
              </div>
              {google === true && (
                <Button asChild size="lg" className="mt-auto w-full sm:w-fit">
                  {/* A full-page navigation: the server redirects to Google's consent screen. */}
                  <a href={googleConnectHref()}>
                    Connect Google Calendar <ArrowRight aria-hidden="true" strokeWidth={1.75} />
                  </a>
                </Button>
              )}
            </div>
          </div>
        )}
      </SettingsSection>

      <SettingsSection title="How it works" bare>
        <div className="flex items-start gap-3 rounded-lg border border-subtle bg-surface p-4 text-[13px] leading-5 text-muted">
          <Info className="mt-0.5 size-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />
          <ul className="flex list-disc flex-col gap-1.5 pl-4 marker:text-muted">
            <li>Sync is one way, from Orbit to your calendar. Orbit never reads your calendar.</li>
            <li>Edits made in the calendar are overwritten the next time the item changes.</li>
            <li>Completing an item marks its event with a ✓. Deleting the item, or removing it from the calendar, deletes the event.</li>
            <li>Disconnecting an account leaves the events already in the calendar.</li>
          </ul>
        </div>
      </SettingsSection>

      <AddCalDAVSheet open={adding} onClose={() => setAdding(false)} />
      <EditAccountSheet account={editing} onClose={() => setEditing(null)} />
    </SettingsPage>
  )
}
