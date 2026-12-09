import { QueryClient } from '@tanstack/react-query'
import { describe, expect, it } from 'vitest'
import { qk } from '@/lib/api/queries'
import { applyPatch, findCachedItem, mergePatches, patchItemInCaches, removeItemFromLists, restoreItem, snapshotItem, storeServerItem, type ItemPages } from './cache'
import { makeItem, pages } from './test-fixtures'

const now = new Date('2026-11-15T10:00:00Z')

describe('applyPatch', () => {
  it('changes only the fields sent', () => {
    const it0 = makeItem({ title: 'A', body_md: 'x' })
    const it1 = applyPatch(it0, { title: 'B' }, now)
    expect(it1.title).toBe('B')
    expect(it1.body_md).toBe('x')
    expect(it0.title).toBe('A')
  })

  it('sets and clears completed_at with status done', () => {
    const done = applyPatch(makeItem(), { status: 'done' }, now)
    expect(done.completed_at).toBe(now.toISOString())
    expect(applyPatch(done, { status: 'open' }, now).completed_at).toBeNull()
  })

  it('merges set_labels and unset_labels into the label set', () => {
    const it0 = makeItem({ labels: { project: 'home', urgency: 'low' } })
    expect(applyPatch(it0, { set_labels: { urgency: 'high' }, unset_labels: ['project'] }).labels).toEqual({ urgency: 'high' })
    expect(applyPatch(it0, { labels: { a: 'b' } }).labels).toEqual({ a: 'b' })
  })

  it('adds and removes tags without duplicates', () => {
    const it0 = makeItem({ tags: ['a', 'b'] })
    expect(applyPatch(it0, { add_tags: ['b', 'c'], remove_tags: ['a'] }).tags).toEqual(['b', 'c'])
  })

  it('triaged toggles triaged_at and keeps the original time', () => {
    const inbox = makeItem({ triaged_at: null })
    expect(applyPatch(inbox, { triaged: true }, now).triaged_at).toBe(now.toISOString())
    const t = makeItem({ triaged_at: '2026-01-01T00:00:00Z' })
    expect(applyPatch(t, { triaged: true }, now).triaged_at).toBe('2026-01-01T00:00:00Z')
    expect(applyPatch(t, { triaged: false }, now).triaged_at).toBeNull()
  })

  it('null clears dates and place', () => {
    const it0 = makeItem({ due_at: '2026-11-16T09:00:00Z', place: { name: 'Shop' } })
    const it1 = applyPatch(it0, { due_at: null, place: null })
    expect(it1.due_at).toBeNull()
    expect(it1.place).toBeNull()
  })
})

describe('mergePatches', () => {
  it('later fields win and label changes accumulate', () => {
    expect(mergePatches({ title: 'a', set_labels: { x: '1' } }, { title: 'b', set_labels: { y: '2' } })).toEqual({ title: 'b', set_labels: { x: '1', y: '2' } })
  })
  it('unsetting after setting drops the set, and setting after unsetting drops the unset', () => {
    expect(mergePatches({ set_labels: { x: '1' } }, { unset_labels: ['x'] })).toEqual({ unset_labels: ['x'] })
    expect(mergePatches({ unset_labels: ['x'] }, { set_labels: { x: '2' } })).toEqual({ set_labels: { x: '2' } })
  })
})

function setup() {
  const qc = new QueryClient()
  const a = makeItem({ id: 'itm_a', title: 'A' })
  const b = makeItem({ id: 'itm_b', title: 'B' })
  const c = makeItem({ id: 'itm_c', title: 'C' })
  qc.setQueryData(qk.itemList({ view: 'inbox' }), pages([a, b], [c]))
  qc.setQueryData(qk.itemList({ view: 'today' }), pages([b]))
  qc.setQueryData(qk.item('itm_b'), b)
  const list = (view: string) => qc.getQueryData<ItemPages>(qk.itemList({ view }))!.pages.map((p) => p.items.map((i) => i.title))
  return { qc, a, b, c, list }
}

describe('item caches', () => {
  it('patchItemInCaches rewrites the item in every list and its own cache', () => {
    const { qc, list } = setup()
    patchItemInCaches(qc, 'itm_b', (it) => ({ ...it, title: 'B2' }))
    expect(list('inbox')).toEqual([['A', 'B2'], ['C']])
    expect(list('today')).toEqual([['B2']])
    expect(qc.getQueryData<{ title: string }>(qk.item('itm_b'))!.title).toBe('B2')
  })

  it('snapshot and restore put a removed item back where it was, leaving other items alone', () => {
    const { qc, list } = setup()
    const snap = snapshotItem(qc, 'itm_b')
    removeItemFromLists(qc, 'itm_b')
    patchItemInCaches(qc, 'itm_a', (it) => ({ ...it, title: 'A2' }))
    expect(list('inbox')).toEqual([['A2'], ['C']])
    restoreItem(qc, snap)
    expect(list('inbox')).toEqual([['A2', 'B'], ['C']])
    expect(list('today')).toEqual([['B']])
  })

  it('removeItemFromLists can target lists by parameters', () => {
    const { qc, list } = setup()
    removeItemFromLists(qc, 'itm_b', (p) => p.view === 'inbox')
    expect(list('inbox')).toEqual([['A'], ['C']])
    expect(list('today')).toEqual([['B']])
  })

  it('storeServerItem never replaces a newer revision', () => {
    const { qc, b } = setup()
    storeServerItem(qc, { ...b, revision: 3, title: 'v3' })
    storeServerItem(qc, { ...b, revision: 2, title: 'v2' })
    expect(findCachedItem(qc, 'itm_b')!.title).toBe('v3')
  })
})
