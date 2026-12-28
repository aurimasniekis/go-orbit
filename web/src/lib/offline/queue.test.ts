import 'fake-indexeddb/auto'
import { afterEach, describe, expect, it } from 'vitest'
import { closeDB, req, tx } from './idb'
import { changeHolds, OfflineQueue, type QueuedRequest, type SessionInfo } from './queue'

interface Call {
  method: string
  url: string
  headers: Record<string, string>
  body?: unknown
}

type Reply = { status: number; body?: unknown } | 'network'

/** fakeServer answers each request with `reply` and records it. */
function fakeServer(reply: (c: Call, n: number) => Reply) {
  const calls: Call[] = []
  const fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const c: Call = { method: init?.method ?? 'GET', url: String(input), headers: (init?.headers ?? {}) as Record<string, string>, body: init?.body ? JSON.parse(String(init.body)) : undefined }
    calls.push(c)
    const r = reply(c, calls.length)
    if (r === 'network') throw new TypeError('Failed to fetch')
    return new Response(r.status === 204 || r.body === undefined ? null : JSON.stringify(r.body), { status: r.status, headers: { 'Content-Type': 'application/json' } })
  }) as typeof globalThis.fetch
  return { calls, fetch }
}

let n = 0
const open: OfflineQueue[] = []
function queue(fetch: typeof globalThis.fetch, session: (force: boolean) => Promise<SessionInfo | null> = async () => ({ csrf: 'tok', userId: 'usr_1' }), dbName?: string) {
  const q = new OfflineQueue({ dbName: dbName ?? `test-${++n}`, origin: 'http://orbit.test', fetch, session, broadcast: false })
  open.push(q)
  return q
}

afterEach(async () => {
  for (const q of open.splice(0)) {
    q.close()
  }
})

const complete = (id: string, extra: Partial<QueuedRequest> = {}): QueuedRequest => ({ method: 'POST', path: `/items/${id}/complete`, kind: 'complete', itemId: id, title: `Item ${id}`, key: `k-${id}`, userId: 'usr_1', ...extra })
const patch = (id: string, body: object, ifMatch: string, extra: Partial<QueuedRequest> = {}): QueuedRequest => ({ method: 'PATCH', path: `/items/${id}`, body, ifMatch, kind: 'update', itemId: id, title: `Item ${id}`, key: `p-${id}-${ifMatch}`, userId: 'usr_1', ...extra })
const item = (id: string, revision: number, extra: object = {}) => ({ id, revision, title: `Item ${id}`, status: 'open', triaged_at: null, labels: {}, tags: [], ...extra })

