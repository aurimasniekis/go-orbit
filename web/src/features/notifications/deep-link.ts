import { validateItemSearch, type ItemSearch } from '@/features/items/inspector-route'

/**
 * Notification links point at `/?item=itm_…` (docs/contracts/notifications.md).
 * `/` redirects to Today; homeSearch carries a valid `item` along so the
 * inspector opens there, and drops anything else.
 */
export function homeSearch(search: Record<string, unknown>): ItemSearch {
  return validateItemSearch(search)
}
