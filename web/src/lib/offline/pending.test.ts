import { QueryClient } from '@tanstack/react-query'
import { makeItem, pages } from '@/features/items/test-fixtures'
import { qk } from '@/lib/api/queries'
import type { View } from '@/lib/api/types'
import { isPendingItem, pendingItem } from './items'
import { belongsIn, matchesFilter, showPendingCreates } from './pending'
import type { QueuedRequest } from './queue'

const now = new Date(2026, 11, 8, 10, 0)
const create = (key: string, body: Record<string, unknown>): QueuedRequest => ({ method: 'POST', path: '/items', body, kind: 'create', key, title: String(body.title) })
const todayAt = (h: number) => new Date(2026, 11, 8, h, 0).toISOString()
const tomorrowAt = (h: number) => new Date(2026, 11, 9, h, 0).toISOString()

describe('pending stand-ins', () => {
  it('builds a full item marked as waiting to sync', () => {
    const it = pendingItem(create('ab-12', { title: 'Butter', tags: ['shop'] }), now)
    expect(isPendingItem(it)).toBe(true)
    expect(isPendingItem(makeItem())).toBe(false)
    expect(it).toMatchObject({ title: 'Butter', tags: ['shop'], status: 'open', source: 'user', attachments: [], reminders: [] })
    expect(it.triaged_at).not.toBeNull()
  })

  it('keeps notes out of Anytime, and in Today on their own day only', () => {
    const note = (body: Record<string, unknown>) => pendingItem(create('n', { title: 'Link', kind: 'note', ...body }), now)
    const where = (it: ReturnType<typeof pendingItem>) => ['inbox', 'today', 'upcoming', 'anytime'].filter((v) => belongsIn({ view: v }, it, [], now))
    const yesterday = new Date(2026, 11, 7, 12, 0).toISOString()
    expect(where(note({}))).toEqual([])
    expect(where(note({ due_at: todayAt(18) }))).toEqual(['today'])
    expect(where(note({ start_at: tomorrowAt(9) }))).toEqual(['upcoming'])
    expect(where(note({ due_at: yesterday }))).toEqual([])
    expect(matchesFilter('kind == "note"', note({}))).toBe(true)
    expect(matchesFilter('kind == "task"', note({}))).toBe(false)
  })

  it('places items in the smart views by their rules', () => {
    const undated = pendingItem(create('a', { title: 'Idea' }), now)
    const today = pendingItem(create('b', { title: 'Call', due_at: todayAt(18) }), now)
    const later = pendingItem(create('c', { title: 'Trip', start_at: tomorrowAt(9) }), now)
    const where = (it: ReturnType<typeof pendingItem>) => ['inbox', 'today', 'upcoming', 'anytime'].filter((v) => belongsIn({ view: v }, it, [], now))
    expect(where(undated)).toEqual(['anytime'])
    expect(where(today)).toEqual(['today'])
    expect(where(later)).toEqual(['upcoming'])
  })

  it('evaluates simple custom view filters and stays out of anything else', () => {
    const it = pendingItem(create('d', { title: 'Butter', tags: ['shop'], labels: { aisle: 'dairy' } }), now)
    expect(matchesFilter('"shop" in tags', it)).toBe(true)
    expect(matchesFilter('"shop" in tags && labels.aisle == "produce"', it)).toBe(false)
    expect(matchesFilter('title contains "Butt"', it)).toBeUndefined()
    // "is not" on a label includes items without it; `!=` needs it set.
    expect(matchesFilter('!(labels.store == "rimi")', it)).toBe(true)
    expect(matchesFilter('labels.store != "rimi"', it)).toBe(false)
    expect(matchesFilter('labels.aisle != "produce"', it)).toBe(true)
    expect(matchesFilter('labels.aisle != "dairy"', it)).toBe(false)
    const views = [{ slug: 'groceries', id: 'viw_1', filter: '"shop" in tags' }, { slug: 'odd', id: 'viw_2', filter: 'title contains "x"' }] as View[]
    expect(belongsIn({ view: 'groceries' }, it, views, now)).toBe(true)
    expect(belongsIn({ view: 'odd' }, it, views, now)).toBe(false)
    expect(belongsIn({ q: 'butter' }, it, views, now)).toBe(false)
    expect(belongsIn({ filter: '"shop" in tags' }, it, views, now)).toBe(false)
  })

  it('adds each stand-in once to the top of the lists it belongs in', () => {
    const qc = new QueryClient()
    const anytime = qk.itemList({ view: 'anytime' })
    const today = qk.itemList({ view: 'today' })
    qc.setQueryData(anytime, pages([makeItem({ id: 'itm_old' })]))
    qc.setQueryData(today, pages([]))
    const pending = [create('k1', { title: 'Idea' })]
    showPendingCreates(qc, pending, now)
    showPendingCreates(qc, pending, now)
    const ids = (k: readonly unknown[]) => (qc.getQueryData(k) as ReturnType<typeof pages>).pages.flatMap((p) => p.items.map((i) => i.id))
    expect(ids(anytime)).toHaveLength(2)
    expect(isPendingItem({ id: ids(anytime)[0]! })).toBe(true)
    expect(ids(today)).toEqual([])
  })
})