describe('OfflineQueue', () => {
  it('replays in the order the writes were queued, with the CSRF token and If-Match', async () => {
    const srv = fakeServer((c) => ({ status: 200, body: item(c.url.split('/')[5]!, 2) }))
    const q = queue(srv.fetch)
    await q.ready
    await q.enqueue(complete('itm_a'))
    await q.enqueue(patch('itm_b', { title: 'B' }, '"r1"'))
    await q.enqueue(complete('itm_c'))
    expect(q.count()).toBe(3)
    const r = await q.flush()
    expect(r).toEqual({ outcome: 'drained', applied: 3, dropped: 0, remaining: 0 })
    expect(srv.calls.map((c) => `${c.method} ${c.url.replace('http://orbit.test/api/v1', '')}`)).toEqual(['POST /items/itm_a/complete', 'PATCH /items/itm_b', 'POST /items/itm_c/complete'])
    expect(srv.calls[0]!.headers['X-CSRF-Token']).toBe('tok')
    expect(srv.calls[1]!.headers['If-Match']).toBe('"r1"')
    expect(srv.calls[1]!.body).toEqual({ title: 'B' })
    expect(q.count()).toBe(0)
  })

  it('replays changes a 0.4 page stored, against a server that answers problem documents', async () => {
    const db = `test-${++n}`
    // The rows as 0.4 wrote them (this format is what upgrades rely on).
    await tx(db, 'queue', 'readwrite', (t) => {
      const s = t.objectStore('queue')
      s.add({ method: 'POST', path: '/items', body: { title: 'Milk' }, kind: 'create', title: 'Milk', key: 'k-1', userId: 'usr_1', ambiguous: true, createdAt: 1, attempts: 1 })
      s.add({ method: 'PATCH', path: '/items/itm_b', body: { title: 'B' }, ifMatch: '"r1"', kind: 'update', itemId: 'itm_b', title: 'B', key: 'p-1', userId: 'usr_1', localRevision: 2, createdAt: 2, attempts: 0 })
      s.add({ method: 'POST', path: '/items/itm_c/complete', kind: 'complete', itemId: 'itm_c', title: 'C', key: 'p-2', userId: 'usr_1', createdAt: 3, attempts: 0 })
      return Promise.resolve()
    })
    const problem = (status: number, code: string, detail: string) => ({ status, body: { type: 'about:blank', title: 'x', status, code, detail, request_id: 'req_1' } })
    const srv = fakeServer((c) => {
      if (c.headers['X-CSRF-Token'] !== 'new') return problem(403, 'csrf_invalid', 'reload')
      if (c.url.endsWith('/items')) return problem(409, 'idempotency_key_reused', 'reused')
      if (c.method === 'PATCH') return problem(422, 'validation_failed', 'title: is too long')
      return { status: 200, body: item('itm_c', 2) }
    })
    const q = queue(srv.fetch, async (force) => ({ csrf: force ? 'new' : 'old', userId: 'usr_1' }), db)
    await q.ready
    expect(await q.flush()).toEqual({ outcome: 'drained', applied: 1, dropped: 2, remaining: 0 })
    expect(srv.calls[1]!.headers['Idempotency-Key']).toBe('k-1')
    expect(await q.takeNotices()).toMatchObject([{ reason: 'rejected', title: 'B', message: 'title: is too long' }])
  })

  it('keeps everything and stops at a network error, marking the attempt ambiguous', async () => {
    let up = false
    const srv = fakeServer((c) => (up ? { status: 200, body: item('itm_a', 2) } : c.method === 'GET' ? { status: 200, body: { items: [] } } : 'network'))
    const q = queue(srv.fetch)
    await q.enqueue(complete('itm_a'))
    await q.enqueue(complete('itm_b'))
    const r = await q.flush()
    expect(r.outcome).toBe('offline')
    expect(r.remaining).toBe(2)
    expect(srv.calls).toHaveLength(1) // the second write is not sent ahead of the first
    const [first] = q.getState().entries
    expect(first).toMatchObject({ attempts: 1, ambiguous: true })
    up = true
    expect((await q.flush()).outcome).toBe('drained')
    expect(q.count()).toBe(0)
  })

  it('retries later on 5xx and 429 without dropping', async () => {
    const statuses = [503, 429, 200]
    const srv = fakeServer((_c, i) => ({ status: statuses[i - 1]!, body: statuses[i - 1] === 200 ? item('itm_a', 2) : { detail: 'busy' } }))
    const q = queue(srv.fetch)
    await q.enqueue(complete('itm_a'))
    expect((await q.flush()).outcome).toBe('retry')
    expect((await q.flush()).outcome).toBe('retry')
    expect(q.getState().entries[0]!.attempts).toBe(2)
    expect((await q.flush()).outcome).toBe('drained')
  })

  it('drops conflicts (412) and permanent 4xx with a notice, and carries on', async () => {
    const srv = fakeServer((c) => {
      if (c.url.endsWith('/itm_a')) return { status: 412, body: { code: 'precondition_failed', detail: 'changed' } }
      if (c.url.endsWith('/itm_b/complete')) return { status: 404, body: { code: 'not_found', detail: 'Item not found.' } }
      return { status: 200, body: item('itm_c', 2) }
    })
    const q = queue(srv.fetch)
    await q.enqueue(patch('itm_a', { title: 'A' }, '"r1"'))
    await q.enqueue(complete('itm_b'))
    await q.enqueue(complete('itm_c'))
    const r = await q.flush()
    expect(r).toEqual({ outcome: 'drained', applied: 1, dropped: 2, remaining: 0 })
    const notices = await q.takeNotices()
    expect(notices.map((x) => [x.reason, x.kind, x.title, x.message])).toEqual([
      ['conflict', 'update', 'Item itm_a', 'changed'],
      ['rejected', 'complete', 'Item itm_b', 'Item not found.'],
    ])
    expect(await q.takeNotices()).toEqual([]) // taken once
  })

  it('stops on 401 and keeps the writes for when the user signs in again', async () => {
    const srv = fakeServer(() => ({ status: 401, body: { code: 'unauthenticated' } }))
    const q = queue(srv.fetch)
    await q.enqueue(complete('itm_a'))
    expect((await q.flush()).outcome).toBe('signed-out')
    expect(q.count()).toBe(1)
    const signedOut = queue(srv.fetch, async () => null)
    await signedOut.enqueue(complete('itm_a'))
    expect((await signedOut.flush()).outcome).toBe('signed-out')
    expect(srv.calls).toHaveLength(1)
  })

  it('refreshes the CSRF token once when the server rejects it', async () => {
    const srv = fakeServer((c) => (c.headers['X-CSRF-Token'] === 'new' ? { status: 200, body: item('itm_a', 2) } : { status: 403, body: { code: 'csrf_invalid', detail: 'reload' } }))
    const forced: boolean[] = []
    const q = queue(srv.fetch, async (force) => {
      forced.push(force)
      return { csrf: force ? 'new' : 'old', userId: 'usr_1' }
    })
    await q.enqueue(complete('itm_a'))
    expect((await q.flush()).outcome).toBe('drained')
    expect(forced).toEqual([false, true])
  })

  it('never sends another user’s writes and drops them silently', async () => {
    const srv = fakeServer(() => ({ status: 200, body: item('itm_b', 2) }))
    const q = queue(srv.fetch)
    await q.enqueue(complete('itm_a', { userId: 'usr_other' }))
    await q.enqueue(complete('itm_b'))
    const r = await q.flush()
    expect(r.applied).toBe(1)
    expect(srv.calls.map((c) => c.url)).toEqual(['http://orbit.test/api/v1/items/itm_b/complete'])
    expect(await q.takeNotices()).toEqual([])
  })

  it('points later writes at the revision the server assigned', async () => {
    // The item was open already: a reopen changes nothing, so the server's revision does not move.
    const srv = fakeServer((c) => ({ status: 200, body: item('itm_a', c.method === 'POST' ? 4 : 5) }))
    const q = queue(srv.fetch)
    // Optimistic copy claimed r5 after completing; the edit was based on it.
    await q.enqueue({ ...complete('itm_a', { localRevision: 5 }), path: '/items/itm_a/reopen', kind: 'reopen' })
    await q.enqueue(patch('itm_a', { title: 'Renamed' }, '"r5"', { localRevision: 6 }))
    await q.flush()
    expect(srv.calls[1]!.headers['If-Match']).toBe('"r4"')
  })

  it('survives a reload: a new queue on the same database replays what was left', async () => {
    const srv = fakeServer(() => 'network')
    const first = queue(srv.fetch, undefined, 'reload-db')
    await first.enqueue(complete('itm_a'))
    await first.enqueue(complete('itm_b'))
    first.close()
    await closeDB('reload-db')
    const ok = fakeServer((c) => ({ status: 200, body: item(c.url.split('/')[5]!, 2) }))
    const second = queue(ok.fetch, undefined, 'reload-db')
    await second.ready
    expect(second.pending().map((e) => e.itemId)).toEqual(['itm_a', 'itm_b'])
    expect((await second.flush()).applied).toBe(2)
  })

  it('sends a create with its Idempotency-Key, so a replay after an interrupted attempt answers with the same item', async () => {
    const srv = fakeServer(() => ({ status: 200, body: { id: 'itm_new', revision: 1 } }))
    const applied: unknown[] = []
    const q = new OfflineQueue({ dbName: `test-${++n}`, origin: 'http://orbit.test', fetch: srv.fetch, session: async () => ({ csrf: 't', userId: 'usr_1' }), broadcast: false, onApplied: (_e, b) => applied.push(b) })
    open.push(q)
    await q.enqueue({ method: 'POST', path: '/items', body: { title: 'Milk' }, kind: 'create', key: 'ck-1', title: 'Milk', ambiguous: true, userId: 'usr_1' })
    expect((await q.flush()).applied).toBe(1)
    // No list scan: one POST, with the key the first attempt used.
    expect(srv.calls.map((c) => [c.method, c.headers['Idempotency-Key']])).toEqual([['POST', 'ck-1']])
    expect(applied).toEqual([{ id: 'itm_new', revision: 1 }])
  })

  it('only creates carry an Idempotency-Key', async () => {
    const srv = fakeServer((c) => ({ status: 200, body: item(c.url.split('/')[5]!, 2) }))
    const q = queue(srv.fetch)
    await q.enqueue(complete('itm_a'))
    await q.flush()
    expect(srv.calls[0]!.headers['Idempotency-Key']).toBeUndefined()
  })

  it('drops a create quietly when its key was used and the item deleted since (409 idempotency_key_reused)', async () => {
    const srv = fakeServer(() => ({ status: 409, body: { code: 'idempotency_key_reused', detail: 'reused' } }))
    const q = queue(srv.fetch)
    await q.enqueue({ method: 'POST', path: '/items', body: { title: 'Milk' }, kind: 'create', key: 'ck-2', title: 'Milk', userId: 'usr_1' })
    expect(await q.flush()).toMatchObject({ outcome: 'drained', applied: 0, dropped: 1, remaining: 0 })
    expect(await q.takeNotices()).toEqual([])
  })

  it('replays a reopen as POST /items/{id}/reopen and treats a 412-free success as applied', async () => {
    const srv = fakeServer((c) => ({ status: 200, body: item(c.url.split('/')[5]!, 3, { status: 'open' }) }))
    const q = queue(srv.fetch)
    await q.enqueue({ method: 'POST', path: '/items/itm_a/reopen', kind: 'reopen', itemId: 'itm_a', key: 'k-r', userId: 'usr_1' })
    expect((await q.flush()).applied).toBe(1)
    expect(srv.calls[0]).toMatchObject({ method: 'POST' })
    expect(srv.calls[0]!.url).toMatch(/\/items\/itm_a\/reopen$/)
  })

  it('treats a 412 after an interrupted attempt as applied when the server already shows the change', async () => {
    const srv = fakeServer((c) => (c.method === 'GET' ? { status: 200, body: item('itm_a', 3, { title: 'Renamed' }) } : { status: 412, body: { detail: 'changed' } }))
    const q = queue(srv.fetch)
    await q.enqueue(patch('itm_a', { title: 'Renamed' }, '"r2"', { ambiguous: true }))
    expect(await q.flush()).toMatchObject({ applied: 1, dropped: 0 })
  })

  it('clear(keepUser) forgets other users’ writes only', async () => {
    const q = queue(fakeServer(() => 'network').fetch)
    await q.enqueue(complete('itm_a', { userId: 'usr_other' }))
    await q.enqueue(complete('itm_b'))
    await q.clear('usr_1')
    expect(q.pending().map((e) => e.itemId)).toEqual(['itm_b'])
    await q.clear()
    expect(q.count()).toBe(0)
  })

  it('sees a write as pending while it is still being stored', async () => {
    const q = queue(fakeServer(() => 'network').fetch)
    const p = q.enqueue(complete('itm_a'))
    expect(q.hasPendingFor('itm_a')).toBe(true)
    expect(q.hasPendingFor('itm_b')).toBe(false)
    await p
    expect(q.hasPendingFor('itm_a')).toBe(true)
  })

  it('notifies subscribers', async () => {
    const q = queue(fakeServer(() => ({ status: 200, body: item('itm_a', 2) })).fetch)
    const counts: number[] = []
    q.subscribe(() => counts.push(q.count()))
    await q.enqueue(complete('itm_a'))
    await q.flush()
    expect(counts).toContain(1)
    expect(counts.at(-1)).toBe(0)
  })
})

