import path from 'node:path'
import { expect, expectAccessible, expectNoPageScroll, isPhone, signIn, test } from './fixtures'
import { api, mcpCreate, post, seedItems } from './seed'

// Seeded dates are relative to today (e2e/time.ts), so nothing here depends
// on the server's clock being frozen or real.

/** Screenshots for the knowledge base are written only when this is set. */
const SHOTS = process.env.ORBIT_SCREENSHOTS_DIR

test.beforeEach(async ({ page }) => {
  await signIn(page)
  const a = await api(page)
  const views = await (await a.req.get(`${a.base}/api/v1/views`)).json()
  if (!(views as { items: { slug: string }[] }).items.some((v) => v.slug === 'priorities')) await seedItems(page)
})

// Runs first so the screenshots show only the seeded items.
test('screenshots for the knowledge base', async ({ page }) => {
  test.skip(!SHOTS, 'set ORBIT_SCREENSHOTS_DIR to write screenshots')
  const phone = isPhone(page)
  const name = (n: string) => path.join(SHOTS!, `${n}-${phone ? 'phone' : 'desktop'}.png`)
  await page.goto('/views/priorities')
  await expect(page.getByRole('link', { name: 'Fix leaky kitchen faucet' })).toBeVisible()
  await page.waitForLoadState('networkidle')
  await page.screenshot({ path: name('list') })
  if (phone) {
    // The end of the list clears the capture bar and the tab bar.
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
    await page.waitForTimeout(300)
    await page.screenshot({ path: name('list-end') })
  }

  await page.goto('/today')
  await expect(page.getByRole('link', { name: 'Fix leaky kitchen faucet' })).toBeVisible()
  await page.waitForLoadState('networkidle')
  await page.screenshot({ path: name('today') })

  await page.goto('/inbox')
  await expect(page.getByRole('link', { name: 'Book ryokan in Kyoto for March' })).toBeVisible()
  await page.screenshot({ path: name('inbox') })

  await page.goto('/views/priorities')
  await page.getByRole('link', { name: 'Fix leaky kitchen faucet' }).click()
  const panel = phone ? page.getByRole('dialog') : page.getByRole('complementary', { name: /^Item details/ })
  await expect(panel.getByRole('textbox', { name: 'Title' })).toHaveValue('Fix leaky kitchen faucet')
  await expect(panel.getByRole('button', { name: 'View faucet.png' }).first()).toBeVisible()
  await page.waitForLoadState('networkidle')
  await page.waitForTimeout(400)
  await page.screenshot({ path: name('inspector') })
  if (phone) {
    await panel.getByRole('heading', { name: 'Attachments' }).scrollIntoViewIfNeeded()
    await page.screenshot({ path: name('inspector-details') })
  }

  await page.goto('/views/priorities?item=' + (await itemId(page, 'Sketch floating walnut shelf')))
  await expect(panel.getByRole('button', { name: /^Play / })).toBeVisible()
  await panel.getByRole('heading', { name: 'Attachments' }).evaluate((el) => el.scrollIntoView({ block: 'center' }))
  await page.waitForTimeout(300)
  await page.screenshot({ path: name('inspector-attachments') })
})

test('a view lists real items grouped by its label, live', async ({ page }) => {
  await page.goto('/views/priorities')
  await expect(page.getByRole('heading', { level: 1, name: 'Priorities' })).toBeVisible()
  const list = page.getByRole('region', { name: 'Items' })
  for (const g of ['High', 'Medium', 'Low', 'No urgency']) await reveal(page, list.getByRole('button', { name: new RegExp(`^${g} \\d+ items?$`) }))
  await page.evaluate(() => window.scrollTo(0, 0))
  await expect(list.getByRole('link', { name: 'Fix leaky kitchen faucet' })).toBeVisible()
  await expect(list.getByText('AI via MCP').first()).toBeVisible()
  await expectAccessible(page)
  await expectNoPageScroll(page)

  // An item captured elsewhere (the assistant, over MCP) appears without a reload.
  const a = await api(page)
  const title = `Live from the assistant ${isPhone(page) ? 'phone' : 'desktop'}`
  const live = await mcpCreate(a, { title, labels: { urgency: 'high' } })
  await expect(list.getByRole('link', { name: title })).toBeVisible({ timeout: 10_000 })

  // Collapsing a group hides its rows.
  await page.evaluate(() => window.scrollTo(0, 0))
  await reveal(page, list.getByRole('button', { name: /^Low \d+ items?$/ }))
  await list.getByRole('button', { name: /^Low \d+ items?$/ }).click()
  await expect(list.getByRole('link', { name: 'Sketch floating walnut shelf' })).toHaveCount(0)
  await list.getByRole('button', { name: /^Low \d+ items?$/ }).click()
  await reveal(page, list.getByRole('link', { name: 'Sketch floating walnut shelf' }))

  // Leave the shared data as it was for the next project.
  await a.req.delete(`${a.base}/api/v1/items/${live.id}`, { headers: { 'X-CSRF-Token': a.csrf, Origin: a.base } })
})

