import { afterEach, describe, expect, it, vi } from 'vitest'

const platforms = ['iPhone', 'MacIntel', 'Win32', 'Linux x86_64']

// CodeMirror reads navigator.platform when it loads, so each platform gets a fresh module graph.
async function mount(platform: string) {
  vi.resetModules()
  vi.spyOn(window.navigator, 'platform', 'get').mockReturnValue(platform)
  const [{ EditorView }, { EditorState }, { composerExtensions }] = await Promise.all([
    import('@codemirror/view'),
    import('@codemirror/state'),
    import('./extensions'),
  ])
  const calls: boolean[] = []
  const parent = document.createElement('div')
  document.body.append(parent)
  const view = new EditorView({
    parent,
    state: EditorState.create({
      extensions: composerExtensions({
        context: { labelKeys: () => undefined, dismissedDates: () => [], now: () => new Date() },
        completions: { labelKeys: () => [], tags: async () => [], mentions: async () => [] },
        onSubmit: (keepOpen) => {
          calls.push(keepOpen)
          return true
        },
        onFiles: () => {},
      }),
    }),
  })
  return { view, calls }
}

function press(view: { contentDOM: HTMLElement }, init: KeyboardEventInit) {
  const ev = new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, bubbles: true, cancelable: true, ...init })
  view.contentDOM.dispatchEvent(ev)
  return ev
}

afterEach(() => {
  vi.restoreAllMocks()
  document.body.innerHTML = ''
})

describe.each(platforms)('composer keymap on %s', (platform) => {
  it.each([
    ['Meta-Enter', false, { metaKey: true }],
    ['Ctrl-Enter', false, { ctrlKey: true }],
    ['Shift-Meta-Enter', true, { shiftKey: true, metaKey: true }],
    ['Shift-Ctrl-Enter', true, { shiftKey: true, ctrlKey: true }],
  ] as const)('%s submits with keepOpen=%s', async (_name, keepOpen, init) => {
    const { view, calls } = await mount(platform)
    const ev = press(view, init)
    expect(calls).toEqual([keepOpen])
    expect(ev.defaultPrevented).toBe(true)
    view.destroy()
  })

  it('plain Enter does not submit', async () => {
    const { view, calls } = await mount(platform)
    press(view, {})
    expect(calls).toEqual([])
    view.destroy()
  })
})
