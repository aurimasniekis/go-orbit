import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { closeComposer, openComposer, setViewDefaults } from './composer-store'
import { DRAFT_KEY } from './draft'
import { draftStore, resetDraft, setDraftKind, setDraftText } from './state'

vi.mock('@tanstack/react-router', () => ({ useNavigate: () => vi.fn() }))

const created: unknown[] = []
const keys: (string | null)[] = []

beforeAll(() => {
  // CodeMirror measures layout; jsdom has no layout, only the calls.
  Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList
  Range.prototype.getBoundingClientRect ??= () => new DOMRect()
})

beforeEach(() => {
  created.length = 0
  keys.length = 0
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: URL | string, init?: RequestInit) => {
      const u = new URL(String(url))
      if (u.pathname === '/api/v1/label-keys') {
        return Response.json({ items: [{ key: 'urgency', name: 'Urgency', icon: '', values: [{ value: 'high', name: 'High', color: 'urgent' }] }] })
      }
      if (u.pathname === '/api/v1/items' && init?.method === 'POST') {
        const body = JSON.parse(String(init.body))
        created.push(body)
        keys.push(new Headers(init.headers).get('Idempotency-Key'))
        return Response.json({ id: 'itm_1', ...body }, { status: 201 })
      }
      return Response.json({ items: [] })
    }),
  )
})

afterEach(() => {
  act(() => resetDraft())
  vi.unstubAllGlobals()
})

async function renderComposer() {
  const { default: Composer } = await import('./Composer')
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={qc}>
      <TooltipProvider>
        <Composer mobile={false} intent="text" />
      </TooltipProvider>
    </QueryClientProvider>,
  )
}