describe('changeHolds', () => {
  it.each([
    ['title', { title: 'A' }, { title: 'A' }, true],
    ['title differs', { title: 'A' }, { title: 'B' }, false],
    ['due same instant', { due_at: '2026-11-15T10:00:00Z' }, { due_at: '2026-11-15T10:00:00.000Z' }, true],
    ['cleared due', { due_at: null }, { due_at: null }, true],
    ['triaged', { triaged: true }, { triaged_at: '2026-11-15T10:00:00Z' }, true],
    ['set label', { set_labels: { urgency: 'high' } }, { labels: { urgency: 'high' } }, true],
    ['unset label still there', { unset_labels: ['urgency'] }, { labels: { urgency: 'high' } }, false],
    ['tags any order', { tags: ['a', 'b'] }, { tags: ['b', 'a'] }, true],
    ['unknown field', { reminders: [] }, {}, false],
  ])('%s', (_name, body, server, want) => {
    expect(changeHolds({ kind: 'update', body }, { labels: {}, tags: [], ...server })).toBe(want)
  })

  it('checks complete and triage by state', () => {
    expect(changeHolds({ kind: 'complete' }, { status: 'done' })).toBe(true)
    expect(changeHolds({ kind: 'complete' }, { status: 'open' })).toBe(false)
    expect(changeHolds({ kind: 'triage' }, { triaged_at: null })).toBe(false)
  })
})

