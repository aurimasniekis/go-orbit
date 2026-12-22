import 'fake-indexeddb/auto'
import { QueryClient, QueryObserver } from '@tanstack/react-query'
import { describe, expect, it, vi } from 'vitest'
import { pages, makeItem } from '@/features/items/test-fixtures'
import { qk } from '@/lib/api/queries'
import { kvGet } from './idb'
import { MAX_AGE_MS, restore, save, snapshot, startPersisting } from './persist'

let n = 0
const db = () => `persist-${++n}`
const session = (id: string) => ({ authenticated: true, user: { id }, csrf_token: 'secret-csrf', session_id: 'ses_1', permissions: [] })

function client(user = 'usr_1') {
  const qc = new QueryClient()
  qc.setQueryData(qk.session, session(user))
  qc.setQueryData(qk.itemList({ view: 'today' }), pages([makeItem({ id: 'itm_a', title: 'Milk' })]))
  qc.setQueryData(qk.views, [{ id: 'viw_1', slug: 'today' }])
  qc.setQueryData(['label-keys', 'composer'], [{ key: 'urgency' }])
  qc.setQueryData(qk.tokens, [{ id: 'tok_1' }])
  return qc
}

describe('persisted query cache', () => {
  it('keeps item lists, views, label keys and the session, without the CSRF token', () => {
    const s = snapshot(client())!
    const keys = s.state.queries.map((q) => q.queryKey[0]).sort()
    expect(keys).toEqual(['items', 'label-keys', 'session', 'views'])
    const sess = s.state.queries.find((q) => q.queryKey[0] === 'session')!.state.data as Record<string, unknown>
    expect(sess.csrf_token).toBeUndefined()
    expect(sess.session_id).toBeUndefined()
    expect(sess.user).toEqual({ id: 'usr_1' })
    expect(JSON.stringify(s)).not.toContain('secret-csrf')
  })

  it('saves nothing while signed out', () => {
    const qc = client()
    qc.setQueryData(qk.session, { authenticated: false })
    expect(snapshot(qc)).toBeUndefined()
  })

  it('restores across a reload (no connection: with the stored session)', async () => {
    const name = db()
    await save(client(), name)
    const fresh = new QueryClient()
    expect(await restore(fresh, { dbName: name })).toBe(true)
    expect(fresh.getQueryData<ReturnType<typeof pages>>(qk.itemList({ view: 'today' }))?.pages[0]?.items).toEqual([makeItem({ id: 'itm_a', title: 'Milk' })])
    expect(fresh.getQueryData<{ user: { id: string } }>(qk.session)?.user.id).toBe('usr_1')
  })

  it('keeps a list whose refetch failed, with its last good data, across a save and reload', async () => {
    const name = db()
    const key = qk.itemList({ view: 'today' })
    const qc = client()
    await save(qc, name)
    const updatedAt = qc.getQueryState(key)!.dataUpdatedAt
    const fail = () => Promise.reject(new TypeError('Failed to fetch'))
    for (const queryKey of [key, qk.session]) {
      await expect(qc.fetchQuery({ queryKey, queryFn: fail, staleTime: 0, retry: false })).rejects.toThrow('Failed to fetch')
      expect(qc.getQueryState(queryKey)?.status).toBe('error')
    }
    await save(qc, name)

    const fresh = new QueryClient()
    expect(await restore(fresh, { dbName: name })).toBe(true)
    expect(fresh.getQueryState(key)).toMatchObject({ status: 'success', error: null, fetchFailureCount: 0, dataUpdatedAt: updatedAt })
    expect(fresh.getQueryData<ReturnType<typeof pages>>(key)?.pages[0]?.items).toEqual([makeItem({ id: 'itm_a', title: 'Milk' })])
    expect(fresh.getQueryData<{ user: { id: string } }>(qk.session)?.user.id).toBe('usr_1')
    expect(JSON.stringify(await kvGet('query-cache', name))).not.toContain('secret-csrf')
  })

  it('stores nothing for a query that failed before it had data', async () => {
    const qc = client()
    const key = qk.itemList({ view: 'inbox' })
    await expect(qc.fetchQuery({ queryKey: key, queryFn: () => Promise.reject(new Error('down')), retry: false })).rejects.toThrow('down')
    expect(snapshot(qc)!.state.queries.map((q) => q.queryKey)).not.toContainEqual(key)
  })

  it('refetches a restored list: the copy may predate the last write', async () => {
    const name = db()
    const key = qk.itemList({ view: 'today' })
    const before = client()
    await save(before, name)
    // The write invalidates the list, and the page reloads before that is persisted.
    await before.invalidateQueries({ queryKey: qk.itemLists })

    const fresh = new QueryClient({ defaultOptions: { queries: { staleTime: 60_000 } } })
    await restore(fresh, { dbName: name })
    expect(fresh.getQueryState(key)?.isInvalidated).toBe(true)
    expect(fresh.getQueryData(key)).toBeDefined() // still shown while offline
    expect(fresh.getQueryState(qk.session)?.isInvalidated).toBe(false)

    const queryFn = vi.fn(async () => pages([]))
    const unsubscribe = new QueryObserver(fresh, { queryKey: key, queryFn }).subscribe(() => undefined)
    await vi.waitFor(() => expect(fresh.getQueryData(key)).toEqual(pages([])))
    expect(queryFn).toHaveBeenCalledOnce()
    unsubscribe()
  })

  it('restores only for the same user once the session is known, and keeps the live session', async () => {
    const name = db()
    await save(client('usr_1'), name)
    const same = new QueryClient()
    same.setQueryData(qk.session, { ...session('usr_1'), csrf_token: 'live' })
    expect(await restore(same, { userId: 'usr_1', dbName: name })).toBe(true)
    expect(same.getQueryData<{ csrf_token: string }>(qk.session)?.csrf_token).toBe('live')

    const other = new QueryClient()
    expect(await restore(other, { userId: 'usr_2', dbName: name })).toBe(false)
    expect(other.getQueryData(qk.itemList({ view: 'today' }))).toBeUndefined()
    expect(await kvGet('query-cache', name)).toBeUndefined() // the other user's copy is gone
  })

  it('drops a copy older than the maximum age', async () => {
    const name = db()
    await save(client(), name)
    expect(await restore(new QueryClient(), { dbName: name, now: Date.now() + MAX_AGE_MS + 1 })).toBe(false)
  })

  // Real timers: fake-indexeddb schedules its work on them.
  it('clears the copy on sign-out and when another user signs in', async () => {
    {
      const name = db()
      const qc = client('usr_1')
      const changes: (string | undefined)[] = []
      const stop = startPersisting(qc, { dbName: name, delayMs: 10, onUserChange: (u) => changes.push(u) })
      qc.setQueryData(qk.itemList({ view: 'inbox' }), pages([]))
      await vi.waitFor(async () => expect(await kvGet('query-cache', name)).toBeDefined())

      qc.setQueryData(qk.session, session('usr_2'))
      await vi.waitFor(async () => expect(await kvGet('query-cache', name)).toBeUndefined())
      expect(changes).toEqual(['usr_2'])

      qc.setQueryData(qk.itemList({ view: 'inbox' }), pages([makeItem({ id: 'itm_z' })]))
      await vi.waitFor(async () => expect((await kvGet<{ userId: string }>('query-cache', name))?.userId).toBe('usr_2'))

      qc.clear() // useSignOut
      await vi.waitFor(async () => expect(await kvGet('query-cache', name)).toBeUndefined())
      expect(changes).toEqual(['usr_2', undefined])
      stop()
    }
  })
})
