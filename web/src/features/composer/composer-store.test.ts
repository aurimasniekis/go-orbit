import { afterEach, describe, expect, it, vi } from 'vitest'
import { defaultItemOpener } from './composer-store'

afterEach(() => window.history.pushState(null, '', '/'))

describe('Open for a new undated note', () => {
  const open = (path: string) => {
    window.history.pushState(null, '', path)
    const navigate = vi.fn()
    defaultItemOpener({ id: 'itm_1', title: 'Link', kind: 'note' }, navigate)
    return navigate.mock.calls[0]
  }

  it('opens over a page with an item panel, keeping its parameters', () => {
    expect(open('/search?q=faucet')).toEqual(['/search', { item: 'itm_1' }, true])
    expect(open('/views/links')).toEqual(['/views/links', { item: 'itm_1' }, true])
  })

  it('opens in Search from a page without one', () => {
    for (const path of ['/settings', '/people', '/webhooks', '/pulse', '/']) expect(open(path)).toEqual(['/search', { item: 'itm_1' }])
  })
})
