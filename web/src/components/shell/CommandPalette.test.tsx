import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CommandPalette } from './CommandPalette'

const closePalette = vi.hoisted(() => vi.fn())
vi.mock('./palette', () => ({
  closePalette,
  openPalette: vi.fn(),
  usePaletteOpen: () => true,
  usePaletteProviders: () => [],
  useAsyncPaletteEntries: () => [],
  collectPaletteEntries: () => [],
  groupEntries: () => [],
}))
vi.mock('@tanstack/react-router', () => ({ useNavigate: () => vi.fn() }))
vi.mock('@/features/composer/useAfterCreate', () => ({ useQuickCapture: () => vi.fn() }))
vi.mock('@/features/auth/useSignOut', () => ({ useSignOut: () => vi.fn() }))
vi.mock('@/features/views/useViews', () => ({ useViews: () => [] }))
vi.mock('@/features/views/useViewTree', () => ({ useViewTree: () => undefined }))
vi.mock('@/lib/session', () => ({ useSession: () => ({ data: undefined }) }))

/** A toast as the Toaster draws it, and something else, both in <body> beside the palette. */
const added: HTMLElement[] = []
function addOutside(html: string) {
  const el = document.createElement('div')
  el.style.pointerEvents = 'auto'
  el.innerHTML = html
  document.body.append(el)
  added.push(el)
  return el
}

afterEach(() => added.splice(0).forEach((el) => el.remove()))

describe('CommandPalette', () => {
  it('stays open when a toast is clicked, and closes on another outside click', async () => {
    // cmdk needs these, and jsdom has neither.
    vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
    Element.prototype.scrollIntoView ??= () => {}
    render(<CommandPalette />)
    addOutside('<button>Undo</button>').setAttribute('data-sonner-toaster', '')
    addOutside('<button>Elsewhere</button>')
    // Radix starts listening for outside clicks a tick after it opens.
    await act(() => new Promise<void>((r) => setTimeout(r, 0)))
    await userEvent.click(screen.getByText('Undo'))
    expect(closePalette).not.toHaveBeenCalled()
    await userEvent.click(screen.getByText('Elsewhere'))
    expect(closePalette).toHaveBeenCalled()
  })
})
