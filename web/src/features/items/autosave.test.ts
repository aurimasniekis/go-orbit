import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '@/lib/api/client'
import type { Item, PatchItemInput } from '@/lib/api/types'
import { createSaveQueue, type SaveState } from './autosave'
import { makeItem } from './test-fixtures'

interface Sent {
  patch: PatchItemInput
  ifMatch: string
  resolve: (i: Item) => void
  reject: (e: unknown) => void
}

function setup(rev = 3) {
  const sent: Sent[] = []
  const states: SaveState[] = []
  let revision = rev
  const onSaved = vi.fn((it: Item) => (revision = it.revision))
  const onConflict = vi.fn()
  const onError = vi.fn()
  const q = createSaveQueue({
    send: (patch, ifMatch) => new Promise<Item>((resolve, reject) => sent.push({ patch, ifMatch, resolve, reject })),
    revision: () => revision,
    onState: (s) => states.push(s),
    onSaved,
    onConflict,
    onError,
    delay: 500,
  })
  return { q, sent, states, onSaved, onConflict, onError, setRevision: (r: number) => (revision = r) }
}

const conflict = () => new ApiError(412, 'revision_mismatch', 'changed', 'req', { current_etag: '"r7"' })

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

describe('createSaveQueue', () => {
  it('debounces typed edits into one PATCH with If-Match of the starting revision', async () => {
    const { q, sent } = setup()
    q.queue({ title: 'A' })
    await vi.advanceTimersByTimeAsync(300)
    q.queue({ title: 'AB' })
    q.queue({ body_md: 'notes' })
    await vi.advanceTimersByTimeAsync(499)
    expect(sent).toHaveLength(0)
    await vi.advanceTimersByTimeAsync(1)
    expect(sent).toHaveLength(1)
    expect(sent[0]!.patch).toEqual({ title: 'AB', body_md: 'notes' })
    expect(sent[0]!.ifMatch).toBe('"r3"')
  })

  it('immediate edits skip the debounce', async () => {
    const { q, sent } = setup()
    q.queue({ status: 'done' }, { immediate: true })
    await vi.advanceTimersByTimeAsync(0)
    expect(sent).toHaveLength(1)
  })

  it('keeps one request in flight and sends the next with the new revision', async () => {
    const { q, sent, states } = setup()
    q.queue({ title: 'one' }, { immediate: true })
    await vi.advanceTimersByTimeAsync(0)
    q.queue({ title: 'two' }, { immediate: true })
    await vi.advanceTimersByTimeAsync(0)
    expect(sent).toHaveLength(1)
    expect(q.unsaved()).toEqual({ title: 'two' })
    sent[0]!.resolve(makeItem({ revision: 4, title: 'one' }))
    await vi.advanceTimersByTimeAsync(0)
    expect(sent).toHaveLength(2)
    expect(sent[1]!.ifMatch).toBe('"r4"')
    sent[1]!.resolve(makeItem({ revision: 5, title: 'two' }))
    await vi.advanceTimersByTimeAsync(0)
    expect(states.at(-1)).toBe('saved')
    expect(q.unsaved()).toBeNull()
  })

  it('a 412 stops in conflict with the edits kept; overwrite resends them against the current ETag', async () => {
    const { q, sent, onConflict, states } = setup()
    q.queue({ title: 'mine' }, { immediate: true })
    await vi.advanceTimersByTimeAsync(0)
    sent[0]!.reject(conflict())
    await vi.advanceTimersByTimeAsync(0)
    expect(states.at(-1)).toBe('conflict')
    expect(onConflict).toHaveBeenCalledOnce()

    // Further edits wait with the conflicting ones.
    q.queue({ body_md: 'more' })
    await vi.advanceTimersByTimeAsync(1000)
    expect(sent).toHaveLength(1)
    expect(q.unsaved()).toEqual({ title: 'mine', body_md: 'more' })

    const done = q.overwrite()
    await vi.advanceTimersByTimeAsync(0)
    expect(sent[1]!.ifMatch).toBe('"r7"')
    expect(sent[1]!.patch).toEqual({ title: 'mine', body_md: 'more' })
    sent[1]!.resolve(makeItem({ revision: 8 }))
    await done
    expect(states.at(-1)).toBe('saved')
  })

  it('discard drops the conflicting edits', async () => {
    const { q, sent, states } = setup()
    q.queue({ title: 'mine' }, { immediate: true })
    await vi.advanceTimersByTimeAsync(0)
    sent[0]!.reject(conflict())
    await vi.advanceTimersByTimeAsync(0)
    q.discard()
    expect(q.unsaved()).toBeNull()
    expect(states.at(-1)).toBe('idle')
    q.queue({ title: 'again' }, { immediate: true })
    await vi.advanceTimersByTimeAsync(0)
    expect(sent).toHaveLength(2)
  })

  it('other failures report the patch and leave nothing pending', async () => {
    const { q, sent, onError, states } = setup()
    q.queue({ title: 'x' }, { immediate: true })
    await vi.advanceTimersByTimeAsync(0)
    sent[0]!.reject(new ApiError(500, 'internal', 'boom'))
    await vi.advanceTimersByTimeAsync(0)
    expect(onError).toHaveBeenCalledWith(expect.any(ApiError), { title: 'x' })
    expect(states.at(-1)).toBe('error')
    expect(q.unsaved()).toBeNull()
  })

  it('a failure keeps the edits made meanwhile and sends them on the same revision', async () => {
    const { q, sent, states } = setup()
    q.queue({ status: 'done' }, { immediate: true })
    await vi.advanceTimersByTimeAsync(0)
    q.queue({ title: 'typed' })
    sent[0]!.reject(new ApiError(500, 'internal', 'boom'))
    await vi.advanceTimersByTimeAsync(0)
    expect(sent[1]).toMatchObject({ patch: { title: 'typed' }, ifMatch: '"r3"' })
    sent[1]!.resolve(makeItem({ revision: 4 }))
    await vi.advanceTimersByTimeAsync(0)
    expect(states.at(-1)).toBe('saved')
    expect(q.unsaved()).toBeNull()
  })

  it('run sends pending edits first, and later ones build on what it returns', async () => {
    const { q, sent, onSaved } = setup()
    q.queue({ title: 'a' })
    let finish: (i: Item) => void = () => {}
    const action = vi.fn(() => new Promise<Item>((r) => (finish = r)))
    const done = q.run(action)
    await vi.advanceTimersByTimeAsync(0)
    expect(action).not.toHaveBeenCalled()
    sent[0]!.resolve(makeItem({ revision: 4 }))
    await vi.advanceTimersByTimeAsync(0)
    expect(action).toHaveBeenCalledOnce()
    q.queue({ title: 'ab' }, { immediate: true })
    await vi.advanceTimersByTimeAsync(0)
    expect(sent).toHaveLength(1)
    finish(makeItem({ revision: 5 }))
    await vi.advanceTimersByTimeAsync(0)
    expect(onSaved).toHaveBeenLastCalledWith(expect.objectContaining({ revision: 5 }))
    expect(sent[1]!.ifMatch).toBe('"r5"')
    sent[1]!.resolve(makeItem({ revision: 6 }))
    await done
    expect(q.unsaved()).toBeNull()
  })

  it('flush sends pending edits without waiting for the debounce', async () => {
    const { q, sent } = setup()
    q.queue({ title: 'closing' })
    const f = q.flush()
    await vi.advanceTimersByTimeAsync(0)
    expect(sent).toHaveLength(1)
    sent[0]!.resolve(makeItem({ revision: 4 }))
    await f
  })

  it('an idle editor starts from the newest revision it has seen', async () => {
    const { q, sent, setRevision } = setup(3)
    setRevision(6)
    q.queue({ title: 'x' }, { immediate: true })
    await vi.advanceTimersByTimeAsync(0)
    expect(sent[0]!.ifMatch).toBe('"r6"')
  })

  it('tells the listener once its change is saved, with what was queued since', async () => {
    const { q, sent } = setup()
    const first = vi.fn()
    const second = vi.fn()
    q.queue({ status: 'done' }, { immediate: true, onSaved: first })
    await vi.advanceTimersByTimeAsync(0)
    q.queue({ status: 'open' }, { immediate: true, onSaved: second })
    sent[0]!.resolve(makeItem({ status: 'done', revision: 4 }))
    await vi.advanceTimersByTimeAsync(0)
    expect(first).toHaveBeenCalledWith(expect.objectContaining({ revision: 4 }), { status: 'open' })
    expect(second).not.toHaveBeenCalled()
    expect(sent[1]!.ifMatch).toBe('"r4"')
    sent[1]!.resolve(makeItem({ revision: 5 }))
    await vi.advanceTimersByTimeAsync(0)
    expect(second).toHaveBeenCalledWith(expect.objectContaining({ revision: 5 }), null)
    expect(first).toHaveBeenCalledTimes(1)
  })

  it('keeps listeners through a conflict and an overwrite, and drops them on discard', async () => {
    const { q, sent } = setup()
    const kept = vi.fn()
    const dropped = vi.fn()
    q.queue({ status: 'done' }, { immediate: true, onSaved: kept })
    await vi.advanceTimersByTimeAsync(0)
    sent[0]!.reject(conflict())
    await vi.advanceTimersByTimeAsync(0)
    void q.overwrite()
    sent[1]!.resolve(makeItem({ revision: 8 }))
    await vi.advanceTimersByTimeAsync(0)
    expect(kept).toHaveBeenCalledTimes(1)
    q.queue({ status: 'done' }, { onSaved: dropped })
    q.discard()
    q.queue({ title: 'x' }, { immediate: true })
    await vi.advanceTimersByTimeAsync(0)
    sent[2]!.resolve(makeItem({ revision: 9 }))
    await vi.advanceTimersByTimeAsync(0)
    expect(dropped).not.toHaveBeenCalled()
  })

  it.each<[string, Partial<Item>]>([
    ['a plain change', { revision: 4, status: 'open' }],
    ['a reopen back to in progress, two writes', { revision: 5, status: 'in_progress' }],
  ])('run moves later edits past %s of its own', async (_, result) => {
    const { q, sent } = setup()
    let finish: (i: Item) => void = () => {}
    const done = q.run(() => new Promise<Item>((r) => (finish = r)))
    await vi.advanceTimersByTimeAsync(0)
    q.queue({ title: 'typed' })
    finish(makeItem(result))
    await vi.advanceTimersByTimeAsync(0)
    expect(sent[0]!.ifMatch).toBe(`"r${result.revision}"`)
    sent[0]!.resolve(makeItem({ revision: result.revision! + 1 }))
    await done
  })

  it.each<[string, Partial<Item>]>([
    ['a plain change', { revision: 5, status: 'open' }],
    ['a reopen back to in progress', { revision: 6, status: 'in_progress' }],
  ])('run keeps the old base when something else changed before %s', async (_, result) => {
    const { q, sent, onConflict } = setup()
    let finish: (i: Item) => void = () => {}
    const done = q.run(() => new Promise<Item>((r) => (finish = r)))
    await vi.advanceTimersByTimeAsync(0)
    q.queue({ title: 'typed' })
    finish(makeItem(result))
    await vi.advanceTimersByTimeAsync(0)
    expect(sent[0]!.ifMatch).toBe('"r3"')
    sent[0]!.reject(conflict())
    await done
    expect(onConflict).toHaveBeenCalledOnce()
    expect(q.unsaved()).toEqual({ title: 'typed' })
  })

  it.each([
    ['moves', 8, '"r8"'],
    ['leaves', 9, '"r7"'],
  ])('a run during a conflict %s what "Keep mine" overwrites (revision %i)', async (_, revision, want) => {
    const { q, sent } = setup()
    q.queue({ title: 'mine' }, { immediate: true })
    await vi.advanceTimersByTimeAsync(0)
    sent[0]!.reject(conflict())
    await vi.advanceTimersByTimeAsync(0)
    await q.run(async () => makeItem({ revision, status: 'open' }))
    void q.overwrite()
    await vi.advanceTimersByTimeAsync(0)
    expect(sent[1]!.ifMatch).toBe(want)
  })
})
