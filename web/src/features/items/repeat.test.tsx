import * as React from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { qk } from '@/lib/api/queries'
import { changeHolds } from '@/lib/offline/queue'
import { classify, pendingItem, prepare } from '@/lib/offline/items'
import { ApiError } from '@/lib/api/client'
import { applyPatch } from './cache'
import { RepeatRow } from './inspector/RepeatRow'
import { createItemActions } from './mutations'
import { describeRule, newRule, nextText, plainError } from './repeat'
import { jsonResponse, makeItem, pages } from './test-fixtures'

const toastMock = vi.hoisted(() => Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn(), dismiss: vi.fn() }))
vi.mock('sonner', () => ({ toast: toastMock }))

const weekly = newRule({ every: 1, unit: 'week' })
const item = makeItem({ id: 'itm_a', title: 'Bins', repeat: weekly, due_at: '2026-11-16T09:00:00Z', revision: 4 })
const next = '2026-11-23T09:00:00Z'

let calls: string[]
let respond: (path: string) => Response

beforeEach(() => {
  calls = []
  vi.clearAllMocks()
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: URL | string, init: RequestInit = {}) => {
      const path = new URL(String(url)).pathname.replace('/api/v1', '')
      calls.push(`${init.method ?? 'GET'} ${path}${init.body ? ` ${String(init.body)}` : ''}`)
      return respond(path)
    }),
  )
})
afterEach(() => vi.unstubAllGlobals())

function setup() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  qc.setQueryData(qk.itemList({ view: 'today' }), pages([item]))
  return createItemActions(qc)
}

const lastToast = () => toastMock.mock.calls.at(-1) as [string, { description: string; action: { label: string; onClick: () => void } }]

describe('finishing a repeating item', () => {
  it('says when the next one is, and Undo reopens', async () => {
    respond = (p) =>
      jsonResponse(200, p.endsWith('/complete') ? { ...item, status: 'done', next_item_id: 'itm_n', next_due_at: next, revision: 5 } : { ...item, revision: 6 })
    await setup().complete(item)
    const [title, o] = lastToast()
    expect(title).toMatch(/^Completed · next .*23 Nov/)
    expect(o.action.label).toBe('Undo')
    o.action.onClick()
    await vi.waitFor(() => expect(calls).toContain('POST /items/itm_a/reopen'))
  })

  it('says when that was the last one', async () => {
    respond = () => jsonResponse(200, { ...item, status: 'done', revision: 5 })
    await setup().complete(item)
    expect(lastToast()[0]).toBe('Completed · that was the last one')
  })

  it('says the same when a layout finishes it with a status change', async () => {
    respond = () => jsonResponse(200, { ...item, status: 'done', next_item_id: 'itm_n', next_due_at: next, revision: 5 })
    await setup().update(item, { status: 'done' })
    expect(lastToast()[0]).toMatch(/^Completed · next /)
  })

  it('skips with Undo', async () => {
    respond = () => jsonResponse(200, { ...item, status: 'archived', next_item_id: 'itm_n', next_due_at: next, revision: 5 })
    await setup().skip(item)
    expect(calls).toEqual(['POST /items/itm_a/skip'])
    expect(lastToast()[0]).toMatch(/^Skipped · next /)
  })

  it('stops repeating, and refuses to make a note before that', async () => {
    respond = () => jsonResponse(200, { ...item, repeat: null, revision: 5 })
    const actions = setup()
    await actions.update(item, { kind: 'note' })
    expect(calls).toEqual([])
    expect(toastMock.warning).toHaveBeenCalledWith(expect.stringContaining('cannot become a note'), expect.anything())
    await actions.stopRepeating(item)
    expect(calls).toEqual(['PATCH /items/itm_a {"repeat":null}'])
  })
})

describe('before the server has answered', () => {
  const unknown = 'The next date appears when this is saved'

  it('shows no "last one" for a rule or date changed locally', () => {
    const plain = makeItem({ due_at: item.due_at })
    expect(nextText(applyPatch(plain, { repeat: weekly }))).toBe(unknown)
    const known = { ...item, next_due_at: next }
    expect(nextText(applyPatch(known, { repeat: { every: 2, unit: 'week' } }))).toBe(unknown)
    expect(nextText(applyPatch(known, { due_at: '2026-11-17T09:00:00Z' }))).toBe(unknown)
    expect(nextText(applyPatch({ ...item, status: 'done' }, { status: 'open' }))).toBe(unknown)
    expect(applyPatch(known, { title: 'Recycling' }).next_due_at).toBe(next)
  })

  it('nor offline', () => {
    const qc = new QueryClient()
    qc.setQueryData(qk.item(item.id), item)
    const queued = prepare(qc, { kind: 'update', itemId: item.id }, 'PATCH', '/items/itm_a', { repeat: { every: 2, unit: 'week' } }, '"r4"')
    expect(nextText(queued!.response as typeof item)).toBe(unknown)
    expect(nextText(pendingItem({ key: 'k', body: { title: 'Bins', repeat: weekly } }, new Date()))).toBe(unknown)
  })
})

