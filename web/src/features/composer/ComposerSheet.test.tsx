import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { closeComposer, composerStore, openComposer } from './composer-store'
import { ComposerSheet } from './ComposerSheet'

// Only the surface around the composer is tested here.
vi.mock('./Composer', () => ({ default: () => null }))

/** A toast as the Toaster draws it: in <body>, beside the overlay. */
function addToast() {
  const toaster = document.createElement('div')
  toaster.setAttribute('data-sonner-toaster', '')
  toaster.style.pointerEvents = 'auto'
  toaster.innerHTML = '<button>Undo</button>'
  const other = document.createElement('button')
  other.textContent = 'Elsewhere'
  other.style.pointerEvents = 'auto'
  document.body.append(toaster, other)
  return () => {
    toaster.remove()
    other.remove()
  }
}

/** Radix starts listening for outside clicks a tick after it opens. */
const listening = () => act(() => new Promise<void>((r) => setTimeout(r, 0)))

let remove = () => {}
afterEach(() => {
  remove()
  act(() => closeComposer())
})

describe('ComposerSheet on a desktop', () => {
  it('stays open when a toast is clicked, and closes on another outside click', async () => {
    act(() => openComposer())
    render(
      <QueryClientProvider client={new QueryClient()}>
        <TooltipProvider>
          <ComposerSheet />
        </TooltipProvider>
      </QueryClientProvider>,
    )
    remove = addToast()
    await listening()
    await userEvent.click(screen.getByText('Undo'))
    expect(composerStore.state.open).toBe(true)
    await userEvent.click(screen.getByText('Elsewhere'))
    expect(composerStore.state.open).toBe(false)
  })
})
