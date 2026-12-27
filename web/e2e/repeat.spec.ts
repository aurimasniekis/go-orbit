import type { Page } from '@playwright/test'
import { expect, expectAccessible, expectNoPageScroll, isPhone, pressMod, signIn, test } from './fixtures'
import { api, post, type Api } from './seed'
import { at, iso } from './time'

// Repeating items: enter one, finish it, get the next, take it back.

// The browser's own reports of requests that could not reach the network
// while a test has it switched off are expected here.
test.use({ allowedConsoleErrors: [/ERR_INTERNET_DISCONNECTED|ERR_NETWORK_CHANGED|Failed to fetch/] })

type Listed = { id: string; repeat: unknown }

async function openView(page: Page, a: Api, name: string) {
  const tag = `${name}${isPhone(page) ? 'phone' : 'desktop'}`
  await post(a, '/views', { name: tag, slug: tag, icon: 'repeat', filter: `"${tag}" in tags && status == "open"`, layout: 'list', sort: 'created_at:asc' })
  await page.goto(`/views/${tag}`)
  await expect(page.getByRole('heading', { level: 1, name: tag })).toBeVisible()
  return tag
}

/** openItem is the one open item of the series, as the server has it. */
async function openItem(a: Api, tag: string): Promise<Listed> {
  const r = await a.req.get(`${a.base}/api/v1/items?filter=${encodeURIComponent(`"${tag}" in tags && status == "open"`)}`)
  const items = ((await r.json()) as { items: Listed[] }).items
  expect(items).toHaveLength(1)
  return items[0]!
}

const rows = (page: Page) => page.getByRole('region', { name: 'Items' }).locator('[data-item-id]')
// A ticked row lingers a moment beside the next one, so wait on the ids of all rows.
const ids = (page: Page) => rows(page).evaluateAll((els) => els.map((e) => e.getAttribute('data-item-id')))
const undo = (page: Page, text: RegExp) => page.locator('[data-sonner-toast]').filter({ hasText: text }).first().getByRole('button', { name: 'Undo' })

async function checkPage(page: Page) {
  await page.waitForTimeout(600)
  await expectNoPageScroll(page)
  await expectAccessible(page)
}

test.beforeEach(async ({ page }) => {
  await signIn(page)
})

test('enter a repeating item in one line, finish it, get the next and undo', async ({ page }) => {
  test.slow() // one series through the composer, the list, the menu and the panel
  const a = await api(page)
  const tag = await openView(page, a, 'resign')
  const title = `Re-sign Pulse Exporter #${tag} every 7 days after done`
  const name = 'Re-sign Pulse Exporter every 7 days after done'

  if (isPhone(page)) await page.getByRole('button', { name: 'Capture anything…' }).click()
  else await page.keyboard.press('c')
  const composer = page.getByRole('dialog', { name: 'New item' })
  await expect(composer.locator('.cm-content')).toBeFocused()
  await page.keyboard.type(title)
  await expect(composer.locator('[data-repeat-chip]')).toContainText('every 7 days after you finish')
  await checkPage(page)
  await pressMod(page, 'Enter')
  await expect(composer).toHaveCount(0)

  await expect(rows(page)).toHaveCount(1)
  await expect(rows(page).locator('[data-repeat-marker]')).toBeVisible()
  const first = await openItem(a, tag)
  expect(first.repeat).toMatchObject({ every: 7, unit: 'day', basis: 'completion_time' })

  // Finish from the list (by keyboard on the desktop): the next one takes its place without a reload.
  if (isPhone(page)) await rows(page).getByRole('checkbox', { name }).click()
  else {
    await page.keyboard.press('j')
    await page.keyboard.press('x')
  }
  await expect(page.getByText(/Completed · next /)).toBeVisible()
  await expect(rows(page)).toHaveCount(1)
  await expect.poll(() => ids(page)).not.toContain(first.id)
  await expect(rows(page)).toHaveCount(1)
  await undo(page, /Completed · next /).click()
  await expect.poll(() => ids(page)).toEqual([first.id])
  await expect(rows(page).getByRole('checkbox', { name })).toHaveAttribute('aria-checked', 'false')
  await expect(rows(page)).toHaveCount(1)
  expect((await openItem(a, tag)).id).toBe(first.id)

  // Skip from the row menu.
  await rows(page).getByRole('button', { name: /^More actions for/ }).click()
  await page.getByRole('menuitem', { name: 'Skip this time' }).click()
  await expect(page.getByText(/Skipped · next /)).toBeVisible()
  await expect.poll(() => ids(page)).not.toContain(first.id)
  await expect(rows(page)).toHaveCount(1)
  await undo(page, /Skipped · next /).click()
  await expect.poll(() => ids(page)).toEqual([first.id])
  await expect(rows(page).getByRole('checkbox', { name })).toHaveAttribute('aria-checked', 'false')

  // The panel: the setting, finish and Undo, then stop.
  await page.getByRole('link', { name }).click()
  const panel = isPhone(page) ? page.getByRole('dialog') : page.getByRole('complementary', { name: /^Item details/ })
  await expect(panel.getByRole('combobox', { name: 'Count from' })).toHaveText('The moment I finish')
  await expect(panel.getByText('Next: 7 days after you finish')).toBeVisible()
  await checkPage(page)
  await panel.getByRole('checkbox', { name: `Complete ${name}` }).click()
  await expect(panel.getByRole('button', { name: 'Next one' })).toBeVisible()
  await undo(page, /Completed · next /).click()
  await expect(panel.getByRole('checkbox', { name: `Complete ${name}` })).toBeVisible()
  await expect(panel.getByRole('button', { name: 'Next one' })).toHaveCount(0)
  await panel.getByRole('button', { name: 'Item actions' }).click()
  await page.getByRole('menuitem', { name: 'Stop repeating' }).click()
  await expect(panel.getByRole('combobox', { name: 'Repeat' })).toHaveText('Never')
  expect((await openItem(a, tag)).repeat).toBeNull()
})

test('a completion made offline syncs and shows the next item', async ({ page, context }) => {
  const a = await api(page)
  const tag = `bins${isPhone(page) ? 'phone' : 'desktop'}`
  const title = `Take the bins out ${tag}`
  const first = await post<{ id: string }>(a, '/items', { title, tags: [tag], due_at: iso(at(1, 9)), repeat: { every: 1, unit: 'week' } })
  await openView(page, a, 'bins')
  await expect(rows(page)).toHaveCount(1)

  await context.setOffline(true)
  await expect.poll(() => page.evaluate(() => navigator.onLine)).toBe(false)
  await rows(page).getByRole('checkbox', { name: title }).click()
  await expect(page.getByText(/the next one appears when this syncs/)).toBeVisible()

  await context.setOffline(false)
  await expect(page.getByText('Offline change synced.')).toBeVisible({ timeout: 15_000 })
  await expect.poll(() => ids(page), { timeout: 10_000 }).not.toContain(first.id)
  await expect(rows(page)).toHaveCount(1)
})
