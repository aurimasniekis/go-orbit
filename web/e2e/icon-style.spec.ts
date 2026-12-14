import { expect, signIn, test } from './fixtures'
import { api, post } from './seed'

/**
 * icon_style set through the API is drawn in the web UI: a lucide icon gets
 * the token's theme colour and a CSS rotation, an Iconify icon its custom
 * colour and Iconify's own flip. The Iconify API is stubbed (no network).
 */
const plane = { prefix: 'tabler', icons: { plane: { body: '<path fill="none" stroke="currentColor" stroke-width="2" d="M16 10h4a2 2 0 0 1 0 4h-4l-4 7h-3l2-7h-4l-2 2h-3l2-4l-2-4h3l2 2h4l-2-7h3z"/>' } }, width: 24, height: 24 }

test.beforeEach(async ({ page }) => {
  await page.route(/^https:\/\/api2?\.iconify\.design\//, (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(plane) }),
  )
})

test('a styled view icon and a styled folder icon render with their style', async ({ page }) => {
  await signIn(page)
  const a = await api(page)
  const v = await post<{ slug: string }>(a, '/views', { name: 'Hot list', icon: 'flame', icon_style: { color: 'urgent', rotate: 90 } })
  await post(a, '/view-folders', { name: 'Flights', icon: 'tabler:plane', icon_style: { color: '#112233', h_flip: true } })

  await page.goto(`/views/${v.slug}`)
  const flame = page.locator('main svg.lucide-flame[data-icon-style]:visible').first()
  await expect(flame).toBeVisible()
  const urgent = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--accent-urgent-fg').trim())
  expect(urgent).not.toBe('')
  const drawn = await flame.evaluate((el) => ({ color: getComputedStyle(el).color, transform: (el as SVGElement).style.transform }))
  const probe = await page.evaluate((c) => {
    const s = document.createElement('span')
    s.style.color = c
    document.body.append(s)
    const out = getComputedStyle(s).color
    s.remove()
    return out
  }, urgent)
  expect(drawn).toEqual({ color: probe, transform: 'rotate(90deg)' })

  // The views page lists the folder as a card on every screen size.
  await page.goto('/views')
  const icon = page.locator('main [data-icon="tabler:plane"]:visible').first()
  await expect(icon).toBeVisible()
  await expect(icon).toHaveCSS('color', 'rgb(17, 34, 51)')
  expect(await icon.innerHTML()).toContain('scale(-1 1)')
})
