import * as React from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { CalendarDays, CalendarPlus, ExternalLink, TriangleExclamationPoint } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Chip, type ChipTone } from '@/components/ui/chip'
import { NativeSelect } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { announce } from '@/lib/announce'
import { errorMessage } from '@/lib/api/client'
import { qk } from '@/lib/api/queries'
import type { Item } from '@/lib/api/types'
import { findCachedItem, patchItemInCaches, storeServerItem } from '../cache'
import {
  calendarBlocker,
  isSettling,
  promoteItem,
  readCalendar,
  unpromoteItem,
  useCalendarAccounts,
  type CalendarAccount,
  type CalendarLink,
  type CalendarSyncState,
} from './calendar-api'
import { Section } from './Section'

const STATE_CHIP: Record<CalendarSyncState, { text: string; tone: ChipTone }> = {
  pending: { text: 'Pending', tone: 'time' },
  synced: { text: 'Synced', tone: 'location' },
  error: { text: 'Sync error', tone: 'urgent' },
  deleting: { text: 'Removing', tone: 'neutral' },
}

/** How often, and how many times, the item is re-read while the server writes the event in the background. */
const POLL_MS = 2500
const POLL_MAX = 40

/**
 * CalendarSection: the item's calendar event (state chip, "Open in calendar",
 * "Remove from calendar") or "Add to calendar" with an account and calendar
 * picker. Promotion is one way and written in the background, so the state is
 * polled until it settles. Without a connected calendar the add row is
 * disabled with a hint. All API calls live in calendar-api.ts.
 */
