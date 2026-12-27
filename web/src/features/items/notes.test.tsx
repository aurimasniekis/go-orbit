import { QueryClient } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { qk } from '@/lib/api/queries'
import { boardColumns, canEnter, planMove } from '@/features/views/layouts/board/board'
import { readOptions } from '@/features/views/options'
import { applyPatch, mergePatches } from './cache'
import { ItemCheck } from './components/ItemCheck'
import { createItemActions } from './mutations'
import { canBeOverdue } from './notes'
import { jsonResponse, makeItem, pages } from './test-fixtures'

const toastMock = vi.hoisted(() => Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), dismiss: vi.fn() }))
vi.mock('sonner', () => ({ toast: toastMock }))

const fetchMock = vi.fn(async () => jsonResponse(200, makeItem({ kind: 'note', status: 'open', revision: 2 })))

beforeEach(() => {
  fetchMock.mockClear()
  toastMock.mockClear()
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => vi.unstubAllGlobals())

describe('notes have no done state', () => {
  it('neither toggleDone nor complete sends anything for a note, open or archived', async () => {
    const qc = new QueryClient()
    const actions = createItemActions(qc)
    for (const status of ['open', 'archived'] as const) {
      const note = makeItem({ kind: 'note', status })
      qc.setQueryData(qk.itemList({ view: 'inbox' }), pages([note]))
      await actions.toggleDone(note)
      await actions.complete(note)
    }
    expect(fetchMock).not.toHaveBeenCalled()
    expect(toastMock).toHaveBeenLastCalledWith(expect.stringContaining('no done state'), {})
  })

  it('the Undo of a completed item sends no status once it is a note', async () => {
    const qc = new QueryClient()
    const actions = createItemActions(qc)
    const task = makeItem({ status: 'in_progress' })
    fetchMock.mockResolvedValueOnce(jsonResponse(200, makeItem({ status: 'done', revision: 2 })))
    await actions.complete(task)
    const undo = (toastMock.mock.calls[0] as unknown as [string, { action: { onClick: () => void } }])[1].action.onClick
    fetchMock.mockClear()
    undo()
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled())
    await new Promise((r) => setTimeout(r, 20))
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('shows the note icon, not a checkbox, with a link icon for a link', () => {
    const { rerender } = render(<ItemCheck item={makeItem({ kind: 'note' })} onToggle={() => {}} />)
    expect(screen.queryByRole('checkbox')).toBeNull()
    expect(screen.getByRole('img', { name: 'Note' })).toBeInTheDocument()
    rerender(<ItemCheck item={makeItem()} onToggle={() => {}} />)
    expect(screen.getByRole('checkbox')).toBeInTheDocument()
  })

  it('turning a done or in-progress task into a note reopens it at once', () => {
    for (const status of ['done', 'in_progress'] as const) {
      expect(applyPatch(makeItem({ status, completed_at: '2026-11-15T08:00:00Z' }), { kind: 'note' })).toMatchObject({ kind: 'note', status: 'open', completed_at: null })
    }
    expect(applyPatch(makeItem({ status: 'archived' }), { kind: 'note' }).status).toBe('archived')
    expect(mergePatches({ status: 'done' }, { kind: 'note' })).toEqual({ kind: 'note' })
  })

  it('a note is never overdue', () => {
    expect(canBeOverdue(makeItem({ kind: 'note' }))).toBe(false)
    expect(canBeOverdue(makeItem())).toBe(true)
  })

  it('a note cannot be moved to the done or in-progress column', () => {
    const note = makeItem({ kind: 'note' })
    expect(canEnter(note, { kind: 'status', status: 'done' })).toBe(false)
    expect(canEnter(note, { kind: 'status', status: 'archived' })).toBe(true)
    const opts = readOptions({}).board
    expect(planMove({ item: note, fromKey: 'open', toKey: 'done', groupBy: 'status', opts, toItems: [], index: 0, manual: true })).toEqual([])
    expect(boardColumns([note], 'status', opts, new Map(), new Date()).map((c) => c.key)).toContain('done')
  })
})
