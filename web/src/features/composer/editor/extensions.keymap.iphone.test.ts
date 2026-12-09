import { afterEach, vi } from 'vitest'

vi.hoisted(() => {
  Object.defineProperty(window.navigator, 'platform', { value: 'iPhone', configurable: true })
})

const { runKeymapSuite } = await import('./keymapHarness')

afterEach(() => {
  document.body.innerHTML = ''
})

// CodeMirror only treats /Mac/ platforms as Mac, so Mod is Ctrl on iPhone.
runKeymapSuite('iPhone', false)
