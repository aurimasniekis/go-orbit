import type { InfiniteData } from '@tanstack/react-query'
import type { Item, LabelKey, Page } from '@/lib/api/types'
import type { Reminder } from './reminders'

/** makeItem builds a complete Item for tests; override what the test cares about. */
export function makeItem(over: Partial<Item> = {}): Item {
  return {
    id: 'itm_1',
    owner_id: 'usr_1',
    title: 'Fix leaky kitchen faucet',
    body_md: '',
    kind: 'task',
    status: 'open',
    labels: {},
    tags: [],
    mentions: [],
    due_at: null,
    start_at: null,
    end_at: null,
    all_day: false,
    place: null,
    source: 'user',
    source_meta: {},
    triaged_at: '2026-11-15T08:00:00Z',
    completed_at: null,
    visibility: 'private',
    sort_key: '',
    attachments: [],
    reminders: [],
    calendar: null,
    links: [],
    trashed_at: null,
    repeat: null,
    previous_item_id: null,
    next_item_id: null,
    next_due_at: null,
    created_at: '2026-11-15T08:00:00Z',
    updated_at: '2026-11-15T08:00:00Z',
    revision: 1,
    ...over,
  }
}

/** makeReminder builds a scheduled offset reminder (-15m before due) for tests. */
export function makeReminder(over: Partial<Reminder> = {}): Reminder {
  return {
    id: 'rem_1',
    item_id: 'itm_1',
    at: null,
    offset: '-15m',
    anchor: 'due_at',
    channels: ['telegram', 'web_push', 'pulse'],
    fire_at: '2026-11-15T15:45:00Z',
    snoozed_until: null,
    fired_at: null,
    next_fire_at: '2026-11-15T15:45:00Z',
    state: 'scheduled',
    created_at: '2026-11-15T08:00:00Z',
    updated_at: '2026-11-15T08:00:00Z',
    revision: 1,
    ...over,
  }
}

export function makeLabelKey(over: Partial<LabelKey> = {}): LabelKey {
  return {
    id: 'lbk_1',
    key: 'urgency',
    name: 'Urgency',
    type: 'enum',
    icon: 'flame',
    icon_style: {},
    values: [
      { value: 'high', name: 'High', color: 'urgent' },
      { value: 'medium', name: 'Medium', color: 'time' },
      { value: 'low', name: 'Low', color: 'neutral' },
    ],
    position: 0,
    item_count: 0,
    revision: 1,
    created_at: '2026-11-15T08:00:00Z',
    updated_at: '2026-11-15T08:00:00Z',
    ...over,
  }
}

export function pages(...lists: Item[][]): InfiniteData<Page<Item>, string | undefined> {
  return { pages: lists.map((items, i) => ({ items, next_cursor: i < lists.length - 1 ? `c${i + 1}` : undefined })), pageParams: lists.map((_, i) => (i === 0 ? undefined : `c${i}`)) }
}

/** jsonResponse builds a fetch Response the API client understands. */
export function jsonResponse(status: number, body?: unknown, headers: Record<string, string> = {}): Response {
  return new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } })
}
