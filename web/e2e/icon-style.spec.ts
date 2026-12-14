import { mkdirSync } from 'node:fs'
import path from 'node:path'
import type { Page } from '@playwright/test'
import { expect, expectAccessible, expectNoPageScroll, isPhone, signIn, test } from './fixtures'
import { api, post } from './seed'

/**
 * icon_style set through the API is drawn in the web UI: a lucide icon gets
 * the token's theme colour and a CSS rotation, an Iconify icon its custom
 * colour and Iconify's own flip. The Iconify API is stubbed (no network).
 */
const plane = { prefix: 'tabler', icons: { plane: { body: '<path fill="none" stroke="currentColor" stroke-width="2" d="M16 10h4a2 2 0 0 1 0 4h-4l-4 7h-3l2-7h-4l-2 2h-3l2-4l-2-4h3l2 2h4l-2-7h3z"/>' } }, width: 24, height: 24 }

// Screenshots are written only when ORBIT_SCREENSHOTS_DIR is set.
const SHOTS = process.env.ORBIT_SCREENSHOTS_DIR
async function shot(page: Page, name: string) {
  if (!SHOTS) return
  mkdirSync(SHOTS, { recursive: true })
  await page.screenshot({ path: path.join(SHOTS, name) })
}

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

test('set a colour token and a rotation from the icon picker; the sidebar shows it; a low-contrast custom colour warns', async ({ page }) => {
  await signIn(page)
  const a = await api(page)
  const v = await post<{ id: string; slug: string }>(a, '/views', { name: 'Styled', icon: 'flame' })
  await page.goto(`/views/${v.slug}`)
  if (isPhone(page)) {
    await page.getByRole('button', { name: 'View options' }).click()
    await page.getByRole('menuitem', { name: 'Edit view' }).click()
  } else {
    await page.getByRole('button', { name: 'Edit view' }).click()
  }
  const editor = page.locator('[data-view-editor], [role="dialog"]').filter({ has: page.getByRole('heading', { name: 'Edit view' }) })
  await editor.getByRole('button', { name: /^Icon: flame/ }).click()

  const style = page.getByRole('group', { name: 'Icon style' })
  await expect(style).toBeVisible()
  await style.getByRole('radio', { name: 'Rose' }).click()
  await style.getByRole('radio', { name: '90°' }).click()
  await expect(style.getByRole('radio', { name: 'Rose' })).toBeChecked()
  await expect(style.getByRole('radio', { name: '90°' })).toBeChecked()
  await expect(editor.getByRole('button', { name: /^Icon: flame/ }).locator('svg[data-icon-style]')).toHaveCSS('transform', /matrix/)
  await expect(page.getByTestId('icon-contrast-warning')).toHaveCount(0)
  await expectAccessible(page)
  if (isPhone(page)) await expectNoPageScroll(page)
  await shot(page, `icon-style-popover-${isPhone(page) ? 'phone' : 'desktop'}.png`)

  // A custom colour nearly the colour of the surface warns, and is still kept.
  await style.getByRole('radio', { name: 'Custom colour' }).click()
  const hex = style.getByLabel('Custom colour (hex)')
  const surface = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--bg-surface').trim())
  await hex.fill(surface)
  await expect(page.getByTestId('icon-contrast-warning')).toBeVisible()
  await expect(page.getByTestId('icon-contrast-warning')).toContainText('Low contrast')
  await expectAccessible(page)
  await shot(page, `icon-style-contrast-${isPhone(page) ? 'phone' : 'desktop'}.png`)
  await hex.fill('#ffcc00')
  await expect(page.getByTestId('icon-contrast-warning')).toHaveCount(0)

  // Back to the token, then the full dialog shows the same controls.
  await style.getByRole('radio', { name: 'Rose' }).click()
  await page.getByRole('button', { name: 'More icons…' }).click()
  const dlg = page.getByRole('dialog', { name: 'Choose an icon' })
  await expect(dlg.getByRole('radio', { name: 'Rose' })).toBeChecked()
  await expect(dlg.getByRole('radio', { name: '90°' })).toBeChecked()
  await dlg.getByRole('button', { name: 'Flip horizontally' }).click()
  await expectAccessible(page)
  if (isPhone(page)) await expectNoPageScroll(page)
  await shot(page, `icon-style-dialog-${isPhone(page) ? 'phone' : 'desktop'}.png`)
  await dlg.getByRole('button', { name: 'Select' }).click()
  await expect(dlg).toBeHidden()
  await editor.getByRole('button', { name: 'Save', exact: true }).click()

  await expect
    .poll(async () => ((await (await a.req.get(`${a.base}/api/v1/views/${v.id}`)).json()) as { icon_style: unknown }).icon_style)
    .toEqual({ color: 'urgent', rotate: 90, h_flip: true, v_flip: false })
  if (!isPhone(page)) {
    const side = page.getByRole('complementary', { name: 'Sidebar' }).getByRole('link', { name: /Styled/ })
    const icon = side.locator('svg[data-icon-style]')
    await expect(icon).toBeVisible()
    expect(await icon.evaluate((el) => (el as SVGElement).style.transform)).toBe('rotate(90deg) scale(-1, 1)')
  }
  // And it survives a reload. The offline query cache is persisted lazily; let it settle first.
  await page.waitForTimeout(1500)
  await page.reload()
  await expect(page.locator('svg.lucide-flame[data-icon-style="urgent|90|1|0"]:visible').first()).toBeVisible()
})
