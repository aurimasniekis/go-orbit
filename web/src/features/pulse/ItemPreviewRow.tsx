import * as React from 'react'
import { useLabelKeys } from '@/features/items/queries'
import type { ItemActions } from '@/features/items/mutations'
import { ItemRow } from '@/features/views/layouts/list/ItemRow'
import type { Item, ItemStatus } from '@/lib/api/types'
import { useIsMobile } from '@/lib/platform'
import type { ItemPreview } from './api'

const STATUSES: ItemStatus[] = ['open', 'in_progress', 'done', 'archived']
const noop = async () => {}
const NO_ACTIONS: ItemActions = { toggleDone: noop, complete: noop, reopen: noop, triage: noop, untriage: noop, update: noop, statusSaved: () => {}, skip: async () => undefined, stopRepeating: noop, remove: () => {}, restore: async () => undefined }
const FIELDS = { labels: true as const, tags: true, source: true, attachments: true }

/** previewItem turns a dry-run item into the Item shape the list row renders. */
export function previewItem(p: ItemPreview, now: Date): Item {
  const at = now.toISOString()
  return {
    id: p.id || 'itm_preview',
    title: p.title ?? '',
    body_md: p.body_md ?? '',
    kind: p.kind === 'note' ? 'note' : 'task',
    status: STATUSES.includes(p.status as ItemStatus) ? (p.status as ItemStatus) : 'open',
    labels: p.labels ?? {},
    tags: p.tags ?? [],
    mentions: p.mentions ?? [],
    due_at: p.due_at ?? null,
    start_at: p.start_at ?? null,
    end_at: p.end_at ?? null,
    all_day: p.all_day ?? false,
    place: p.place ?? null,
    visibility: p.visibility === 'household' ? 'household' : 'private',
    source: 'pulse',
    source_meta: {},
    attachments: [],
    reminders: [],
    calendar: null,
    links: [],
    trashed_at: null,
    repeat: p.repeat ?? null,
    previous_item_id: null,
    next_item_id: null,
    next_due_at: null,
    completed_at: null,
    created_at: at,
    updated_at: at,
    owner_id: '',
    revision: p.revision ?? 0,
    sort_key: '',
    triaged_at: p.triaged ? at : null,
  }
}

/**
 * ItemPreviewRow shows the item a rule would create (or the target after the
 * change) with the real list row. It is inert: nothing in it can be clicked,
 * because the item does not exist yet.
 */
export function ItemPreviewRow({ preview }: { preview: ItemPreview }) {
  const { byKey } = useLabelKeys()
  const mobile = useIsMobile()
  const [now] = React.useState(() => new Date())
  const item = React.useMemo(() => previewItem(preview, now), [preview, now])
  return (
    <div inert className="pointer-events-none" data-testid="item-preview">
      <ItemRow item={item} selected={false} labelKeys={byKey} fields={FIELDS} groupBy="" actions={NO_ACTIONS} onOpen={() => {}} onSelect={() => {}} onToggleDone={() => {}} mobile={mobile} now={now} />
    </div>
  )
}
