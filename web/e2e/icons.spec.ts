import { expect, expectAccessible, expectNoPageScroll, isPhone, signIn, test } from './fixtures'
import { mkdirSync } from 'node:fs'
import path from 'node:path'
import type { Page } from '@playwright/test'
import { api, post } from './seed'

// Screenshots are written only when ORBIT_SCREENSHOTS_DIR is set.
const SHOTS = process.env.ORBIT_SCREENSHOTS_DIR
async function shot(page: Page, name: string) {
  if (!SHOTS) return
  mkdirSync(SHOTS, { recursive: true })
  await page.screenshot({ path: path.join(SHOTS, name) })
}

/**
 * Iconify icons: the browser fetches them from the public Iconify API, which
 * is stubbed here (no network). Pick tabler:plane for a view through the full
 * picker dialog, reload, and it renders; the picker is accessible and fits a
 * phone.
 */
test.describe.configure({ mode: 'serial' })

const plane = { prefix: 'tabler', icons: { plane: { body: '<path fill="none" stroke="currentColor" stroke-width="2" d="M16 10h4a2 2 0 0 1 0 4h-4l-4 7h-3l2-7h-4l-2 2h-3l2-4l-2-4h3l2 2h4l-2-7h3z"/>' }, 'plane-departure': { body: '<path fill="none" stroke="currentColor" d="M3 12h18"/>' } }, width: 24, height: 24 }

// A line-md style icon: the stroke starts hidden and an animation reveals it.
const lineMd = { prefix: 'line-md', icons: { home: { body: '<path fill="none" stroke="currentColor" stroke-width="2" stroke-dasharray="64" stroke-dashoffset="64" d="M4 21V10l8-6l8 6v11z"><animate fill="freeze" attributeName="stroke-dashoffset" dur="0.3s" values="64;0"/></path>' } }, width: 24, height: 24 }

const ICONIFY = /^https:\/\/api2?\.iconify\.design\//

let searches: string[] = []

test.beforeEach(async ({ page }) => {
  searches = []
  await page.route(ICONIFY, async (route) => {
    const u = new URL(route.request().url())
    const json = (body: unknown) => route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(body) })
    if (u.pathname === '/collections') {
      return json({
        tabler: { name: 'Tabler Icons', total: 2, author: { name: 'Pawel Kuna' }, license: { title: 'MIT', spdx: 'MIT' }, samples: ['plane'], category: 'General' },
        'simple-icons': { name: 'Simple Icons', total: 1, author: { name: 'SimpleIcons Collaborators' }, license: { title: 'CC0', spdx: 'CC0-1.0' }, samples: ['github'], category: 'Logos' },
      })
    }
    if (u.pathname === '/collection') return json({ prefix: u.searchParams.get('prefix'), total: 2, categories: { Transport: ['plane', 'plane-departure'] } })
    if (u.pathname === '/search') {
      searches.push(u.searchParams.toString())
      return json({ icons: ['tabler:plane', 'tabler:plane-departure'], total: 2 })
    }
    if (u.pathname === '/tabler.json') return json(plane)
    if (u.pathname === '/line-md.json') return json(lineMd)
    return json({ prefix: u.pathname.slice(1).replace('.json', ''), icons: {}, not_found: (u.searchParams.get('icons') ?? '').split(',') })
  })
})

test('the pickers open on recent icons and search every set', async ({ page }) => {
  await signIn(page)
  const a = await api(page)
  const v = await post<{ id: string; slug: string }>(a, '/views', { name: 'Journeys', icon: 'flame' })
  await page.goto(`/views/${v.slug}`)
  if (isPhone(page)) {
    await page.getByRole('button', { name: 'View options' }).click()
    await page.getByRole('menuitem', { name: 'Edit view' }).click()
  } else {
    await page.getByRole('button', { name: 'Edit view' }).click()
  }
  const editor = page.locator('[data-view-editor], [role="dialog"]').filter({ has: page.getByRole('heading', { name: 'Edit view' }) })

  // Nothing used yet: the popover offers Orbit's icons as suggestions.
  await editor.getByRole('button', { name: /^Icon: flame/ }).click()
  const list = page.getByRole('listbox', { name: 'Icons' })
  await expect(list.getByRole('group', { name: 'Suggestions' })).toBeVisible()
  await expect(list.getByRole('group', { name: 'Recent' })).toHaveCount(0)

  // Typing searches every Iconify set, not only Orbit's: one debounced request
  // for the typed query, with no set prefix.
  await page.getByLabel('Search icons').pressSequentially('plane')
  await expect(list.getByRole('option', { name: 'plane departure (tabler)' })).toBeVisible()
  expect(searches).toHaveLength(1)
  const popoverSearch = new URLSearchParams(searches[0])
  expect(popoverSearch.get('query')).toBe('plane')
  expect(popoverSearch.has('prefix')).toBe(false)
  await expectAccessible(page)
  await shot(page, `icon-popover-${isPhone(page) ? 'phone' : 'desktop'}.png`)
  await list.getByRole('option', { name: 'plane (tabler)', exact: true }).click()

  // The pick is a recent icon: the popover opens on it, and so does the dialog.
  await editor.getByRole('button', { name: /^Icon: tabler:plane/ }).click()
  await expect(list.getByRole('group', { name: 'Recent' }).getByRole('option', { name: 'plane (tabler)' })).toBeVisible()
  await expect(page.getByPlaceholder('Search all icons')).toBeVisible()
  await page.getByRole('button', { name: 'More icons…' }).click()

  const dlg = page.getByRole('dialog', { name: 'Choose an icon' })
  await expect(dlg.getByPlaceholder('Search all icons')).toBeVisible()
  await expect(dlg.getByText('Recent', { exact: true })).toBeVisible()
  await expect(dlg.getByRole('listbox', { name: 'Recent icons' }).getByRole('option', { name: 'plane (tabler)' })).toBeVisible()
  await expectAccessible(page)
  if (isPhone(page)) await expectNoPageScroll(page)
  await shot(page, `icon-dialog-${isPhone(page) ? 'phone' : 'desktop'}.png`)

  // Searching all sets from the dialog's default view. A different query from the popover's: the same one would be served from the query cache.
  searches = []
  await dlg.getByLabel('Search icons').pressSequentially('departure')
  await expect(dlg.getByRole('listbox', { name: 'Icon results' }).getByRole('option', { name: 'plane departure (tabler)' })).toBeVisible()
  expect(searches).toHaveLength(1)
  const dialogSearch = new URLSearchParams(searches[0])
  expect(dialogSearch.get('query')).toBe('departure')
  expect(dialogSearch.has('prefix')).toBe(false)
})

