import { mkdirSync } from 'node:fs'
import path from 'node:path'
import type { Page } from '@playwright/test'
import { expect, expectAccessible, expectNoPageScroll, isPhone, signIn, test } from './fixtures'

// Screenshots are written only when ORBIT_SCREENSHOTS_DIR is set.
const SHOTS = process.env.ORBIT_SCREENSHOTS_DIR
async function shot(page: Page, name: string) {
  if (!SHOTS) return
  mkdirSync(SHOTS, { recursive: true })
  await page.waitForTimeout(450) // let a sheet finish sliding in
  await page.screenshot({ path: path.join(SHOTS, `${isPhone(page) ? 'phone' : 'desktop'}-${name}.png`) })
}

/** call talks to the API from inside the page: Playwright's page.request is rejected by the CSRF origin check. */
async function call<T = Record<string, unknown>>(page: Page, method: string, url: string, body?: unknown): Promise<T> {
  const r = await page.evaluate(
    async ([method, url, body]) => {
      const s = await (await fetch('/api/v1/session')).json()
      const res = await fetch(`/api/v1${url}`, { method, headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': s.csrf_token ?? '' }, body: body ? JSON.stringify(body) : undefined })
      return { status: res.status, text: await res.text() }
    },
    [method, url, body ?? null] as const,
  )
  expect(r.status, `${method} ${url}: ${r.text}`).toBeLessThan(300)
  return (r.text ? JSON.parse(r.text) : {}) as T
}

const view = (name: string, filter: string) => ({ name, slug: name.toLowerCase().replace(/\W+/g, '-'), icon: 'layers', description: '', filter, layout: 'list', group_by: '', sort: '', visible_fields: [], options: {}, shared_with: [] })

interface Seed {
  trips: string
  japan: string
  flights: string
  hotels: string
}

/** seed makes Trips > Japan, the views Flights (in Japan) and Hotels (in Trips), and three items: one per view and one both match. */
async function seed(page: Page, sfx = ''): Promise<Seed> {
  const trips = await call<{ id: string }>(page, 'POST', '/view-folders', { name: `Trips${sfx}`, icon: 'folder-heart' })
  const japan = await call<{ id: string }>(page, 'POST', '/view-folders', { name: `Japan${sfx}`, parent_id: trips.id })
  const flights = await call<{ id: string }>(page, 'POST', '/views', { ...view(`Flights${sfx}`, 'title contains "flight"'), folder_id: japan.id })
  const hotels = await call<{ id: string }>(page, 'POST', '/views', { ...view(`Hotels${sfx}`, 'title contains "hotel"'), folder_id: trips.id })
  for (const title of ['Book flight to Tokyo', 'Reserve hotel in Kyoto', 'Flight and hotel combo']) await call(page, 'POST', '/items', { title })
  return { trips: trips.id, japan: japan.id, flights: flights.id, hotels: hotels.id }
}

/** openViews goes to where folders are listed: the sidebar on the desktop, the Views tab on the phone. */
async function openViews(page: Page) {
  if (isPhone(page)) await page.goto('/views')
  else await page.goto('/today')
}

const sidebar = (page: Page) => page.getByRole('complementary', { name: 'Sidebar' })

test('folders: nest, move with Move to…, open the folder page and its All items, delete with views', async ({ page }) => {
  const phone = isPhone(page)
  await signIn(page)
  const s = await seed(page)
  await openViews(page)
  const area = phone ? page.getByRole('main') : sidebar(page)

  // The tree: Trips is closed; its chevron opens it, then Japan.
  if (phone) {
    await expect(area.getByRole('link', { name: /Trips/ })).toBeVisible()
    await area.getByRole('link', { name: /Trips/ }).click()
  } else {
    await expect(area.getByRole('link', { name: 'Trips' })).toBeVisible()
    await expect(area.getByRole('link', { name: 'Hotels' })).toHaveCount(0)
    await area.getByRole('button', { name: 'Expand Trips' }).click()
    await expect(area.getByRole('link', { name: 'Hotels' })).toBeVisible()
    await area.getByRole('button', { name: 'Expand Japan' }).click()
    await expect(area.getByRole('link', { name: 'Flights' })).toBeVisible()
    await shot(page, 'folders-sidebar')
    await area.getByRole('link', { name: 'Trips' }).click()
  }

  // The folder page: contents.
  await expect(page).toHaveURL(new RegExp(`/folders/${s.trips}`))
  await expect(page.getByRole('heading', { level: 1, name: 'Trips' })).toBeVisible()
  const main = page.getByRole('main')
  await expect(main.getByRole('link', { name: /Japan/ })).toBeVisible()
  await expect(main.getByRole('link', { name: /Hotels/ })).toBeVisible()
  await expectNoPageScroll(page)
  await shot(page, 'folders-page')

  // All items combines the views of the folder and the ones below, each item once.
  await main.getByRole('tab', { name: 'All items' }).click()
  await expect(page).toHaveURL(/tab=all/)
  await expect(main.getByText('Book flight to Tokyo')).toBeVisible()
  await expect(main.getByText('Reserve hotel in Kyoto')).toBeVisible()
  await expect(main.getByText('Flight and hotel combo')).toHaveCount(1)
  await expectNoPageScroll(page)
  await shot(page, 'folders-all-items')
  await expectAccessible(page)
  await main.getByRole('button', { name: /^Sort:/ }).click()
  await page.getByRole('menuitemradio', { name: 'Title A to Z' }).click()
  await expect(main.getByRole('button', { name: 'Sort: Title A to Z' })).toBeVisible()
  await expect(main.locator('[data-item-list] [data-index]').first()).toContainText('Book flight to Tokyo')

  // Reloading keeps the tab; Contents again.
  await page.reload()
  await expect(page.getByRole('main').getByRole('tab', { name: 'All items' })).toHaveAttribute('aria-selected', 'true')
  await page.getByRole('main').getByRole('tab', { name: 'Contents' }).click()

  // A new folder, then Move to… puts Hotels in it.
  await main.getByRole('button', { name: 'Actions for Trips' }).click()
  await page.getByRole('menuitem', { name: 'New folder here' }).click()
  const sheet = page.getByRole('dialog', { name: 'New folder' })
  await sheet.getByLabel(/^Name/).fill('Ideas')
  await sheet.getByRole('button', { name: 'Create folder' }).click()
  await expect(main.getByRole('link', { name: /Ideas/ })).toBeVisible()

  await main.getByRole('button', { name: 'Actions for Hotels' }).click()
  await page.getByRole('menuitem', { name: 'Move to…' }).click()
  const move = page.getByRole('dialog', { name: 'Move Hotels' })
  await expect(move.getByRole('radio', { name: /Trips.*Already here/ })).toHaveAttribute('aria-disabled', 'true')
  await expect(page.locator('[role="menu"]')).toHaveCount(0)
  await shot(page, 'folders-move')
  await expectAccessible(page)
  await move.getByRole('radio', { name: /Ideas/ }).click()
  await move.getByRole('button', { name: 'Move', exact: true }).click()
  await expect(main.getByRole('link', { name: /Hotels/ })).toHaveCount(0)
  await main.getByRole('link', { name: /Ideas/ }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Ideas' })).toBeVisible()
  await expect(page.getByRole('main').getByRole('link', { name: /Hotels/ })).toBeVisible()
  await expect(page.getByRole('main').getByText('Nothing in this folder yet.')).toHaveCount(0)

  // Delete with the box unchecked: the view moves up. Then checked: it is deleted.
  await page.getByRole('main').getByRole('button', { name: 'Actions for Ideas' }).click()
  await page.getByRole('menuitem', { name: 'Delete…' }).click()
  const del = page.getByRole('alertdialog', { name: 'Delete Ideas?' })
  const box = del.getByRole('checkbox', { name: 'Also delete the 1 view inside' })
  await expect(box).toBeVisible()
  await expect(box).not.toBeChecked()
  await expect(del.getByText(/1 view and 0 folders inside move to Trips/)).toBeVisible()
  await shot(page, 'folders-delete')
  await expectAccessible(page)
  await del.getByRole('button', { name: 'Delete folder', exact: true }).click()
  await expect(page).toHaveURL(new RegExp(`/folders/${s.trips}`)) // moved up with the folder gone
})

test('folders: delete with the views inside', async ({ page }) => {
  await signIn(page)
  const s = await seed(page, ' 2')
  await page.goto(`/folders/${s.trips}`)
  const main = page.getByRole('main')
  await main.getByRole('button', { name: 'Actions for Trips 2' }).click()
  await page.getByRole('menuitem', { name: 'Delete…' }).click()
  const del = page.getByRole('alertdialog', { name: 'Delete Trips 2?' })
  const box = del.getByRole('checkbox', { name: 'Also delete the 2 views inside' })
  await expect(box).not.toBeChecked()
  await box.click()
  await expect(del.getByText(/1 subfolder and 2 views of yours inside are deleted for good/)).toBeVisible()
  await del.getByRole('button', { name: 'Delete folder and views' }).click()
  await expect(page.getByText(/Deleted Trips 2/)).toBeVisible()
  await expect(page).toHaveURL(/\/views$/)
  const views = await call<{ items: { name: string; system: boolean }[] }>(page, 'GET', '/views')
  expect(views.items.filter((v) => !v.system && / 2$/.test(v.name))).toEqual([])
})

test('folders: share with another user (read-only for them), then unshare', async ({ page, browser, baseURL }) => {
  const phone = isPhone(page)
  await signIn(page)
  await call(page, 'POST', '/users', { username: 'bea', role: 'member', password: 'bea password 123', display_name: 'Bea' })
  const s = await seed(page, ' S')
  await page.goto(`/folders/${s.trips}`)
  const main = page.getByRole('main')
  await main.getByRole('button', { name: 'Actions for Trips S' }).click()
  await page.getByRole('menuitem', { name: 'Share…' }).click()
  const dlg = page.getByRole('dialog', { name: 'Share Trips S' })
  await dlg.getByRole('checkbox', { name: /Bea/ }).click()
  await expect(page.locator('[role="menu"]')).toHaveCount(0)
  await shot(page, 'folders-share')
  await expectAccessible(page)
  await dlg.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByText(/Shared Trips S with Bea/)).toBeVisible()
  await expect(main.getByText(/Shared with Bea/)).toBeVisible()

  // Bea signs in on her own device.
  const bea = await browser.newContext({ baseURL, viewport: page.viewportSize() ?? undefined, locale: 'en-GB', timezoneId: 'Europe/Vilnius', hasTouch: phone, isMobile: phone })
  const b = await bea.newPage()
  try {
    await b.goto('/sign-in')
    await b.getByLabel('Username').fill('bea')
    await b.getByLabel('Password').fill('bea password 123')
    await b.getByRole('button', { name: 'Sign in', exact: true }).click()
    await expect(b).toHaveURL(/\/today$/)
    if (!phone) await expect(sidebar(b).getByRole('link', { name: /Trips S/ })).toBeVisible()
    else {
      await b.goto('/views')
      await expect(b.getByRole('main').getByRole('link', { name: /Trips S/ })).toBeVisible()
    }
    await b.goto(`/folders/${s.trips}`)
    const bm = b.getByRole('main')
    await expect(b.getByRole('heading', { level: 1, name: 'Trips S' })).toBeVisible()
    await expect(bm.getByText(/Shared with you|Shared by/)).toBeVisible()
    await expect(bm.getByRole('link', { name: /Japan S/ })).toBeVisible()
    await expect(bm.getByRole('link', { name: /Hotels S/ })).toBeVisible()
    // Read-only: she can place the folder in her own, nothing else.
    await bm.getByRole('button', { name: 'Actions for Trips S' }).click()
    await expect(b.getByRole('menuitem', { name: 'Move to…' })).toBeVisible()
    await expect(b.getByRole('menuitem', { name: /Delete|Edit folder|Share/ })).toHaveCount(0)
    await b.keyboard.press('Escape')
    await expect(bm.getByRole('button', { name: 'Actions for Hotels S' })).toHaveCount(0)
    await expect(bm.getByRole('button', { name: /New view here/ })).toHaveCount(0)
    // All items uses her view of the world: the owner's private items are not hers.
    await bm.getByRole('tab', { name: 'All items' }).click()
    await expect(bm.getByText('No items match the views in this folder.')).toBeVisible()
    await expectNoPageScroll(b)
    await expectAccessible(b)

    // The owner stops sharing: her open page learns of it through the live feed (the share row names only the folder).
    await page.getByRole('main').getByRole('button', { name: 'Actions for Trips S' }).click()
    await page.getByRole('menuitem', { name: 'Share…' }).click()
    const again = page.getByRole('dialog', { name: 'Share Trips S' })
    await again.getByRole('checkbox', { name: /Bea/ }).click()
    await again.getByRole('button', { name: 'Save' }).click()
    await expect(b.getByRole('heading', { level: 1, name: 'Folder not found' })).toBeVisible({ timeout: 15_000 })
    if (!phone) await expect(sidebar(b).getByRole('link', { name: /Trips S/ })).toHaveCount(0)
  } finally {
    await bea.close()
  }
})

test('folders: the Views tab, folder page and All items fit 320 and 390 px wide', async ({ page }) => {
  test.skip(!isPhone(page), 'phone only')
  await signIn(page)
  const s = await seed(page, ' W')
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 800 })
    await page.goto('/views')
    await expect(page.getByRole('main').getByRole('link', { name: /Trips W/ })).toBeVisible()
    await expectNoPageScroll(page)
    await shot(page, 'folders-views-tab')
    await expectAccessible(page)
    await page.getByRole('main').getByRole('link', { name: /Trips W/ }).click()
    await expect(page.getByRole('heading', { level: 1, name: 'Trips W' })).toBeVisible()
    await expect(page.getByRole('link', { name: 'Views', exact: true }).first()).toBeVisible()
    await expectNoPageScroll(page)
    await shot(page, 'folders-page')
    await expectAccessible(page)
    await page.goto(`/folders/${s.trips}?tab=all`)
    await expect(page.getByRole('main').getByText('Book flight to Tokyo').first()).toBeVisible()
    await expectNoPageScroll(page)
    await shot(page, 'folders-all-items')
    await expectAccessible(page)
    // Move to… is a bottom sheet with 44 px rows.
    await page.goto(`/folders/${s.trips}`)
    await page.getByRole('main').getByRole('button', { name: 'Actions for Hotels W' }).click()
    await page.getByRole('menuitem', { name: 'Move to…' }).click()
    const move = page.getByRole('dialog', { name: 'Move Hotels W' })
    await expect(move).toBeVisible()
    await expect(page.locator('[role="menu"]')).toHaveCount(0)
    await expectAccessible(page)
    const box = await move.getByRole('radio').first().boundingBox()
    expect(box!.height).toBeGreaterThanOrEqual(44)
    await page.keyboard.press('Escape')
    await expect(move).toHaveCount(0)
  }
})