describe('refusals', () => {
  it('words API field names for people', () => {
    const e = new ApiError(422, 'validation_failed', 'repeat: a repeating item needs a due or start date: set one, or stop repeating first (repeat null)', 'req')
    expect(plainError(e)).toBe('A repeating item needs a due or start date. Set one, or stop repeating it first.')
  })

  it('says that skipping needs a connection', async () => {
    respond = () => {
      throw new TypeError('offline')
    }
    await setup().skip(item)
    expect(toastMock.error).toHaveBeenCalledWith('Skipping needs a connection.', expect.anything())
  })
})

describe('offline', () => {
  it('queues a repeat change and recognises one the server already has', () => {
    expect(classify('PATCH', '/items/itm_a', { repeat: null }, false)).toEqual({ kind: 'update', itemId: 'itm_a' })
    const sent = { kind: 'update' as const, body: { repeat: { every: 1, unit: 'week' } } }
    expect(changeHolds(sent, { repeat: weekly })).toBe(true)
    expect(changeHolds(sent, { repeat: { ...weekly, every: 2 } })).toBe(false)
    expect(changeHolds({ kind: 'update', body: { repeat: null } }, { repeat: null })).toBe(true)
  })
})

describe('wording', () => {
  it('words the rule and what comes next', () => {
    expect(describeRule(newRule({ every: 2, unit: 'week', weekdays: ['fri', 'mon'] }))).toBe('every 2 weeks on Mon, Fri')
    expect(describeRule(newRule({ every: 7, unit: 'day', basis: 'completion_time' }))).toBe('every 7 days after you finish')
    expect(nextText({ repeat: newRule({ every: 7, unit: 'day', basis: 'completion_time' }), next_due_at: null, all_day: false })).toBe('Next: 7 days after you finish')
    expect(nextText({ repeat: weekly, next_due_at: null, all_day: false })).toBe('This is the last one')
  })
})

describe('RepeatRow', () => {
  const now = new Date('2026-11-15T10:00:00Z')

  it('needs a date before it can be set', () => {
    render(<RepeatRow item={makeItem()} onChange={() => {}} now={now} />)
    expect(screen.getByRole('combobox', { name: 'Repeat' })).toBeDisabled()
    expect(screen.getByText(/Set a due or start date/)).toBeInTheDocument()
  })

  it('changes the interval and weekdays of a custom rule', async () => {
    const onChange = vi.fn()
    const rule = newRule({ every: 2, unit: 'week' })
    render(<RepeatRow item={{ ...item, repeat: rule, next_due_at: next }} onChange={onChange} now={now} />)
    expect(screen.getByText(/^Next: .*23 Nov/)).toBeInTheDocument()
    const every = screen.getByRole('spinbutton', { name: 'Every' })
    await userEvent.clear(every)
    await userEvent.type(every, '3{Enter}')
    expect(onChange).toHaveBeenLastCalledWith({ ...rule, every: 3 })
    await userEvent.click(screen.getByRole('button', { name: 'Fri' }))
    expect(onChange).toHaveBeenLastCalledWith({ ...rule, weekdays: ['fri'] })
  })

  it('keeps the custom controls while an edit passes through a preset', async () => {
    function Row() {
      const [rule, setRule] = React.useState(newRule({ every: 1, unit: 'week', weekdays: ['mon'] }))
      return <RepeatRow item={{ ...item, repeat: rule }} onChange={(r) => setRule(r!)} now={now} />
    }
    render(<Row />)
    await userEvent.click(screen.getByRole('button', { name: 'Mon' }))
    await userEvent.click(screen.getByRole('button', { name: 'Tue' }))
    expect(screen.getByRole('button', { name: 'Tue' })).toHaveAttribute('aria-pressed', 'true')
  })

  it('only shows the rule of a finished item', () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <RepeatRow item={{ ...item, status: 'done' }} onChange={() => {}} now={now} />
      </QueryClientProvider>,
    )
    expect(screen.queryByRole('combobox')).toBeNull()
    expect(screen.getByText('every week')).toBeInTheDocument()
  })
})
