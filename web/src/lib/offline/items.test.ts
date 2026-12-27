import { QueryClient } from '@tanstack/react-query'
import { describe, expect, it } from 'vitest'
import { makeItem, makeReminder, pages } from '@/features/items/test-fixtures'
import { newRule } from '@/features/items/repeat'
import { qk } from '@/lib/api/queries'
import { classify, isQueued, prepare } from './items'

describe('classify', () => {
  it.each<[string, string, unknown, boolean, ReturnType<typeof classify>]>([
    ['POST', '/items', { title: 'x' }, true, { kind: 'create' }],
    ['POST', '/items', { title: 'x' }, false, null],
    ['POST', '/items/itm_a1/complete', undefined, false, { kind: 'complete', itemId: 'itm_a1' }],
    ['POST', '/items/itm_a1/reopen', undefined, false, { kind: 'reopen', itemId: 'itm_a1' }],
    ['POST', '/items/itm_a1/triage', undefined, false, { kind: 'triage', itemId: 'itm_a1' }],
    ['POST', '/items/itm_a1/snooze', { duration: '1h' }, false, { kind: 'snooze', itemId: 'itm_a1' }],
    ['PATCH', '/items/itm_a1', { status: 'open' }, false, { kind: 'reopen', itemId: 'itm_a1' }],
    ['PATCH', '/items/itm_a1', { title: 'x', set_labels: { a: 'b' } }, false, { kind: 'update', itemId: 'itm_a1' }],
    ['PATCH', '/items/itm_a1', { reminders: [] }, false, null],
    ['PATCH', '/items/itm_a1', {}, false, null],
    ['DELETE', '/items/itm_a1', undefined, false, null],
    ['POST', '/items/capture', { text: 'x' }, true, null],
    ['POST', '/attachments', undefined, true, null],
    ['PUT', '/notifications/preferences', {}, true, null],
  ])('%s %s', (method, path, body, optIn, want) => {
    expect(classify(method, path, body, optIn)).toEqual(want)
  })
})

describe('prepare', () => {
  const now = new Date('2026-11-15T10:00:00Z')
  function qc() {
    const c = new QueryClient()
    c.setQueryData(qk.itemList({ view: 'today' }), pages([makeItem({ id: 'itm_a', revision: 4, triaged_at: null })]))
    return c
  }

  it('answers a completion with the done copy one revision ahead', () => {
    const p = prepare(qc(), { kind: 'complete', itemId: 'itm_a' }, 'POST', '/items/itm_a/complete', undefined, undefined, now)!
    expect(p.response).toMatchObject({ id: 'itm_a', status: 'done', completed_at: now.toISOString(), revision: 5 })
    expect(isQueued(p.response)).toBe(true)
    expect(p.request).toMatchObject({ kind: 'complete', itemId: 'itm_a', localRevision: 5, title: 'Fix leaky kitchen faucet' })
  })

  it('applies a PATCH and keeps the If-Match', () => {
    const p = prepare(qc(), { kind: 'update', itemId: 'itm_a' }, 'PATCH', '/items/itm_a', { title: 'New', add_tags: ['x'] }, '"r4"', now)!
    expect(p.response).toMatchObject({ title: 'New', tags: ['x'], revision: 5 })
    expect(p.request.ifMatch).toBe('"r4"')
  })

  it('queues the finish of a repeating item as "complete", without If-Match', () => {
    const c = qc()
    c.setQueryData(qk.item('itm_a'), makeItem({ id: 'itm_a', revision: 4, repeat: newRule({ every: 1, unit: 'week' }) }))
    const p = prepare(c, { kind: 'update', itemId: 'itm_a' }, 'PATCH', '/items/itm_a', { status: 'done' }, '"r4"', now)!
    expect(p.request).toMatchObject({ method: 'POST', path: '/items/itm_a/complete', kind: 'complete', localRevision: 5 })
    expect(p.request.ifMatch).toBeUndefined()
    expect(p.request.body).toBeUndefined()
    // With more in it, or without a repeat, it stays the edit it is.
    for (const [it, body] of [[c, { status: 'done', title: 'x' }], [qc(), { status: 'done' }]] as const) {
      expect(prepare(it, { kind: 'update', itemId: 'itm_a' }, 'PATCH', '/items/itm_a', body, '"r4"', now)!.request).toMatchObject({ method: 'PATCH', ifMatch: '"r4"' })
    }
  })

  it('answers a snooze with the reminder the inspector already shows', () => {
    const c = qc()
    const shown = makeReminder({ id: 'rem_9', item_id: 'itm_a', state: 'snoozed', updated_at: '2026-11-15T09:59:00Z' })
    c.setQueryData(qk.item('itm_a'), makeItem({ id: 'itm_a', revision: 4, reminders: [shown] }))
    const p = prepare(c, { kind: 'snooze', itemId: 'itm_a' }, 'POST', '/items/itm_a/snooze', { duration: '1h' }, undefined, now)!
    expect(p.response).toMatchObject({ id: 'rem_9', state: 'snoozed' })
  })

  it('cannot answer for an item that is not cached', () => {
    expect(prepare(qc(), { kind: 'complete', itemId: 'itm_zz' }, 'POST', '/items/itm_zz/complete', undefined, undefined, now)).toBeUndefined()
  })

  it('keys a create by its Idempotency-Key and leaves the body as sent', () => {
    const p = prepare(qc(), { kind: 'create' }, 'POST', '/items', { title: 'Milk' }, undefined, now, 'ck')!
    expect(p.request).toMatchObject({ kind: 'create', key: 'ck', title: 'Milk', body: { title: 'Milk' } })
    const q = prepare(qc(), { kind: 'create' }, 'POST', '/items', { title: 'Eggs' }, undefined, now)!
    expect(q.request.key).toBeTruthy()
    expect(q.request.body).toEqual({ title: 'Eggs' })
  })

  it('answers a reopen with the open copy one revision ahead', () => {
    const c = qc()
    c.setQueryData(qk.itemList({ view: 'today' }), pages([makeItem({ id: 'itm_a', revision: 4, status: 'done', completed_at: '2026-11-15T09:00:00Z' })]))
    const p = prepare(c, { kind: 'reopen', itemId: 'itm_a' }, 'POST', '/items/itm_a/reopen', undefined, undefined, now)!
    expect(p.response).toMatchObject({ status: 'open', completed_at: null, revision: 5 })
  })
})
