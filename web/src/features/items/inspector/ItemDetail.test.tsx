import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { qk } from '@/lib/api/queries'
import type { Item } from '@/lib/api/types'
import { newRule } from '../repeat'
import { jsonResponse, makeItem } from '../test-fixtures'
import ItemDetail from './ItemDetail'
import { useItemEditor } from './useItemEditor'

const toastMock = vi.hoisted(() => Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn(), dismiss: vi.fn() }))
vi.mock('sonner', () => ({ toast: toastMock }))
vi.mock('../inspector-route', () => ({ useInspectorParam: () => ({ open: () => {} }) }))
// The sections below the title fetch their own data and play no part here.
vi.mock('./BodyEditor', () => ({ BodyEditor: () => null }))
vi.mock('./AttachmentsSection', () => ({ AttachmentsSection: () => null, useAttachmentUploader: () => ({ upload: () => {} }) }))
vi.mock('./CalendarSection', () => ({ CalendarSection: () => null }))
vi.mock('./LinksSection', () => ({ LinksSection: () => null }))
vi.mock('./RemindersSection', () => ({ RemindersSection: () => null }))
vi.mock('./SourceSection', () => ({ SourceSection: () => null }))
vi.mock('./fields/LabelFields', () => ({ LabelFields: () => null }))
vi.mock('./fields/TagsField', () => ({ TagsField: () => null }))
vi.mock('./fields/PlaceField', () => ({ PlaceField: () => null }))

/** A server that checks If-Match and answers each request only when told to. */
let stored: Item
let held: (() => void)[]
let statuses: number[]
let calls: string[]
/** Answers the oldest waiting request with a server error. */
let fail: () => void

beforeEach(() => {
  vi.clearAllMocks()
  stored = makeItem({ id: 'itm_a', title: 'Bins', repeat: newRule({ every: 1, unit: 'week' }), due_at: '2026-11-16T09:00:00Z', revision: 4 })
  held = []
  statuses = []
  calls = []
  vi.stubGlobal(
    'fetch',
    vi.fn((url: URL | string, init: RequestInit = {}) => {
      const path = new URL(String(url)).pathname.replace('/api/v1', '')
      const method = init.method ?? 'GET'
      if (method === 'GET') return Promise.resolve(jsonResponse(200, path === '/items/itm_a' ? stored : { items: [] }))
      calls.push(`${method} ${path} ${init.body ? String(init.body) : ''}`.trim())
      return new Promise<Response>((resolve) => {
        fail = () => resolve(jsonResponse(500, { error: { code: 'internal', message: 'boom' } }))
        held.push(() => {
          const match = (init.headers as Record<string, string>)['If-Match']
          if (match && match !== `"r${stored.revision}"`) {
            statuses.push(412)
            resolve(jsonResponse(412, { error: { code: 'revision_mismatch', message: 'changed' } }))
            return
          }
          const action = { complete: 'done', reopen: 'open', skip: 'archived' }[path.split('/')[3] ?? '']
          const patch = action ? { status: action } : (JSON.parse(String(init.body ?? '{}')) as Partial<Item>)
          stored = { ...stored, ...patch, revision: stored.revision + 1 } as Item
          if (stored.status === 'done') stored = { ...stored, next_item_id: 'itm_n', next_due_at: '2026-11-23T09:00:00Z' }
          statuses.push(200)
          resolve(jsonResponse(200, stored))
        })
      })
    }),
  )
})
afterEach(() => vi.unstubAllGlobals())

function Panel() {
  return <ItemDetail editor={useItemEditor('itm_a')} onClose={() => {}} variant="panel" />
}

function show() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } })
  qc.setQueryData(qk.item('itm_a'), stored)
  render(
    <QueryClientProvider client={qc}>
      <TooltipProvider>
        <Panel />
      </TooltipProvider>
    </QueryClientProvider>,
  )
}

/** answer lets the oldest waiting request through, once there is one. */
async function answer() {
  await waitFor(() => expect(held.length).toBeGreaterThan(0))
  held.shift()!()
}

