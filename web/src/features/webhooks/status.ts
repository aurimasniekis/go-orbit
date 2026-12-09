import type { ChipTone } from '@/components/ui/chip'
import type { Delivery } from './api'

/**
 * A delivery's stored status is pending | sending | delivered | dead. A
 * pending delivery that has already been tried is waiting for a retry, which
 * is what users call "failed, retrying"; list-webhook-deliveries filters by
 * that state too (`status=retrying`, and `pending` = never attempted).
 */
export type DeliveryState = 'pending' | 'sending' | 'retrying' | 'delivered' | 'dead'

export function deliveryState(d: Pick<Delivery, 'status' | 'attempts'>): DeliveryState {
  if (d.status === 'pending' && d.attempts > 0) return 'retrying'
  return d.status
}

export const STATE_META: Record<DeliveryState, { label: string; tone: ChipTone }> = {
  pending: { label: 'Pending', tone: 'neutral' },
  sending: { label: 'Sending', tone: 'primary' },
  retrying: { label: 'Retrying', tone: 'time' },
  delivered: { label: 'Delivered', tone: 'location' },
  dead: { label: 'Dead', tone: 'urgent' },
}

export type StatusFilter = 'all' | 'pending' | 'retrying' | 'delivered' | 'dead'

export const STATUS_FILTERS: { id: StatusFilter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'pending', label: 'Pending' },
  { id: 'retrying', label: 'Failed, retrying' },
  { id: 'delivered', label: 'Delivered' },
  { id: 'dead', label: 'Dead' },
]

export function isStatusFilter(v: unknown): v is StatusFilter {
  return STATUS_FILTERS.some((f) => f.id === v)
}

/** serverStatus is the list's `status` query value: the server filters every chip itself. */
export function serverStatus(f: StatusFilter): Exclude<StatusFilter, 'all'> | undefined {
  return f === 'all' ? undefined : f
}

/**
 * matchesFilter keeps rows whose state still fits the chip. The server already
 * filtered; this only drops a row that moved on (say a retry went out) while
 * the cached page waits for its refetch.
 */
export function matchesFilter(f: StatusFilter, d: Pick<Delivery, 'status' | 'attempts'>): boolean {
  if (f === 'all') return true
  return deliveryState(d) === f
}

/** outcome is the short "what happened" shown beside a delivery: status code, error or when it will retry. */
export function responseLabel(d: Pick<Delivery, 'response_status'>): string {
  return d.response_status == null ? '—' : String(d.response_status)
}