describe('changeHolds and kind', () => {
  it('recognises a conversion the server already has', () => {
    expect(changeHolds({ kind: 'update', body: { kind: 'note' } }, { kind: 'note' })).toBe(true)
    expect(changeHolds({ kind: 'update', body: { kind: 'note' } }, { kind: 'task' })).toBe(false)
  })
})

describe('OfflineQueue after a write that carries no If-Match', () => {
  /** An item at revision 4 on a server that checks If-Match; `elsewhere` writes another device made meanwhile. */
  function revisionServer(elsewhere: number) {
    const state = { revision: 4 + elsewhere, sent: [] as string[] }
    const srv = fakeServer((c) => {
      const match = c.headers['If-Match']
      if (match && match !== `"r${state.revision}"`) return { status: 412, body: { code: 'revision_mismatch', detail: 'changed' } }
      if (c.body) state.sent.push(Object.values(c.body as Record<string, string>).join())
      return { status: 200, body: item('itm_a', ++state.revision) }
    })
    return { ...srv, state }
  }
  // As the panel queues them offline: a finish, then two pauses in typing, each edit on the copy before it.
  async function fill(q: OfflineQueue) {
    await q.enqueue(complete('itm_a', { localRevision: 5 }))
    await q.enqueue(patch('itm_a', { title: 'Bins o' }, '"r5"', { localRevision: 6 }))
    await q.enqueue(patch('itm_a', { title: 'Bins out' }, '"r6"', { localRevision: 7 }))
  }

  it('sends the later edits on its revision when nothing else changed', async () => {
    const srv = revisionServer(0)
    const q = queue(srv.fetch)
    await fill(q)
    expect(await q.flush()).toMatchObject({ applied: 3, dropped: 0 })
    expect(srv.state.sent).toEqual(['Bins o', 'Bins out'])
  })

  it.each([1, 2])('refuses every later edit when the item changed elsewhere (%i writes)', async (elsewhere) => {
    const srv = revisionServer(elsewhere)
    const q = queue(srv.fetch)
    await fill(q)
    expect(await q.flush()).toMatchObject({ applied: 1, dropped: 2 })
    expect(srv.state.sent).toEqual([])
    expect((await q.takeNotices()).map((n) => n.reason)).toEqual(['conflict', 'conflict'])
  })

  it('sends the edits after one refused for another reason on the revision it had', async () => {
    let n = 0
    const srv = fakeServer((c) => (++n === 1 ? { status: 422, body: { code: 'validation_failed', detail: 'no' } } : c.headers['If-Match'] === '"r4"' ? { status: 200, body: item('itm_a', 5) } : { status: 412 }))
    const q = queue(srv.fetch)
    await q.enqueue(patch('itm_a', { title: '' }, '"r4"', { localRevision: 5 }))
    await q.enqueue(patch('itm_a', { body_md: 'x' }, '"r5"', { localRevision: 6 }))
    expect(await q.flush()).toMatchObject({ applied: 1, dropped: 1 })
  })
})

