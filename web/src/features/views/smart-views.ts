import type { IconName } from '@/lib/icons'

export interface SmartViewDef {
  slug: 'inbox' | 'today' | 'upcoming' | 'anytime'
  name: string
  icon: IconName
  /** App route of the view. */
  path: '/inbox' | '/today' | '/upcoming' | '/anytime'
  description: string
  shortcut: string
}

/**
 * The four seeded system views (docs/contracts/core-api.md "View"). The shell
 * shows them even when /views is not served yet; counts come from the API.
 */
export const SMART_VIEWS: SmartViewDef[] = [
  { slug: 'inbox', name: 'Inbox', icon: 'inbox', path: '/inbox', description: 'New captures from you, your assistant and automations, waiting to be sorted.', shortcut: 'g i' },
  { slug: 'today', name: 'Today', icon: 'sun', path: '/today', description: 'What is due, scheduled or planned for today.', shortcut: 'g t' },
  { slug: 'upcoming', name: 'Upcoming', icon: 'calendar-days', path: '/upcoming', description: 'Everything with a date in the days ahead.', shortcut: 'g u' },
  { slug: 'anytime', name: 'Anytime', icon: 'layers', path: '/anytime', description: 'Open items without a date, for when you have a moment.', shortcut: 'g a' },
]

export function smartView(slug: string): SmartViewDef | undefined {
  return SMART_VIEWS.find((v) => v.slug === slug)
}
