import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Dialog, DialogContent } from './dialog'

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
afterEach(() => remove())

describe('DialogContent', () => {
  it('stays open when a toast is clicked, and closes on another outside click', async () => {
    const onOpenChange = vi.fn()
    render(
      <Dialog open onOpenChange={onOpenChange}>
        <DialogContent title="Secret">shown once</DialogContent>
      </Dialog>,
    )
    remove = addToast()
    await listening()
    await userEvent.click(screen.getByText('Undo'))
    expect(onOpenChange).not.toHaveBeenCalled()
    await userEvent.click(screen.getByText('Elsewhere'))
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })
})