describe('OfflineQueue when the answer to a finish was lost', () => {
  type Loss = 'network' | 503
  /** Like the server: every "complete" raises the revision, also on a done item. `lose` drops the next answer after saving. */
  function itemServer(done = false) {
    const state = { revision: done ? 5 : 4, status: done ? 'done' : 'open', title: 'Bins', lose: undefined as Loss | undefined, read: undefined as Loss | 401 | undefined }
    const answer = (): Reply => {
      const lose = state.lose
      state.lose = undefined
      if (lose) return lose === 'network' ? lose : { status: lose }
      return { status: 200, body: item('itm_a', state.revision, { status: state.status, title: state.title }) }
    }
    const srv = fakeServer((c) => {
      if (c.method === 'GET') {
        if (state.read) return state.read === 'network' ? state.read : { status: state.read }
        return answer()
      }
      const match = c.headers['If-Match']
      if (match && match !== `"r${state.revision}"`) return { status: 412 }
      if (c.method === 'POST') state.status = 'done'
      else state.title = (c.body as { title: string }).title
      state.revision++
      return answer()
    })
    const writes = () => srv.calls.filter((c) => c.method !== 'GET').map((c) => c.method)
    return { ...srv, state, writes }
  }
  const tick = (extra: Partial<QueuedRequest> = {}) => complete('itm_a', { localRevision: 5, ...extra })
  const typed = () => patch('itm_a', { title: 'Bins out' }, '"r5"', { localRevision: 6 })

  it('does not send a finish again that the server has (answer lost on the page)', async () => {
    const srv = itemServer(true)
    const q = queue(srv.fetch)
    await q.enqueue(tick({ ambiguous: true }))
    await q.enqueue(typed())
    expect(await q.flush()).toMatchObject({ applied: 2, dropped: 0 })
    expect(srv.writes()).toEqual(['PATCH'])
    expect(srv.state.title).toBe('Bins out')
  })

  it.each<Loss>(['network', 503])('does not send it again when the answer is lost during sync (%s)', async (loss) => {
    const srv = itemServer()
    const q = queue(srv.fetch)
    await q.enqueue(tick())
    await q.enqueue(typed())
    srv.state.lose = loss
    expect((await q.flush()).remaining).toBe(2)
    expect(await q.flush()).toMatchObject({ applied: 2, dropped: 0 })
    expect(srv.writes()).toEqual(['POST', 'PATCH'])
    expect(srv.state.title).toBe('Bins out')
  })

  it('reads the item first for a queue stored by 0.5.0', async () => {
    const srv = itemServer(true)
    const name = `test-${++n}`
    const old = [{ ...tick({ ambiguous: true }), createdAt: 1, attempts: 1 }, { ...typed(), createdAt: 2, attempts: 0 }]
    await tx(name, 'queue', 'readwrite', async (t) => {
      for (const e of old) await req(t.objectStore('queue').add(e))
    })
    const q = queue(srv.fetch, undefined, name)
    await q.ready
    expect(await q.flush()).toMatchObject({ applied: 2, dropped: 0 })
    expect(srv.writes()).toEqual(['PATCH'])
  })

  it('marks a finish as possibly delivered before sending it, so a sync cut short is covered', async () => {
    const srv = itemServer()
    let stored: number | undefined
    const q: OfflineQueue = queue((async (input: RequestInfo | URL, init?: RequestInit) => {
      await q.refresh()
      stored = q.getState().entries[0]?.attempts
      return srv.fetch(input, init)
    }) as typeof fetch)
    await q.enqueue(tick())
    await q.flush()
    expect(stored).toBe(1)
  })

  it.each<Loss | 401>(['network', 503, 401])('waits, dropping nothing, while the item cannot be read (%s)', async (read) => {
    const srv = itemServer(true)
    const q = queue(srv.fetch)
    await q.enqueue(tick({ ambiguous: true }))
    await q.enqueue(typed())
    srv.state.read = read
    expect(await q.flush()).toMatchObject({ applied: 0, dropped: 0, remaining: 2 })
    expect(srv.writes()).toEqual([])
    srv.state.read = undefined
    expect(await q.flush()).toMatchObject({ applied: 2, dropped: 0 })
  })

  it('still refuses the later edit when the item changed elsewhere after the finish', async () => {
    const srv = itemServer(true)
    srv.state.revision = 6
    srv.state.title = 'Theirs'
    const q = queue(srv.fetch)
    await q.enqueue(tick({ ambiguous: true }))
    await q.enqueue(typed())
    expect(await q.flush()).toMatchObject({ applied: 1, dropped: 1 })
    expect(srv.state.title).toBe('Theirs')
    expect((await q.takeNotices()).map((x) => x.reason)).toEqual(['conflict'])
  })

  it('sends a finish that never arrived', async () => {
    const srv = itemServer()
    const q = queue(srv.fetch)
    await q.enqueue(tick({ ambiguous: true }))
    await q.enqueue(typed())
    expect(await q.flush()).toMatchObject({ applied: 2, dropped: 0 })
    expect(srv.writes()).toEqual(['POST', 'PATCH'])
  })
})

