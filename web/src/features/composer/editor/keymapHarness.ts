import { EditorState, Prec } from '@codemirror/state'
import { EditorView, keymap } from '@codemirror/view'
import { describe, expect, it } from 'vitest'
import { composerExtensions } from './extensions'

// CodeMirror decides at load time whether "Mod" means Meta or Ctrl, from
// navigator.platform. The module graph is shared inside one test file, so each
// platform has its own file that stubs navigator.platform (vi.hoisted) before
// anything imports CodeMirror, and then calls runKeymapSuite.

function mount(extra: boolean) {
  const calls: boolean[] = []
  const probe: string[] = []
  const parent = document.createElement('div')
  document.body.append(parent)
  const view = new EditorView({
    parent,
    state: EditorState.create({
      extensions: [
        ...(extra ? [Prec.highest(keymap.of([{ key: 'Mod-Enter', run: () => (probe.push('Mod'), true) }]))] : []),
        composerExtensions({
          context: { labelKeys: () => undefined, dismissedDates: () => [], now: () => new Date() },
          completions: { labelKeys: () => [], tags: async () => [], mentions: async () => [] },
          onSubmit: (keepOpen) => {
            calls.push(keepOpen)
            return true
          },
          onFiles: () => {},
        }),
      ],
    }),
  })
  return { view, calls, probe }
}

function press(view: EditorView, init: KeyboardEventInit) {
  const ev = new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, bubbles: true, cancelable: true, ...init })
  view.contentDOM.dispatchEvent(ev)
  return ev
}

export function runKeymapSuite(platform: string, modIsMeta: boolean) {
  describe(`composer keymap on ${platform}`, () => {
    it('runs with the stubbed platform, so CodeMirror resolves Mod as expected', () => {
      expect(navigator.platform).toBe(platform)
      // Mod-Enter is a canary: it fires on Meta only where CodeMirror saw a Mac.
      for (const [key, init] of [['Meta', { metaKey: true }], ['Ctrl', { ctrlKey: true }]] as const) {
        const { view, probe } = mount(true)
        press(view, init)
        const fires = probe.length === 1
        expect(fires, `Mod-Enter on ${key}`).toBe(key === 'Meta' ? modIsMeta : !modIsMeta)
        view.destroy()
      }
    })

    it.each([
      ['Meta-Enter', false, { metaKey: true }],
      ['Ctrl-Enter', false, { ctrlKey: true }],
      ['Shift-Meta-Enter', true, { shiftKey: true, metaKey: true }],
      ['Shift-Ctrl-Enter', true, { shiftKey: true, ctrlKey: true }],
    ] as const)('%s submits with keepOpen=%s', (_name, keepOpen, init) => {
      const { view, calls } = mount(false)
      const ev = press(view, init)
      expect(calls).toEqual([keepOpen])
      expect(ev.defaultPrevented).toBe(true)
      view.destroy()
    })

    it('plain Enter does not submit', () => {
      const { view, calls } = mount(false)
      press(view, {})
      expect(calls).toEqual([])
      view.destroy()
    })
  })
}