test('pick tabler:plane for a view from the icon dialog, reload, it renders', async ({ page }) => {
  await signIn(page)
  const a = await api(page)
  const v = await post<{ id: string; slug: string }>(a, '/views', { name: 'Trips', icon: 'flame' })

  await page.goto(`/views/${v.slug}`)
  if (isPhone(page)) {
    await page.getByRole('button', { name: 'View options' }).click()
    await page.getByRole('menuitem', { name: 'Edit view' }).click()
  } else {
    await page.getByRole('button', { name: 'Edit view' }).click()
  }
  const editor = page.locator('[data-view-editor], [role="dialog"]').filter({ has: page.getByRole('heading', { name: 'Edit view' }) })
  await editor.getByRole('button', { name: /^Icon: flame/ }).click()
  await page.getByRole('button', { name: 'More icons…' }).click()

  const dlg = page.getByRole('dialog', { name: 'Choose an icon' })
  await expect(dlg).toBeVisible()
  if (isPhone(page)) await dlg.getByRole('button', { name: /Change set/ }).click()
  await dlg.getByRole('button', { name: /Tabler Icons/ }).click()
  await expect(dlg.getByText('Pawel Kuna')).toBeVisible()
  await dlg.getByRole('button', { name: 'Transport' }).click()
  await expectAccessible(page)
  if (isPhone(page)) await expectNoPageScroll(page)

  // Search inside the set, then keyboard-pick the second result.
  // Wait for the debounced search to answer before the keyboard pick, or the grid may still show the category.
  const answered = page.waitForResponse((r) => ICONIFY.test(r.url()) && new URL(r.url()).pathname === '/search')
  await dlg.getByLabel('Search icons').fill('plane')
  await answered
  const grid = dlg.getByRole('listbox', { name: /icons$/ })
  await expect(grid.getByRole('option', { name: 'plane departure (tabler)' })).toBeVisible()
  await grid.focus()
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('Enter')
  await expect(dlg.getByTestId('icon-picked')).toHaveText('tabler:plane-departure')
  await grid.getByRole('option', { name: 'plane (tabler)' }).click()
  await expect(dlg.getByTestId('icon-picked')).toHaveText('tabler:plane')
  await dlg.getByRole('button', { name: 'Select' }).click()
  await expect(dlg).toBeHidden()
  await editor.getByRole('button', { name: 'Save', exact: true }).click()

  await expect.poll(async () => ((await (await a.req.get(`${a.base}/api/v1/views/${v.id}`)).json()) as { icon: string }).icon).toBe('tabler:plane')
  // The offline query cache is persisted lazily; let it settle so the reload starts from the saved view.
  await page.waitForTimeout(1500)
  await page.reload()
  await expect(page.locator('svg[data-icon^="tabler:"]').first()).toBeAttached()
  // The stubbed tabler:plane body is drawn in the page header and the views list.
  await expect(page.locator('svg[data-icon^="tabler:"] path[d^="M16 10h4"]').first()).toBeAttached()
})

test('a server rejects an invalid icon and an unreachable Iconify keeps built-in icons', async ({ page }) => {
  await signIn(page)
  const a = await api(page)
  const r = await a.req.post(`${a.base}/api/v1/views`, { headers: { 'X-CSRF-Token': a.csrf, Origin: a.base, 'Content-Type': 'application/json' }, data: { name: 'Bad', icon: 'Tabler:Plane' } })
  expect(r.status()).toBe(422)

  // An unreachable Iconify API: the icon falls back, the page keeps working.
  await page.unroute(ICONIFY)
  await page.route(ICONIFY, (route) => route.fulfill({ status: 404, body: '' }))
  await post(a, '/views', { name: 'Offline', icon: 'tabler:plane' })
  await page.goto('/views')
  await expect(page.locator('[data-icon-error="tabler:plane"]').first()).toBeAttached()
  await expect(page.getByRole('link', { name: /Offline/ }).first()).toBeVisible()
})

test('an animated icon (line-md) plays', async ({ page }) => {
  await signIn(page)
  const a = await api(page)
  await post(a, '/views', { name: 'Home', icon: 'line-md:home' })
  await page.goto('/views')
  const path = page.locator('svg[data-icon="line-md:home"] path').first()
  await expect(path.locator('animate')).toHaveCount(1)
  // The dash offset ends at 0: the animation ran and the house is drawn.
  await expect.poll(() => path.evaluate((p) => getComputedStyle(p).strokeDashoffset)).toBe('0px')
})