describe('Composer', () => {
  it('mirrors tokens as chips and removing a chip edits the text', async () => {
    act(() => setDraftText('Fix faucet urgency=high #home @partner'))
    await renderComposer()
    const chips = screen.getByRole('list', { name: 'Detected details' })
    // The label shows its value's display name once label keys load.
    expect(await within(chips).findByText('High')).toBeInTheDocument()
    expect(within(chips).getByText('#home')).toBeInTheDocument()
    expect(within(chips).getByText('@partner')).toBeInTheDocument()

    await userEvent.click(within(chips).getByRole('button', { name: 'Remove tag home' }))
    expect(draftStore.state.text).toBe('Fix faucet urgency=high @partner')
    await userEvent.click(within(chips).getByRole('button', { name: 'Remove Urgency High' }))
    expect(draftStore.state.text).toBe('Fix faucet @partner')
    expect(document.querySelector('.cm-content')?.textContent).toBe('Fix faucet @partner')
  })

  it('keeps a dismissed date dismissed', async () => {
    act(() => setDraftText('Call mom tomorrow 9am'))
    await renderComposer()
    const chips = screen.getByRole('list', { name: 'Detected details' })
    expect(within(chips).getByRole('button', { name: /^Due Tomorrow 9:00/ })).toBeInTheDocument()
    await userEvent.click(within(chips).getByRole('button', { name: 'Remove date Tomorrow 9:00' }))
    expect(screen.queryByRole('list', { name: 'Detected details' })).toBeNull()
    expect(draftStore.state.text).toBe('Call mom tomorrow 9am')
    expect(draftStore.state.dismissedDates).toEqual(['tomorrow 9am'])
  })

  it('shows the repeat chip, changes what it counts from and creates the rule', async () => {
    act(() => setDraftText('Haircut every 2 weeks'))
    await renderComposer()
    const chips = screen.getByRole('list', { name: 'Detected details' })
    await userEvent.click(within(chips).getByRole('button', { name: /^Repeats every 2 weeks/ }))
    expect(within(chips).getByRole('button', { name: /^Repeats every 2 weeks after the day you finish/ })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /^Create/ }))
    await vi.waitFor(() => expect(created).toHaveLength(1))
    expect(created[0]).toMatchObject({ title: 'Haircut every 2 weeks', repeat: { every: 2, unit: 'week', basis: 'completion_date' }, all_day: true })
  })

  it('a dismissed repeat chip leaves an ordinary title', async () => {
    act(() => setDraftText('Read every day poem'))
    await renderComposer()
    await userEvent.click(screen.getByRole('button', { name: 'Remove repeat every day' }))
    expect(screen.queryByRole('list', { name: 'Detected details' })).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: /^Create/ }))
    await vi.waitFor(() => expect(created).toEqual([{ title: 'Read every day poem' }]))
  })

  it('a prefill replaces the draft as an edit that undo reverts', async () => {
    act(() => setDraftText('Old draft'))
    openComposer({ text: 'Call the plumber' })
    await renderComposer()
    await vi.waitFor(() => expect(draftStore.state.text).toBe('Call the plumber'))
    const content = document.querySelector<HTMLElement>('.cm-content')!
    content.focus()
    // jsdom is not an Apple platform, so CodeMirror's Mod is Ctrl.
    await userEvent.keyboard('{Control>}z{/Control}')
    expect(draftStore.state.text).toBe('Old draft')
    closeComposer()
  })

  it('undoing a prefill brings back the draft’s Task/Note choice too', async () => {
    act(() => {
      setDraftText('Old draft')
      setDraftKind('note')
    })
    openComposer({ text: 'Call the plumber' })
    await renderComposer()
    await vi.waitFor(() => expect(draftStore.state.text).toBe('Call the plumber'))
    expect(screen.getByRole('radio', { name: 'Task' })).toBeChecked()
    document.querySelector<HTMLElement>('.cm-content')!.focus()
    await userEvent.keyboard('{Control>}z{/Control}')
    expect(draftStore.state.text).toBe('Old draft')
    expect(screen.getByRole('radio', { name: 'Note' })).toBeChecked()
    await userEvent.keyboard('{Control>}y{/Control}')
    expect(draftStore.state.text).toBe('Call the plumber')
    expect(screen.getByRole('radio', { name: 'Task' })).toBeChecked()
    closeComposer()
  })

  it('starts on the view’s kind and text, and remembers the switch with the draft', async () => {
    const restore = setViewDefaults({ kind: 'note', text: '#links' })
    openComposer()
    const first = await renderComposer()
    await vi.waitFor(() => expect(draftStore.state.text).toBe('#links '))
    expect(screen.getByRole('radio', { name: 'Note' })).toBeChecked()
    // Untouched starting text is not a draft.
    expect(localStorage.getItem(DRAFT_KEY)).toBeNull()

    act(() => setDraftText('#links Good article'))
    await userEvent.click(screen.getByRole('radio', { name: 'Task' }))
    expect(JSON.parse(localStorage.getItem(DRAFT_KEY)!).kind).toBe('task')
    first.unmount()
    openComposer()
    await renderComposer()
    expect(screen.getByRole('radio', { name: 'Task' })).toBeChecked()

    await userEvent.click(screen.getByRole('radio', { name: 'Note' }))
    await userEvent.click(screen.getByRole('button', { name: /^Create/ }))
    await vi.waitFor(() => expect(created).toEqual([{ title: 'Good article', tags: ['links'], kind: 'note' }]))
    restore()
    closeComposer()
  })

  it('drops the view’s untouched text when opened elsewhere', async () => {
    const restore = setViewDefaults({ kind: 'note', text: '#links' })
    openComposer()
    const first = await renderComposer()
    await vi.waitFor(() => expect(draftStore.state.text).toBe('#links '))
    first.unmount()
    restore()
    openComposer()
    await renderComposer()
    await vi.waitFor(() => expect(draftStore.state.text).toBe(''))
    expect(screen.getByRole('radio', { name: 'Task' })).toBeChecked()
    closeComposer()
  })

  it('keeps the chosen kind when the composer stays open', async () => {
    openComposer()
    await renderComposer()
    await userEvent.click(screen.getByRole('radio', { name: 'Note' }))
    act(() => setDraftText('First'))
    document.querySelector<HTMLElement>('.cm-content')!.focus()
    await userEvent.keyboard('{Control>}{Shift>}{Enter}{/Shift}{/Control}')
    await vi.waitFor(() => expect(created).toHaveLength(1))
    expect(screen.getByRole('radio', { name: 'Note' })).toBeChecked()
    closeComposer()
  })

  it('a prefill follows the view, not the kind of the draft it replaces', async () => {
    act(() => {
      setDraftText('Old draft')
      setDraftKind('note')
    })
    openComposer({ text: '#groceries ' })
    await renderComposer()
    await vi.waitFor(() => expect(draftStore.state.text).toBe('#groceries '))
    expect(screen.getByRole('radio', { name: 'Task' })).toBeChecked()
    closeComposer()
  })

  it('a draft written in a notes view stays a note elsewhere', async () => {
    const restore = setViewDefaults({ kind: 'note', text: '' })
    openComposer()
    const first = await renderComposer()
    act(() => setDraftText('Good article'))
    expect(JSON.parse(localStorage.getItem(DRAFT_KEY)!).viewKind).toBe('note')
    first.unmount()
    restore()
    openComposer()
    await renderComposer()
    expect(screen.getByRole('radio', { name: 'Note' })).toBeChecked()
    await userEvent.click(screen.getByRole('button', { name: /^Create/ }))
    await vi.waitFor(() => expect(created).toEqual([{ title: 'Good article', kind: 'note' }]))
    closeComposer()
  })

  it('persists the draft in localStorage', async () => {
    act(() => setDraftText('Buy milk #groceries'))
    expect(JSON.parse(localStorage.getItem(DRAFT_KEY)!).text).toBe('Buy milk #groceries')
  })

  it('refuses a title made only of tokens and creates otherwise', async () => {
    act(() => setDraftText('#idea'))
    await renderComposer()
    await userEvent.click(screen.getByRole('button', { name: /^Create/ }))
    expect(screen.getByRole('alert')).toHaveTextContent('first line')
    expect(created).toEqual([])

    act(() => setDraftText('Water plants #home'))
    await userEvent.click(screen.getByRole('button', { name: /^Create/ }))
    await vi.waitFor(() => expect(created).toEqual([{ title: 'Water plants', tags: ['home'] }]))
    // One Idempotency-Key per submit.
    expect(keys).toEqual([expect.stringMatching(/^[\x21-\x7e]{1,255}$/)])
    expect(draftStore.state.text).toBe('')
    expect(localStorage.getItem(DRAFT_KEY)).toBeNull()
  })
})
