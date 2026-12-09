import { queryOptions } from '@tanstack/react-query'
import { api } from '@/lib/api/client'
import type { components } from '@/lib/api/schema.gen'
import { calendarAccountsKey, listCalendarAccounts } from '@/features/items/inspector/calendar-api'

/**
 * Settings → Calendar calls (docs/contracts/calendar.md). The password only
 * ever travels in the body of createAccount / updateAccount: these are plain
 * functions, never cached queries, so no secret lands in a query key or in
 * the query cache.
 */

type S = components['schemas']
export type Account = S['Account']
export type AccountInput = S['CalDAVAccountInput']
export type AccountPatch = S['AccountPatch']
export type CalendarInfo = S['Calendar']
export type TestResult = S['TestResult']
export type Provider = Account['provider']

export { calendarAccountsKey }

/** The same list the inspector's picker uses, so both screens share one cached copy. */
export const accountsQuery = queryOptions({
  queryKey: calendarAccountsKey,
  queryFn: ({ signal }) => listCalendarAccounts(signal),
  retry: false,
})

/** Browser-only route (not in the OpenAPI document): a full-page navigation to Google's consent screen. */
export const GOOGLE_CONNECT_PATH = '/api/v1/calendar/google/connect'

/** googleConnectHref starts the Google flow; with an account id it reconnects that account. */
export function googleConnectHref(accountId?: string): string {
  return accountId ? `${GOOGLE_CONNECT_PATH}?account_id=${encodeURIComponent(accountId)}` : GOOGLE_CONNECT_PATH
}

const rev = (a: Pick<Account, 'revision'>) => `"r${a.revision}"`
const aid = (id: string) => encodeURIComponent(id)

export const createAccount = (input: AccountInput) => api<Account>('/calendar/accounts', { method: 'POST', body: input })
export const updateAccount = (a: Account, patch: AccountPatch) => api<Account>(`/calendar/accounts/${aid(a.id)}`, { method: 'PATCH', body: patch, ifMatch: rev(a) })
export const deleteAccount = (a: Account) => api<void>(`/calendar/accounts/${aid(a.id)}`, { method: 'DELETE', ifMatch: rev(a) })
export const testAccount = (a: Pick<Account, 'id'>) => api<TestResult>(`/calendar/accounts/${aid(a.id)}/test`, { method: 'POST' })
