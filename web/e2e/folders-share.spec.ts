import { expect, expectAccessible, expectNoPageScroll, isPhone, signIn, test } from './fixtures'
import { call, seed, shot } from './folders-seed'

// A separate file: its own server, so the screenshots show one clean set of folders.
const sidebar = (page: import('@playwright/test').Page) => page.getByRole('complementary', { name: 'Sidebar' })

test('folders: share with another user (read-only for them), then unshare', async ({ page, browser, baseURL }) => {
  const phone = isPhone(page)
  await signIn(page)
  await call(page, 'POST', '/users', { username: 'bea', role: 'member', password: 'bea password 123', display_name: 'Bea' })
  const s = await seed(page)
  await page.goto(`/folders/${s.trips}`)
  const main = page.getByRole('main')
  await main.getByRole('button', { name: 'Actions for Trips' }).click()
  await page.getByRole('menuitem', { name: 'Share…' }).click()
  const dlg = page.getByRole('dialog', { name: 'Share Trips' })
  await dlg.getByRole('checkbox', { name: /Bea/ }).click()
  await expect(page.locator('[role="menu"]')).toHaveCount(0)
  await shot(page, 'folders-share')
  await expectAccessible(page)
  await dlg.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByText(/Shared Trips with Bea/)).toBeVisible()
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
    if (!phone) await expect(sidebar(b).getByRole('link', { name: /Trips/ })).toBeVisible()
    else {
      await b.goto('/views')
      await expect(b.getByRole('main').getByRole('link', { name: /Trips/ })).toBeVisible()
    }
    await b.goto(`/folders/${s.trips}?tab=views`)
    const bm = b.getByRole('main')
    await expect(b.getByRole('heading', { level: 1, name: 'Trips' })).toBeVisible()
    await expect(bm.getByText(/Shared with you|Shared by/)).toBeVisible()
    await expect(bm.getByRole('link', { name: /Japan/ })).toBeVisible()
    await expect(bm.getByRole('link', { name: /Hotels/ })).toBeVisible()
    // Read-only: she can place the folder in her own, nothing else.
    await bm.getByRole('button', { name: 'Actions for Trips' }).click()
    await expect(b.getByRole('menuitem', { name: 'Move to…' })).toBeVisible()
    await expect(b.getByRole('menuitem', { name: /Delete|Edit folder|Share/ })).toHaveCount(0)
    await b.keyboard.press('Escape')
    await expect(bm.getByRole('button', { name: 'Actions for Hotels' })).toHaveCount(0)
    await expect(bm.getByRole('button', { name: /New view here/ })).toHaveCount(0)
    // All items uses her view of the world: the owner's private items are not hers.
    await bm.getByRole('tab', { name: 'All items' }).click()
    await expect(b).not.toHaveURL(/tab=/)
    await expect(bm.getByText('No items match the views in this folder.')).toBeVisible()
    await expectNoPageScroll(b)
    await expectAccessible(b)

    // The owner stops sharing: her open page learns of it through the live feed (the share row names only the folder).
    await page.getByRole('main').getByRole('button', { name: 'Actions for Trips' }).click()
    await page.getByRole('menuitem', { name: 'Share…' }).click()
    const again = page.getByRole('dialog', { name: 'Share Trips' })
    await again.getByRole('checkbox', { name: /Bea/ }).click()
    await again.getByRole('button', { name: 'Save' }).click()
    await expect(b.getByRole('heading', { level: 1, name: 'Folder not found' })).toBeVisible({ timeout: 15_000 })
    if (!phone) await expect(sidebar(b).getByRole('link', { name: /Trips/ })).toHaveCount(0)
  } finally {
    await bea.close()
  }
})
