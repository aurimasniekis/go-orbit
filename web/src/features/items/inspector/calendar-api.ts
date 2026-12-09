import { useQuery } from '@tanstack/react-query'
import { api, ApiError } from '@/lib/api/client'
import type { components } from '@/lib/api/schema.gen'
import type { Item } from '@/lib/api/types'

/**
 * Adapter between the inspector's Calendar section and the calendar
 * promotion API (docs/contracts/calendar.md: `GET /calendar/accounts`, `POST`
 * and `DELETE /items/{id}/calendar`). The shapes are the generated schema's;
 * the Settings → Calendar screen lives in features/calendar and shares the
 * accounts query key below.
 */

type S = components['schemas']

/** The item's `calendar` field: the event it was promoted to. */
export type CalendarLink = NonNullable<Item['calendar']>
export type CalendarSyncState = CalendarLink['state']
export type CalendarInfo = S['Calendar']
export type CalendarAccount = S['Account']

const STATES: readonly CalendarSyncState[] = ['pending', 'synced', 'error', 'deleting']

const str = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined)

/** readCalendar reads `item.calendar`; null (or a shape this build does not know) means "not on a calendar". */
export function readCalendar(item: Pick<Item, 'calendar'>): CalendarLink | null {
  const c = item.calendar
  if (!c || typeof c !== 'object') return null
  const o = c as Record<string, unknown>
  const state = STATES.find((s) => s === o.state)
  const account_id = str(o.account_id)
  if (!state || !account_id) return null
  const url = str(o.html_url)
  return {
    account_id,
    provider: o.provider === 'google' ? 'google' : 'caldav',
    calendar_id: str(o.calendar_id) ?? '',
    calendar_name: str(o.calendar_name) ?? '',
    state,
    last_synced_at: str(o.last_synced_at) ?? null,
    error: str(o.error),
    // Only https links are opened from the page.
    html_url: url && /^https:\/\//i.test(url) ? url : undefined,
  }
}

/** why an item cannot go on a calendar yet: it needs a start or due time (422 otherwise). */
export function calendarBlocker(item: Pick<Item, 'due_at' | 'start_at'>): string | null {
  return item.due_at || item.start_at ? null : 'Needs a start or due time'
}

/** The state the section is waiting on: the server writes the event in the background. */
export const isSettling = (l: CalendarLink | null): boolean => l?.state === 'pending' || l?.state === 'deleting'

/** Both fields are required here (the API defaults them): the picker always names the calendar. */
export type CalendarChoice = Required<S['PromoteInput']>

export const calendarAccountsKey = ['calendar', 'accounts'] as const

export function listCalendarAccounts(signal?: AbortSignal): Promise<CalendarAccount[]> {
  return api<S['ItemsBodyAccountBody']>('/calendar/accounts', { signal }).then((r) => r.items)
}

/** useCalendarAccounts lists the user's calendar accounts; a refusal (no permission) reads as none. */
export function useCalendarAccounts(enabled: boolean) {
  return useQuery({
    queryKey: calendarAccountsKey,
    queryFn: async ({ signal }) => {
      try {
        return await listCalendarAccounts(signal)
      } catch (e) {
        if (e instanceof ApiError && (e.status === 403 || e.status === 404)) return []
        throw e
      }
    },
    enabled,
    staleTime: 30_000,
    retry: false,
  })
}

/**
 * promoteItem puts the item on a calendar (or retries a failed write); the
 * event is written in the background. No If-Match: it is optional and the
 * item's revision does not change, so a stale ETag would only get in the way.
 */
export function promoteItem(itemId: string, choice: CalendarChoice): Promise<Item> {
  return api<Item>(`/items/${encodeURIComponent(itemId)}/calendar`, { method: 'POST', body: choice })
}

/** unpromoteItem deletes the item's event in the background; the item stays. */
export function unpromoteItem(itemId: string): Promise<Item> {
  return api<Item>(`/items/${encodeURIComponent(itemId)}/calendar`, { method: 'DELETE' })
}
