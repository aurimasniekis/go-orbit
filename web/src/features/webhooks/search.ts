import { isStatusFilter, type StatusFilter } from './status'

/** The /webhooks search params; kept apart from WebhooksPage so the route's code split keeps the page out of the entry chunk. */
export interface WebhooksSearch {
  status?: StatusFilter
  /** Bot handle or id. */
  person?: string
  delivery?: string
}

const DELIVERY_RE = /^dlv_[0-9A-Za-z]{1,64}$/
const PERSON_RE = /^(?:per_[0-9A-Za-z]{1,64}|[a-z0-9_.-]{1,48})$/

export function validateWebhooksSearch(s: Record<string, unknown>): WebhooksSearch {
  const out: WebhooksSearch = {}
  if (isStatusFilter(s.status) && s.status !== 'all') out.status = s.status
  if (typeof s.person === 'string' && PERSON_RE.test(s.person)) out.person = s.person
  if (typeof s.delivery === 'string' && DELIVERY_RE.test(s.delivery)) out.delivery = s.delivery
  return out
}
