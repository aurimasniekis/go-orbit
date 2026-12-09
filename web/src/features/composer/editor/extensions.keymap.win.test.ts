import { afterEach, vi } from 'vitest'

vi.hoisted(() => {
  Object.defineProperty(window.navigator, 'platform', { value: 'Win32', configurable: true })
})

const { runKeymapSuite } = await import('./keymapHarness')

afterEach(() => {
  document.body.innerHTML = ''
})

runKeymapSuite('Win32', false)
