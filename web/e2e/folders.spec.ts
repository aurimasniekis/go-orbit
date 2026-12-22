import type { Page } from '@playwright/test'
import { expect, expectAccessible, expectNoPageScroll, isPhone, signIn, test } from './fixtures'
import { call, seed, shot, view } from './folders-seed'

/** openViews goes to where folders are listed: the sidebar on the desktop, the Views tab on the phone. */
async function openViews(page: Page) {
  if (isPhone(page)) await page.goto('/views')
  else await page.goto('/today')
}

const sidebar = (page: Page) => page.getByRole('complementary', { name: 'Sidebar' })

/**
 * expectGripsAligned checks each reorder grip against its own row: centred vertically on the row and a fixed gap
 * left of the row's icon. Each group lists rows of one kind at consecutive depths; they must share one gap.
 */
async function expectGripsAligned(page: Page, groups: string[][]) {
  for (const names of groups) {
    const gaps: number[] = []
    for (const name of names) {
      const grip = sidebar(page).getByRole('button', { name: `Reorder ${name}` })
      const row = grip.locator('xpath=..')
      const icon = row.getByRole('link').locator('svg').first()
      const [g, r, i] = await Promise.all([grip.boundingBox(), row.boundingBox(), icon.boundingBox()])
      expect(g && r && i, `${name} has a grip, a row and an icon`).toBeTruthy()
      expect(Math.abs(g!.y + g!.height / 2 - (r!.y + r!.height / 2)), `${name}: grip is centred on its row`).toBeLessThanOrEqual(1)
      expect(g!.y).toBeGreaterThanOrEqual(r!.y)
      expect(g!.y + g!.height).toBeLessThanOrEqual(r!.y + r!.height)
      const gap = i!.x - (g!.x + g!.width)
      expect(gap, `${name}: grip is left of the icon`).toBeGreaterThan(0)
      gaps.push(gap)
    }
    for (const gap of gaps) expect(Math.abs(gap - gaps[0]!), `gaps ${gaps.join(', ')} for ${names.join(', ')}`).toBeLessThanOrEqual(1)
  }
}

test('folders: nest, move with Move to…, open the folder page and its All items, delete with views', async ({ page }) => {
  const phone = isPhone(page)
  await signIn(page)
  const s = await seed(page)
  if (!phone) await call(page, 'POST', '/views', view('Errands', 'title contains "errand"'))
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
    // A view at the root has no folder around it: its grip sits at the same gap as the views inside folders.
    await expectGripsAligned(page, [['Trips', 'Japan'], ['Errands', 'Hotels', 'Flights']])
    await shot(page, 'folders-sidebar')
    await area.getByRole('link', { name: 'Trips' }).click()
  }

  // The folder page opens on All items: the views of the folder and the ones below, each item once.
  await expect(page).toHaveURL(new RegExp(`/folders/${s.trips}`))
  await expect(page.getByRole('heading', { level: 1, name: 'Trips' })).toBeVisible()
  const main = page.getByRole('main')
  await expect(main.getByRole('tab', { name: 'All items' })).toHaveAttribute('aria-selected', 'true')
  await expect(page).not.toHaveURL(/tab=/)
  await expect(main.getByText('Book flight to Tokyo')).toBeVisible()
  await expect(main.getByText('Reserve hotel in Kyoto')).toBeVisible()
  await expect(main.getByText('Flight and hotel combo')).toHaveCount(1)
  await expectNoPageScroll(page)
  await shot(page, 'folders-all-items')
  await page.mouse.move(700, 450) // the pointer left the sidebar row it clicked, so its hover-only grips are not in the audit
  // Those grips fade out over transition-opacity: wait until each one is fully hidden, or axe can catch a 14 px grip mid-fade.
  await expect
    .poll(() => page.locator('button[data-grip]').evaluateAll((els) => els.every((e) => getComputedStyle(e).opacity === '0')), { timeout: 3_000 })
    .toBe(true)
  await expectAccessible(page)
  await main.getByRole('button', { name: /^Sort:/ }).click()
  await page.getByRole('menuitemradio', { name: 'Title A to Z' }).click()
  await expect(main.getByRole('button', { name: 'Sort: Title A to Z' })).toBeVisible()
  await expect(main.locator('[data-item-list] [data-index]').first()).toContainText('Book flight to Tokyo')

  // The Views tab lists the subfolders and views; reloading keeps it.
  await main.getByRole('tab', { name: 'Views' }).click()
  await expect(page).toHaveURL(/tab=views/)
  await expect(main.getByRole('link', { name: /Japan/ })).toBeVisible()
  await expect(main.getByRole('link', { name: /Hotels/ })).toBeVisible()
  await expectNoPageScroll(page)
  await shot(page, 'folders-page')
  await page.reload()
  await expect(page.getByRole('main').getByRole('tab', { name: 'Views' })).toHaveAttribute('aria-selected', 'true')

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
  // Arrow keys walk the group and skip the disabled target.
  await move.getByRole('radio', { name: /Top level/ }).focus()
  await page.keyboard.press('ArrowDown')
  await expect(move.getByRole('radio', { name: /Top level/ })).toHaveAttribute('aria-checked', 'false')
  await move.getByRole('radio', { name: /Ideas/ }).click()
  await move.getByRole('button', { name: 'Move', exact: true }).click()
  await expect(main.getByRole('link', { name: /Hotels/ })).toHaveCount(0)
  await main.getByRole('link', { name: /Ideas/ }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Ideas' })).toBeVisible()
  await expect(page.getByRole('main').getByText('Reserve hotel in Kyoto')).toBeVisible() // All items first
  await page.getByRole('main').getByRole('tab', { name: 'Views' }).click()
  await expect(page.getByRole('main').getByRole('link', { name: /Hotels/ })).toBeVisible()
  await expect(page.getByRole('main').getByText('Nothing in this folder yet.')).toHaveCount(0)

  // Delete with the box unchecked: the view moves up. Then checked: it is deleted.
  await page.getByRole('main').getByRole('button', { name: 'Actions for Ideas' }).click()
  await page.getByRole('menuitem', { name: 'Delete…' }).click()
  const del = page.getByRole('alertdialog', { name: 'Delete Ideas?' })
  const box = del.getByRole('checkbox', { name: 'Also delete the 1 view inside' })
  await expect(box).toBeVisible()
  await expect(box).not.toBeChecked()
  await expect(del.getByText(/1 view directly inside move to Trips/)).toBeVisible()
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
