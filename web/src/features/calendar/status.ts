import type { ChipTone } from '@/components/ui/chip'
import type { Account } from './api'

export interface AccountStatus {
  label: string
  tone: ChipTone
  /** The provider refused the credentials: nothing is written until the account is updated or reconnected. */
  needsReauth: boolean
  /** The redacted last error to show under the account, if any. */
  error?: string
}

/**
 * accountStatus maps an account to its chip. `needs_reauth` is its own state;
 * otherwise an account that carries a `last_error` is shown as an error, and
 * an account that has one of neither is active. A status this build does not
 * know reads as an error rather than as healthy.
 */
export function accountStatus(a: Pick<Account, 'status' | 'last_error'>): AccountStatus {
  const error = a.last_error?.trim() || undefined
  if (a.status === 'needs_reauth') return { label: 'Needs reconnecting', tone: 'time', needsReauth: true, error }
  if (a.status !== 'active') return { label: 'Error', tone: 'urgent', needsReauth: false, error }
  if (error) return { label: 'Error', tone: 'urgent', needsReauth: false, error }
  return { label: 'Active', tone: 'location', needsReauth: false }
}

export const providerName = (p: Account['provider']): string => (p === 'google' ? 'Google Calendar' : 'CalDAV')

/** linksLabel: how many items were promoted into the account. */
export const linksLabel = (n: number): string => (n === 0 ? 'No items on it yet' : n === 1 ? '1 item on it' : `${n} items on it`)