describe('OfflineQueue when a change was saved but its answer was not', () => {
  type Loss = '503 after saving' | 'sync cut off'
  const losses: Loss[] = ['503 after saving', 'sync cut off']
  type ReadFault = 503 | 429 | 401 | 'cut off'

  /** An ordinary item on a server that compares If-Match. `lose` drops the answer to the next write, after saving it. */
  function plainServer() {
    const state = { revision: 1, status: 'open', title: 'Bins', body_md: '', lose: undefined as Loss | undefined, read: undefined as ReadFault | undefined }
    const current = () => item('itm_a', state.revision, { status: state.status, title: state.title, body_md: state.body_md })
    const db = `lost-${++n}`
    const kept = `${db}-kept`
    /** What the queue had stored when the app was closed mid-request. */
    const keep = async () => {
      const all = await tx(db, 'queue', 'readonly', (t) => req(t.objectStore('queue').getAll() as IDBRequest<object[]>))
      await tx(kept, 'queue', 'readwrite', async (t) => {
        for (const e of all) await req(t.objectStore('queue').add(e))
      })
    }
    const calls: Call[] = []
    const inner = fakeServer((c) => {
      if (c.method === 'GET') return state.read === undefined || state.read === 'cut off' ? { status: 200, body: current() } : { status: state.read }
      if (c.headers['If-Match'] && c.headers['If-Match'] !== `"r${state.revision}"`) return { status: 412 }
      Object.assign(state, c.method === 'POST' ? { status: 'done' } : c.body)
      state.revision++
      return { status: 200, body: current() }
    })
    const fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const method = init?.method ?? 'GET'
      calls.push({ method, url: String(input), headers: {} })
      const res = await inner.fetch(input, init)
      if (method === 'GET') return state.read === 'cut off' ? new Response('{"id":', { status: 200 }) : res
      const lose = res.ok ? state.lose : undefined
      if (!lose) return res
      state.lose = undefined
      if (lose === '503 after saving') return new Response(null, { status: 503 })
      await keep()
      throw new TypeError('the app was closed')
    }) as typeof globalThis.fetch
    const q = queue(fetch, undefined, db)
    /** reopenApp is the next sync: after a cut-off one, a new queue on what was stored. */
    const reopenApp = async (loss: Loss) => {
      if (loss !== 'sync cut off') return q
      const next = queue(fetch, undefined, kept)
      await next.ready
      return next
    }
    return { state, calls, q, reopenApp, db }
  }
  const finish = () => patch('itm_a', { status: 'done' }, '"r1"', { localRevision: 2 })
  const title = (rev: number) => patch('itm_a', { title: 'Bins out' }, `"r${rev}"`, { localRevision: rev + 1 })
  const notes = (rev: number) => patch('itm_a', { body_md: 'Green one' }, `"r${rev}"`, { localRevision: rev + 1 })

  it.each(losses)('keeps a title typed after finishing in the panel (%s)', async (loss) => {
    const srv = plainServer()
    await srv.q.enqueue(finish())
    await srv.q.enqueue(title(2))
    srv.state.lose = loss
    await srv.q.flush()
    const q = await srv.reopenApp(loss)
    expect(await q.flush()).toMatchObject({ applied: 2, dropped: 0, remaining: 0 })
    expect(srv.state).toMatchObject({ status: 'done', title: 'Bins out', revision: 3 })
    expect(await q.takeNotices()).toEqual([])
  })

  it.each(losses)('keeps notes typed after a title (%s)', async (loss) => {
    const srv = plainServer()
    await srv.q.enqueue(title(1))
    await srv.q.enqueue(notes(2))
    srv.state.lose = loss
    await srv.q.flush()
    const q = await srv.reopenApp(loss)
    expect(await q.flush()).toMatchObject({ applied: 2, dropped: 0, remaining: 0 })
    expect(srv.state).toMatchObject({ title: 'Bins out', body_md: 'Green one', revision: 3 })
    expect(await q.takeNotices()).toEqual([])
  })

  it.each(losses)('still gives the conflict when the item then changed elsewhere (%s)', async (loss) => {
    const srv = plainServer()
    await srv.q.enqueue(title(1))
    await srv.q.enqueue(notes(2))
    srv.state.lose = loss
    await srv.q.flush()
    Object.assign(srv.state, { body_md: 'Theirs', revision: 3 })
    const q = await srv.reopenApp(loss)
    expect(await q.flush()).toMatchObject({ applied: 1, dropped: 1, remaining: 0 })
    expect(srv.state.body_md).toBe('Theirs')
    expect((await q.takeNotices()).map((x) => x.reason)).toEqual(['conflict'])
  })

  it.each<ReadFault>([503, 429, 401, 'cut off'])('waits, dropping nothing, while the item cannot be read after a 412 (%s)', async (read) => {
    const srv = plainServer()
    await srv.q.enqueue(title(1))
    await srv.q.enqueue(notes(2))
    srv.state.lose = '503 after saving'
    await srv.q.flush()
    srv.state.read = read
    expect(await srv.q.flush()).toMatchObject({ outcome: read === 401 ? 'signed-out' : 'retry', applied: 0, dropped: 0, remaining: 2 })
    srv.state.read = undefined
    expect(await srv.q.flush()).toMatchObject({ applied: 2, dropped: 0 })
    expect(srv.state.body_md).toBe('Green one')
  })

  // 0.5.0 stored nothing about an attempt it had started: after the app closed mid-request, its entries look unsent.
  const tick = () => complete('itm_a', { localRevision: 2 })
  it.each([
    { name: 'finish then title', first: finish(), then: title(2), saved: { status: 'done' }, end: { status: 'done', title: 'Bins out' } },
    { name: 'title then notes', first: title(1), then: notes(2), saved: { title: 'Bins out' }, end: { title: 'Bins out', body_md: 'Green one' } },
    { name: 'list tick then title', first: tick(), then: title(2), saved: { status: 'done' }, end: { status: 'done', title: 'Bins out' } },
  ])('keeps the later edit of a queue stored by 0.5.0 ($name)', async ({ first, then, saved, end }) => {
    const srv = plainServer()
    await tx(srv.db, 'queue', 'readwrite', async (t) => {
      for (const e of [first, then]) await req(t.objectStore('queue').add({ ...e, createdAt: 1, attempts: 0 }))
    })
    // The server saved the first change before the app was closed.
    Object.assign(srv.state, saved, { revision: 2 })
    await srv.q.refresh()
    expect(await srv.q.flush()).toMatchObject({ applied: 2, dropped: 0, remaining: 0 })
    expect(srv.state).toMatchObject({ ...end, revision: 3 })
    expect(await srv.q.takeNotices()).toEqual([])
  })

  it('does not read the item after a 412 for a new entry that was never sent', async () => {
    const srv = plainServer()
    await srv.q.enqueue(title(1))
    Object.assign(srv.state, { title: 'Bins out', revision: 2 })
    expect(await srv.q.flush()).toMatchObject({ applied: 0, dropped: 1 })
    expect(srv.calls.map((c) => c.method)).toEqual(['PATCH'])
  })

  it('does not send a finish again while the read of the item is cut off', async () => {
    const srv = plainServer()
    await srv.q.enqueue(complete('itm_a', { localRevision: 2 }))
    await srv.q.enqueue(title(2))
    srv.state.lose = '503 after saving'
    await srv.q.flush()
    srv.state.read = 'cut off'
    expect(await srv.q.flush()).toMatchObject({ outcome: 'retry', applied: 0, dropped: 0, remaining: 2 })
    expect(srv.calls.filter((c) => c.method === 'POST')).toHaveLength(1)
    srv.state.read = undefined
    expect(await srv.q.flush()).toMatchObject({ applied: 2, dropped: 0 })
    expect(srv.state.title).toBe('Bins out')
  })
})