export function CalendarSection({ item }: { item: Item }) {
  const qc = useQueryClient()
  const link = readCalendar(item)
  const accounts = useCalendarAccounts(!link)
  const [busy, setBusy] = React.useState(false)

  // The event is written in the background: look again until it is synced, failed or gone.
  const settling = isSettling(link)
  React.useEffect(() => {
    if (!settling) return
    let n = 0
    const t = setInterval(() => {
      if (++n > POLL_MAX) return clearInterval(t)
      void qc.invalidateQueries({ queryKey: qk.item(item.id) })
    }, POLL_MS)
    return () => clearInterval(t)
  }, [settling, qc, item.id])

  /** change shows `next` on every cached copy at once, sends the request, and puts the old value back on failure. */
  async function change(next: CalendarLink | null, call: (it: Item) => Promise<Item>, done?: string) {
    setBusy(true)
    await qc.cancelQueries({ queryKey: qk.items })
    const cur = findCachedItem(qc, item.id) ?? item
    const prev = cur.calendar
    patchItemInCaches(qc, item.id, (it) => ({ ...it, calendar: next }))
    try {
      storeServerItem(qc, await call(cur))
      if (done) announce(done)
    } catch (e) {
      patchItemInCaches(qc, item.id, (it) => ({ ...it, calendar: prev }))
      announce(errorMessage(e), 'error')
    } finally {
      setBusy(false)
      void qc.invalidateQueries({ queryKey: qk.item(item.id) })
    }
  }

  const promote = (acc: CalendarAccount, calendarId: string) => {
    const cal = acc.calendars.find((c) => c.id === calendarId)
    const next: CalendarLink = { account_id: acc.id, provider: acc.provider, calendar_id: calendarId, calendar_name: cal?.name ?? acc.default_calendar_name, state: 'pending', last_synced_at: null }
    return change(next, (it) => promoteItem(it.id, { account_id: acc.id, calendar_id: calendarId }), 'Adding to calendar')
  }

  return (
    <Section icon={CalendarDays} title="Calendar">
      {link ? (
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <Chip tone={STATE_CHIP[link.state].tone}>{STATE_CHIP[link.state].text}</Chip>
            {link.calendar_name && <span className="text-[13px] text-secondary">{link.calendar_name}</span>}
          </div>
          {link.state === 'error' && (
            <p className="flex items-start gap-2 text-[13px] leading-5 text-urgent-fg">
              <TriangleExclamationPoint className="mt-0.5 size-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />
              {link.error || 'The last write to the calendar failed.'}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            {link.html_url && (
              <Button asChild size="sm" className="pointer-coarse:h-11">
                <a href={link.html_url} target="_blank" rel="noopener noreferrer">
                  <ExternalLink aria-hidden="true" /> Open in calendar
                </a>
              </Button>
            )}
            {link.state === 'error' && (
              <Button size="sm" disabled={busy} className="pointer-coarse:h-11" onClick={() => void change({ ...link, state: 'pending', error: undefined }, (it) => promoteItem(it.id, { account_id: link.account_id, calendar_id: link.calendar_id }))}>
                Try again
              </Button>
            )}
            <Button size="sm" variant="ghost" disabled={busy || link.state === 'deleting'} className="pointer-coarse:h-11" onClick={() => void change({ ...link, state: 'deleting' }, (it) => unpromoteItem(it.id), 'Removing from calendar')}>
              Remove from calendar
            </Button>
          </div>
        </div>
      ) : (
        <AddToCalendar item={item} accounts={accounts.data ?? []} loading={accounts.isPending} busy={busy} onPromote={promote} />
      )}
    </Section>
  )
}

function AddToCalendar({ item, accounts, loading, busy, onPromote }: { item: Item; accounts: CalendarAccount[]; loading: boolean; busy: boolean; onPromote: (a: CalendarAccount, calendarId: string) => void }) {
  const usable = accounts.filter((a) => a.status === 'active')
  const blocker = calendarBlocker(item)
  const settingsLink = (
    <Link to="/settings/calendar" className="rounded-xs text-accent-fg underline underline-offset-2 pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center">
      Settings
    </Link>
  )
  const hint: React.ReactNode = loading ? '' : accounts.length === 0 ? <>Connect a calendar in {settingsLink}</> : usable.length === 0 ? <>Reconnect your calendar in {settingsLink}</> : (blocker ?? '')
  const disabled = loading || busy || usable.length === 0 || !!blocker
  const [open, setOpen] = React.useState(false)
  return (
    <div className="flex flex-col gap-1.5">
      <Popover open={open && !disabled} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button size="sm" disabled={disabled} aria-describedby="cal-hint" className="w-fit pointer-coarse:h-11">
            <CalendarPlus aria-hidden="true" /> Add to calendar
          </Button>
        </PopoverTrigger>
        <PopoverContent className="w-72" aria-label="Add to calendar">
          <CalendarPicker
            accounts={usable}
            onPick={(a, c) => {
              setOpen(false)
              onPromote(a, c)
            }}
          />
        </PopoverContent>
      </Popover>
      <p id="cal-hint" className="min-h-4 text-meta font-normal text-muted empty:hidden">
        {hint}
      </p>
    </div>
  )
}

function CalendarPicker({ accounts, onPick }: { accounts: CalendarAccount[]; onPick: (a: CalendarAccount, calendarId: string) => void }) {
  const [accountId, setAccountId] = React.useState(accounts[0]?.id ?? '')
  const account = accounts.find((a) => a.id === accountId) ?? accounts[0]
  const [calendarId, setCalendarId] = React.useState('')
  const calendars = account?.calendars ?? []
  const effective = calendars.some((c) => c.id === calendarId) ? calendarId : (account?.default_calendar_id ?? calendars[0]?.id ?? '')
  if (!account) return null
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault()
        if (effective) onPick(account, effective)
      }}
    >
      <label className="flex flex-col gap-1.5 text-micro text-secondary">
        Account
        <NativeSelect value={account.id} onChange={(e) => setAccountId(e.target.value)} className="text-[13px] text-primary" aria-label="Account">
          {accounts.map((a) => (
            <option key={a.id} value={a.id}>
              {a.display_name}
            </option>
          ))}
        </NativeSelect>
      </label>
      <label className="flex flex-col gap-1.5 text-micro text-secondary">
        Calendar
        <NativeSelect value={effective} onChange={(e) => setCalendarId(e.target.value)} className="text-[13px] text-primary" aria-label="Calendar">
          {calendars.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </NativeSelect>
      </label>
      <Button type="submit" variant="primary" disabled={!effective}>
        Add to calendar
      </Button>
    </form>
  )
}
