import { describe, expect, it } from 'vitest'
import { createMemoryHistory, createRootRoute, createRoute, createRouter, redirect } from '@tanstack/react-router'
import { validateItemSearch } from '@/features/items/inspector-route'
import { homeSearch } from './deep-link'

/** A router shaped like the app's: `/` redirects to Today the way routes/_app/index.tsx does. */
async function land(url: string) {
  const root = createRootRoute()
  const home = createRoute({
    getParentRoute: () => root,
    path: '/',
    validateSearch: homeSearch,
    beforeLoad: ({ search }) => {
      throw redirect({ to: '/today', search: homeSearch(search), replace: true })
    },
  })
  const today = createRoute({ getParentRoute: () => root, path: '/today', validateSearch: validateItemSearch })
  const router = createRouter({ routeTree: root.addChildren([home, today]), history: createMemoryHistory({ initialEntries: [url] }) })
  await router.load()
  return router.state.location
}

describe('notification deep link', () => {
  it('keeps ?item= through the / → /today redirect', async () => {
    const loc = await land('/?item=itm_01JABCDEF')
    expect(loc.pathname).toBe('/today')
    expect(loc.search).toEqual({ item: 'itm_01JABCDEF' })
  })

  it('drops anything that is not an item id', async () => {
    expect((await land('/?item=../../tokens&x=1')).search).toEqual({})
    const plain = await land('/')
    expect(plain.pathname).toBe('/today')
    expect(plain.search).toEqual({})
  })
})
