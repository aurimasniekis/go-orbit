import { afterEach, vi } from 'vitest'

vi.hoisted(() => {
  Object.defineProperty(window.navigator, 'platform', { value: 'MacIntel', configurable: true })
})

const { runKeymapSuite } = await import('./keymapHarness')

afterEach(() => {
  document.body.innerHTML = ''
})

runKeymapSuite('MacIntel', true)
