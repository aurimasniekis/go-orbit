import { expect, expectAccessible, expectNoPageScroll, isPhone, signIn, test } from './fixtures'
import { seed, shot } from './folders-seed'

// A separate file: its own server, so the screenshots show one clean set of folders.
test('folders: the Views tab, folder page and All items fit 320 and 390 px wide', async ({ page }) => {
  test.skip(!isPhone(page), 'phone only')
  await signIn(page)
  const s = await seed(page)
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 800 })
    await page.goto('/views')
    await expect(page.getByRole('main').getByRole('link', { name: /Trips/ })).toBeVisible()
    await expectNoPageScroll(page)
    if (width === 390) await shot(page, 'folders-views-tab')
    await expectAccessible(page)
    await page.getByRole('main').getByRole('link', { name: /Trips/ }).click()
    await expect(page.getByRole('heading', { level: 1, name: 'Trips' })).toBeVisible()
    await expect(page.getByRole('link', { name: 'Views', exact: true }).first()).toBeVisible()
    await expectNoPageScroll(page)
await expect(page.getByRole('main').getByText('Book flight to Tokyo').first()).toBeVisible()
    await expectNoPageScroll(page)
    if (width === 390) await shot(page, 'folders-all-items')
    await expectAccessible(page)
    await page.goto(`/folders/${s.trips}?tab=views`)
    await expect(page.getByRole('main').getByRole('link', { name: /Hotels/ })).toBeVisible()
    await expectNoPageScroll(page)
    if (width === 390) await shot(page, 'folders-page')
    await expectAccessible(page)
    // Move to… is a bottom sheet with 44 px rows.
    await page.goto(`/folders/${s.trips}?tab=views`)
    await page.getByRole('main').getByRole('button', { name: 'Actions for Hotels' }).click()
    await page.getByRole('menuitem', { name: 'Move to…' }).click()
    const move = page.getByRole('dialog', { name: 'Move Hotels' })
    await expect(move).toBeVisible()
    await expect(page.locator('[role="menu"]')).toHaveCount(0)
    await expectAccessible(page)
    const box = await move.getByRole('radio').first().boundingBox()
    expect(box!.height).toBeGreaterThanOrEqual(44)
    await page.keyboard.press('Escape')
    await expect(move).toHaveCount(0)
  }
})