describe('finishing a repeating item in the panel', () => {
  it('a quick second tap reopens it without a conflict', async () => {
    show()
    await userEvent.click(screen.getByRole('checkbox', { name: 'Complete Bins' }))
    await waitFor(() => expect(held).toHaveLength(1))
    await userEvent.click(screen.getByRole('checkbox', { name: 'Reopen Bins' }))
    await answer()
    await answer()
    await waitFor(() => expect(statuses).toEqual([200, 200]))
    expect(stored.status).toBe('open')
    expect(screen.queryByRole('alert')).toBeNull()
    expect(toastMock).not.toHaveBeenCalled()
  })

  it('reopening a finished one says when it no longer repeats', async () => {
    stored = { ...stored, status: 'done', next_item_id: 'itm_n' }
    show()
    // Finished, so it may become a note: no "cannot become a note" line.
    expect(screen.queryByText('A repeating item cannot become a note.')).toBeNull()
    await userEvent.click(screen.getByRole('checkbox', { name: 'Reopen Bins' }))
    await waitFor(() => expect(held).toHaveLength(1))
    stored = { ...stored, repeat: null }
    await answer()
    await waitFor(() => expect(toastMock).toHaveBeenCalledWith(expect.stringContaining('no longer repeats'), expect.anything()))
  })

  it('typing during the request is no conflict, and the toast still says what comes next', async () => {
    show()
    await userEvent.click(screen.getByRole('checkbox', { name: 'Complete Bins' }))
    await waitFor(() => expect(held).toHaveLength(1))
    await userEvent.type(screen.getByRole('textbox', { name: 'Title' }), ' out{Enter}')
    await answer()
    await answer()
    await waitFor(() => expect(statuses).toEqual([200, 200]))
    expect(stored).toMatchObject({ status: 'done', title: 'Bins out' })
    expect(screen.queryByRole('alert')).toBeNull()
    expect(toastMock).toHaveBeenCalledWith(expect.stringMatching(/^Completed · next .*23 Nov/), expect.anything())
  })

  it('a quick triple tap says it once', async () => {
    show()
    await userEvent.click(screen.getByRole('checkbox', { name: 'Complete Bins' }))
    await waitFor(() => expect(held).toHaveLength(1))
    await userEvent.click(screen.getByRole('checkbox', { name: 'Reopen Bins' }))
    await userEvent.click(screen.getByRole('checkbox', { name: 'Complete Bins' }))
    await answer()
    await answer()
    await waitFor(() => expect(statuses).toEqual([200, 200]))
    expect(toastMock).toHaveBeenCalledTimes(1)
  })

  it('typing while Undo is answered is no conflict', async () => {
    show()
    await userEvent.click(screen.getByRole('checkbox', { name: 'Complete Bins' }))
    await answer()
    await waitFor(() => expect(toastMock).toHaveBeenCalled())
    act(() => (toastMock.mock.calls[0]![1] as { action: { onClick: () => void } }).action.onClick())
    await waitFor(() => expect(held).toHaveLength(1))
    await userEvent.type(screen.getByRole('textbox', { name: 'Title' }), ' out{Enter}')
    await answer()
    await answer()
    await waitFor(() => expect(statuses).toEqual([200, 200, 200]))
    expect(stored).toMatchObject({ status: 'open', title: 'Bins out' })
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('typing while Undo is answered raises the conflict when the item had changed elsewhere', async () => {
    show()
    await userEvent.click(screen.getByRole('checkbox', { name: 'Complete Bins' }))
    await answer()
    await waitFor(() => expect(toastMock).toHaveBeenCalled())
    stored = { ...stored, title: 'Theirs', revision: stored.revision + 1 }
    act(() => (toastMock.mock.calls[0]![1] as { action: { onClick: () => void } }).action.onClick())
    await waitFor(() => expect(held).toHaveLength(1))
    await userEvent.type(screen.getByRole('textbox', { name: 'Title' }), ' out{Enter}')
    await answer()
    await answer()
    await waitFor(() => expect(statuses).toEqual([200, 200, 412]))
    expect(stored.title).toBe('Theirs')
    expect(await screen.findByRole('alert')).toBeTruthy()
  })

  it('typing while Skip is answered is no conflict', async () => {
    show()
    await userEvent.click(screen.getByRole('button', { name: 'Item actions' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Skip this time' }))
    await waitFor(() => expect(held).toHaveLength(1))
    await userEvent.type(screen.getByRole('textbox', { name: 'Title' }), ' out{Enter}')
    await answer()
    await answer()
    await waitFor(() => expect(statuses).toEqual([200, 200]))
    expect(calls[0]).toBe('POST /items/itm_a/skip')
    expect(stored.title).toBe('Bins out')
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('a failed finish still sends what was typed meanwhile', async () => {
    show()
    await userEvent.click(screen.getByRole('checkbox', { name: 'Complete Bins' }))
    await waitFor(() => expect(held).toHaveLength(1))
    await userEvent.type(screen.getByRole('textbox', { name: 'Title' }), ' out{Enter}')
    held = []
    fail()
    await answer()
    await waitFor(() => expect(statuses).toEqual([200]))
    expect(stored).toMatchObject({ status: 'open', title: 'Bins out' })
    expect(toastMock.error).toHaveBeenCalledWith(expect.stringContaining('Not saved'), expect.anything())
  })
})