test('complete an item, then edit one in the inspector', async ({ page }) => {
  const a = await api(page)
  const who = isPhone(page) ? 'phone' : 'desktop'
  const done = await post<{ id: string }>(a, '/items', { title: `Take out recycling ${who}`, labels: { urgency: 'medium' } })
  const edited = await post<{ id: string }>(a, '/items', { title: `Fix bike brakes ${who}`, labels: { urgency: 'high' }, tags: ['bike'] })

  await page.goto('/views/priorities')
  const list = page.getByRole('region', { name: 'Items' })

  // Complete: the check toggles at once, Undo is offered, and the row leaves the view.
  const toggle = list.getByRole('checkbox', { name: `Take out recycling ${who}` })
  await toggle.click()
  await expect(toggle).toHaveAttribute('aria-checked', 'true')
  await expect(page.getByText('Completed', { exact: true })).toBeVisible()
  await expect(list.getByRole('link', { name: `Take out recycling ${who}` })).toHaveCount(0, { timeout: 10_000 })

  // Open the inspector from the row: the URL carries ?item= so it is linkable.
  await list.getByRole('link', { name: `Fix bike brakes ${who}` }).click()
  await expect(page).toHaveURL(new RegExp(`\\?item=${edited.id}`))
  const panel = isPhone(page) ? page.getByRole('dialog') : page.getByRole('complementary', { name: /^Item details/ })
  await expect(panel.getByRole('textbox', { name: 'Title' })).toHaveValue(`Fix bike brakes ${who}`)

  // Edit the title; autosave says "Saved".
  const titleBox = panel.getByRole('textbox', { name: 'Title' })
  await titleBox.fill(`Fix bike brakes and gears ${who}`)
  await titleBox.press('Enter')
  await expect(panel.getByRole('status').filter({ hasText: 'Saved' })).toBeVisible()

  // Change a label through its type-aware editor (enum select with coloured values).
  await panel.getByRole('combobox', { name: 'Urgency' }).click()
  await page.getByRole('option', { name: 'Low' }).click()
  await expect(panel.getByRole('combobox', { name: 'Urgency' })).toContainText('Low')
  await expect(panel.getByRole('status').filter({ hasText: 'Saved' })).toBeVisible()
  await expectAccessible(page)

  // The server has both edits.
  const fresh = (await (await a.req.get(`${a.base}/api/v1/items/${edited.id}`)).json()) as { title: string; labels: Record<string, string> }
  expect(fresh.title).toBe(`Fix bike brakes and gears ${who}`)
  expect(fresh.labels.urgency).toBe('low')

  // Back closes the inspector.
  await page.goBack()
  await expect(page).not.toHaveURL(/item=/)
  await expect(panel).toHaveCount(0)
  // The row shows the new title (it moved to the Low group).
  await expect(list.getByRole('link', { name: `Fix bike brakes and gears ${who}` })).toBeAttached()

  // Leave the shared data as it was for the next project.
  for (const id of [done.id, edited.id]) await a.req.delete(`${a.base}/api/v1/items/${id}`, { headers: { 'X-CSRF-Token': a.csrf, Origin: a.base } })
})

test('keyboard: j/k select, Enter opens, Escape closes', async ({ page }) => {
  test.skip(isPhone(page), 'keyboard shortcuts are a desktop feature')
  await page.goto('/views/priorities')
  await expect(page.getByRole('region', { name: 'Items' })).toBeVisible()
  await page.locator('body').click({ position: { x: 5, y: 5 } })
  await page.keyboard.press('j')
  await page.keyboard.press('j')
  await page.keyboard.press('k')
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/\?item=itm_/)
  const panel = page.getByRole('complementary', { name: /^Item details/ })
  await expect(panel).toBeVisible()
  // j moves the inspector along without stacking history.
  const first = page.url()
  await page.keyboard.press('j')
  await expect(page).not.toHaveURL(first)
  await page.keyboard.press('Escape')
  await expect(panel).toHaveCount(0)
  await expect(page).not.toHaveURL(/item=/)
})

test('smart views show their items', async ({ page }) => {
  await page.goto('/today')
  const list = page.getByRole('region', { name: 'Items' })
  await expect(list.getByRole('link', { name: 'Fix leaky kitchen faucet' })).toBeVisible()
  await expect(list.getByRole('link', { name: 'Review home insurance policy' })).toBeVisible()
  await page.goto('/inbox')
  await expect(page.getByRole('region', { name: 'Items' }).getByRole('link', { name: 'Book ryokan in Kyoto for March' })).toBeVisible()
  await expectAccessible(page)
})

/** reveal scrolls the page down until a row of the virtualised list is rendered and visible. */
async function reveal(page: import('@playwright/test').Page, target: import('@playwright/test').Locator) {
  await expect(async () => {
    if (!(await target.isVisible())) await page.evaluate(() => window.scrollBy(0, 300))
    await expect(target).toBeVisible({ timeout: 300 })
  }).toPass({ timeout: 10_000 })
}

async function itemId(page: import('@playwright/test').Page, title: string): Promise<string> {
  const a = await api(page)
  const r = (await (await a.req.get(`${a.base}/api/v1/items?q=${encodeURIComponent(title)}`)).json()) as { items: { id: string; title: string }[] }
  return r.items.find((i) => i.title === title)!.id
}
