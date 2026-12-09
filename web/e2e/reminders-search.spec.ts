import path from 'node:path'
import { expect, expectAccessible, expectNoPageScroll, isPhone, pressMod, signIn, test } from './fixtures'
import { api, post, seedItems, type Api } from './seed'
import { at, iso, localInput, weekdayShort } from './time'

// Times are relative to today in the server's timezone (e2e/time.ts) and kept
// ahead of now, so the specs pass on a frozen or a real clock at any hour.

/** Screenshots for the knowledge base are written only when this is set. */
const SHOTS = process.env.ORBIT_SCREENSHOTS_DIR

interface ApiReminder {
  id: string
  offset: string
  anchor: string
  state: string
  channels: string[]
  snoozed_until: string | null
  fire_at: string | null
}

test.beforeEach(async ({ page }) => {
  await signIn(page)
  const a = await api(page)
  const views = await (await a.req.get(`${a.base}/api/v1/views`)).json()
  if (!(views as { items: { slug: string }[] }).items.some((v) => v.slug === 'priorities')) await seedItems(page)
})

const del = (a: Api, path: string) => a.req.delete(`${a.base}/api/v1${path}`, { headers: { 'X-CSRF-Token': a.csrf, Origin: a.base } })
const reminders = async (a: Api, itemId: string) => ((await (await a.req.get(`${a.base}/api/v1/items/${itemId}/reminders`)).json()) as { items: ApiReminder[] }).items
const getItem = async (a: Api, itemId: string) => (await (await a.req.get(`${a.base}/api/v1/items/${itemId}`)).json()) as { due_at: string | null }
const panelOf = (page: import('@playwright/test').Page) => (isPhone(page) ? page.getByRole('dialog').filter({ has: page.getByRole('textbox', { name: 'Title' }) }) : page.getByRole('complementary', { name: /^Item details/ }))

test('add a 15 min before reminder, see the bell chip, snooze it, remove it', async ({ page }) => {
  const a = await api(page)
  const who = isPhone(page) ? 'phone' : 'desktop'
  const title = `Pay the electricity bill ${who}`
  // Due tomorrow 18:00 (Vilnius), so "15 min before" fires at 17:45.
  const item = await post<{ id: string }>(a, '/items', { title, due_at: iso(at(1, 18)) })

  await page.goto(`/upcoming?item=${item.id}`)
  const panel = panelOf(page)
  await expect(panel.getByRole('textbox', { name: 'Title' })).toHaveValue(title)
  const section = panel.getByRole('region', { name: 'Reminders' })
  await section.scrollIntoViewIfNeeded()
  await expect(section.getByText('No reminders.')).toBeVisible()

  // Add: presets hang on the due time and show when they would fire.
  await section.getByRole('button', { name: 'Add reminder' }).click()
  const popover = page.getByRole('dialog', { name: 'Add reminder' })
  await expect(popover.getByRole('button', { name: /^15 min before/ })).toBeEnabled()
  await expectAccessible(page)
  await popover.getByRole('button', { name: /^15 min before/ }).click()

  const row = section.getByRole('listitem').filter({ hasText: '15 min before due' })
  await expect(row).toContainText('15 min before due · Tomorrow 17:45')
  await expect(row).toContainText('Scheduled')
  await expect(row).toContainText('Telegram')

  // The server has an offset reminder on the due time.
  await expect.poll(async () => (await reminders(a, item.id)).map((r) => [r.offset, r.anchor, r.state])).toEqual([['-15m', 'due_at', 'scheduled']])
  const saved = (await reminders(a, item.id))[0]!
  expect(saved.fire_at).toBe(iso(at(1, 17, 45)))

  await expect(popover).toHaveCount(0)

  // The list row carries a bell chip with the next fire time.
  if (!isPhone(page)) {
    const chip = page.getByRole('region', { name: 'Items' }).locator(`[data-item-id="${item.id}"]`).getByText('Tomorrow 17:45')
    await expect(chip).toBeVisible()
  }
  await expectAccessible(page)

  // Snooze to tomorrow 9:00.
  await row.getByRole('button', { name: 'Snooze reminder' }).click()
  await page.getByRole('menuitem', { name: /^Tomorrow 9:00/ }).click()
  await expect(row).toContainText('Snoozed until Tomorrow 9:00')
  await expect.poll(async () => (await reminders(a, item.id))[0]?.state).toBe('snoozed')
  expect((await reminders(a, item.id))[0]!.snoozed_until).toBe(iso(at(1, 9)))

  // Remove.
  await row.getByRole('button', { name: 'Remove reminder' }).click()
  await expect(section.getByText('No reminders.')).toBeVisible()
  await expect.poll(async () => (await reminders(a, item.id)).length).toBe(0)

  await del(a, `/items/${item.id}`)
})

test('the item menu adds a reminder with natural language, and Snooze… snoozes it', async ({ page }) => {
  const a = await api(page)
  const who = isPhone(page) ? 'phone' : 'desktop'
  const title = `Water the plants ${who}`
  const item = await post<{ id: string }>(a, '/items', { title, due_at: iso(at(0, 19)) })
  await page.goto('/today')
  const row = page.getByRole('region', { name: 'Items' }).locator(`[data-item-id="${item.id}"]`)
  await expect(row).toBeVisible()

  await row.getByRole('button', { name: /^More actions for/ }).click()
  await page.getByRole('menuitem', { name: 'Remind me…' }).click()
  const dialog = page.getByRole('dialog', { name: 'Remind me' })
  await dialog.getByLabel('In words').fill('tomorrow 8am')
  const when = await page.evaluate(
    (t) => new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', hourCycle: 'h23' }).format(new Date(t)),
    at(1, 8).getTime(),
  )
  await expect(dialog.getByText(when)).toBeVisible()
  await dialog.getByLabel('In words').press('Enter')
  await expect(dialog).toHaveCount(0)
  await expect.poll(async () => (await reminders(a, item.id)).map((r) => r.fire_at)).toEqual([iso(at(1, 8))])
  await expect(row.getByText('Tomorrow 8:00')).toBeVisible()

  // Snooze… on an item with a reminder snoozes that reminder; the due date stays.
  await row.getByRole('button', { name: /^More actions for/ }).click()
  await page.getByRole('menuitem', { name: 'Snooze…' }).click()
  const snooze = page.getByRole('dialog', { name: 'Snooze reminder' })
  await expect(snooze).toContainText('The due date stays')
  // The item menu fades out behind the dialog (hidden from the accessibility tree by then, so by CSS); check once it is gone.
  await expect(page.locator('[role="menu"]')).toHaveCount(0)
  await expectAccessible(page)
  await snooze.getByRole('button', { name: /^Tomorrow 9:00/ }).click()
  await expect(snooze).toHaveCount(0)
  await expect.poll(async () => (await reminders(a, item.id)).map((r) => [r.state, r.snoozed_until])).toEqual([['snoozed', iso(at(1, 9))]])
  expect((await getItem(a, item.id)).due_at).toBe(iso(at(0, 19)))

  // Without reminders, Snooze… moves the due date instead.
  const plain = await post<{ id: string }>(a, '/items', { title: `Defrost the freezer ${who}`, due_at: iso(at(0, 19)) })
  const plainRow = page.getByRole('region', { name: 'Items' }).locator(`[data-item-id="${plain.id}"]`)
  await plainRow.getByRole('button', { name: /^More actions for/ }).click()
  await page.getByRole('menuitem', { name: 'Snooze…' }).click()
  const move = page.getByRole('dialog', { name: 'Snooze item' })
  await expect(move).toContainText('Moves the due date')
  await move.getByRole('button', { name: /^Tomorrow 9:00/ }).click()
  await expect.poll(async () => (await getItem(a, plain.id)).due_at).toBe(iso(at(1, 9)))
  expect(await reminders(a, plain.id)).toEqual([])

  await del(a, `/items/${item.id}`)
  await del(a, `/items/${plain.id}`)
})

test('offset presets are disabled without a due or start time', async ({ page }) => {
  const a = await api(page)
  const item = await post<{ id: string }>(a, '/items', { title: `Undated idea ${isPhone(page) ? 'phone' : 'desktop'}` })
  await page.goto(`/anytime?item=${item.id}`)
  const section = panelOf(page).getByRole('region', { name: 'Reminders' })
  await section.scrollIntoViewIfNeeded()
  await section.getByRole('button', { name: 'Add reminder' }).click()
  const popover = page.getByRole('dialog', { name: 'Add reminder' })
  await expect(popover.getByRole('button', { name: /^15 min before/ })).toBeDisabled()
  await expect(popover.getByText('Set a due or start time to use these.')).toBeVisible()
  // An exact time still works.
  const exact = at(2, 8, 30)
  await popover.getByLabel('Exact date and time').fill(localInput(exact))
  await popover.getByRole('button', { name: 'Add' }).last().click()
  await expect.poll(async () => (await reminders(a, item.id)).map((r) => r.fire_at)).toEqual([iso(exact)])
  await expect(section.getByText(`${weekdayShort(exact)} 8:30`)).toBeVisible()
  await del(a, `/items/${item.id}`)
})

test('calendar: Add to calendar is disabled with a hint until an account is connected', async ({ page }) => {
  const a = await api(page)
  const item = await post<{ id: string }>(a, '/items', { title: `Dentist visit ${isPhone(page) ? 'phone' : 'desktop'}`, due_at: iso(at(1, 10)) })
  await page.goto(`/upcoming?item=${item.id}`)
  const section = panelOf(page).getByRole('region', { name: 'Calendar' })
  await section.scrollIntoViewIfNeeded()
  await expect(section.getByRole('button', { name: 'Add to calendar' })).toBeDisabled()
  await expect(section.getByText('Connect a calendar in Settings')).toBeVisible()
  await del(a, `/items/${item.id}`)
})

test('search: type, see the match marked, open the result with Enter', async ({ page }) => {
  await page.goto(isPhone(page) ? '/today' : '/today')
  if (isPhone(page)) await page.getByRole('navigation', { name: 'Primary' }).getByRole('link', { name: 'Search' }).click()
  else {
    await page.locator('body').click({ position: { x: 5, y: 5 } })
    await page.keyboard.press('/')
  }
  await expect(page).toHaveURL(/\/search/)
  const field = page.getByRole('searchbox', { name: 'Search items' })
  if (!isPhone(page)) await expect(field).toBeFocused()
  if (isPhone(page)) expect(await field.evaluate((el) => getComputedStyle(el).fontSize)).toBe('16px')
  await expect(page.getByText('Find anything you have captured.')).toBeVisible()
  await expectAccessible(page)

  await field.fill('washer')
  const results = page.getByRole('region', { name: 'Search results' })
  await expect(results.getByRole('link', { name: 'Fix leaky kitchen faucet' })).toBeVisible()
  // The match is marked in the notes preview.
  await expect(results.locator('mark', { hasText: /^washer$/ })).toBeVisible()
  await expect(page).toHaveURL(/q=washer/)
  await expect(page.getByRole('status').filter({ hasText: /^1 result$/ })).toBeVisible()
  await expectAccessible(page)
  await expectNoPageScroll(page)

  // A filter that excludes it, then clearing the filters.
  await page.getByRole('radio', { name: 'Done' }).click()
  await expect(page.getByText('Nothing matches “washer”.')).toBeVisible()
  await page.getByRole('button', { name: 'Clear filters' }).click()
  await expect(results.getByRole('link', { name: 'Fix leaky kitchen faucet' })).toBeVisible()

  // Enter opens the first result's inspector.
  await field.press('Enter')
  await expect(page).toHaveURL(/item=itm_/)
  const panel = panelOf(page)
  await expect(panel.getByRole('textbox', { name: 'Title' })).toHaveValue('Fix leaky kitchen faucet')

  // The query is remembered under recent searches.
  await page.goto('/search')
  await expect(page.getByRole('heading', { name: 'Recent searches' })).toBeVisible()
  await page.getByRole('button', { name: 'washer', exact: true }).click()
  await expect(results.getByRole('link', { name: 'Fix leaky kitchen faucet' })).toBeVisible()
  await page.goto('/search')
  await page.getByRole('button', { name: 'Clear', exact: true }).click()
  await expect(page.getByText('Find anything you have captured.')).toBeVisible()
})

test('search: arrow keys move the selection, Enter opens it', async ({ page }) => {
  test.skip(isPhone(page), 'keyboard navigation is a desktop feature')
  await page.goto('/search?q=re')
  const rows = page.getByRole('region', { name: 'Search results' }).locator('[data-item-id]')
  await expect(rows.nth(1)).toBeVisible()
  const first = rows.nth(0).locator('div[data-selected]')
  await expect(first).toBeVisible()
  await page.getByRole('searchbox', { name: 'Search items' }).focus()
  await page.keyboard.press('ArrowDown')
  await expect(rows.nth(1).locator('div[data-selected]')).toBeVisible()
  await expect(rows.nth(0).locator('div[data-selected]')).toHaveCount(0)
  const id = await rows.nth(1).getAttribute('data-item-id')
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(new RegExp(`item=${id}`))
})

test('search: filters by label value and tag, sorts, and pages with Show more', async ({ page }) => {
  const a = await api(page)
  const who = isPhone(page) ? 'phone' : 'desktop'
  await page.goto('/search')
  const field = page.getByRole('searchbox', { name: 'Search items' })

  // Label value: Urgency → High.
  await field.fill('fix')
  await page.getByRole('button', { name: 'Label' }).click()
  await page.getByRole('dialog', { name: 'Filter by label' }).getByRole('button', { name: /^Urgency/ }).click()
  await page.getByRole('dialog', { name: 'Filter by label' }).getByRole('button', { name: /^High/ }).click()
  const results = page.getByRole('region', { name: 'Search results' })
  await expect(results.getByRole('link', { name: 'Fix leaky kitchen faucet' })).toBeVisible()
  await expect(page.getByRole('list', { name: 'Active filters' })).toContainText('High')
  await expect(page).toHaveURL(/labels=urgency%3Dhigh/)
  await page.getByRole('button', { name: 'Remove Urgency: High' }).click()

  // Tag.
  await page.getByRole('button', { name: 'Tag' }).click()
  await page.getByRole('dialog', { name: 'Filter by tag' }).getByRole('button', { name: /^#plumbing/ }).click()
  await expect(results.getByRole('link', { name: 'Fix leaky kitchen faucet' })).toBeVisible()
  await expect(results.getByRole('link', { name: 'Review home insurance policy' })).toHaveCount(0)
  await page.getByRole('button', { name: 'Remove tag plumbing' }).click()

  // Has attachment.
  await page.getByRole('button', { name: 'Has attachment' }).click()
  await expect(page).toHaveURL(/att=true/)
  await expect(results.getByRole('link', { name: 'Fix leaky kitchen faucet' })).toBeVisible()
  await page.getByRole('button', { name: 'Has attachment' }).click()

  // Paging: 26 items, 25 per page.
  const ids: string[] = []
  for (let i = 1; i <= 26; i++) ids.push((await post<{ id: string }>(a, '/items', { title: `Zebra paging ${who} ${String(i).padStart(2, '0')}` })).id)
  await field.fill(`zebra paging ${who}`)
  await expect(page.getByRole('status').filter({ hasText: '25+ results' })).toBeVisible()
  await expect(results.locator('[data-item-id]')).toHaveCount(25)
  await page.getByRole('button', { name: 'Show more' }).click()
  await expect(results.locator('[data-item-id]')).toHaveCount(26)
  await expect(page.getByRole('button', { name: 'Show more' })).toHaveCount(0)

  // With a query, results are ranked by relevance unless another order is picked.
  await expect(page.getByRole('combobox', { name: 'Sort by' })).toContainText('Relevance')
  // Sorting by title puts "01" first.
  await page.getByRole('combobox', { name: 'Sort by' }).click()
  await page.getByRole('option', { name: 'Title' }).click()
  await expect(results.locator('[data-item-id]').first().getByRole('link')).toHaveText(`Zebra paging ${who} 01`)

  for (const id of ids) await del(a, `/items/${id}`)
})

test('the command palette lists matching items', async ({ page }) => {
  test.skip(isPhone(page), 'the palette shortcut is a desktop feature')
  await page.goto('/today')
  await page.locator('body').click({ position: { x: 5, y: 5 } })
  await pressMod(page, 'k')
  await page.getByPlaceholder('Search, jump to, or capture…').fill('faucet')
  const option = page.getByRole('option', { name: 'Fix leaky kitchen faucet' })
  await expect(option).toBeVisible()
  await option.click()
  await expect(page).toHaveURL(/\/search\?.*q=faucet/)
  await expect(page).toHaveURL(/item=itm_/)
  await expect(panelOf(page).getByRole('textbox', { name: 'Title' })).toHaveValue('Fix leaky kitchen faucet')
})

test('screenshots for the knowledge base', async ({ page }) => {
  test.skip(!SHOTS, 'set ORBIT_SCREENSHOTS_DIR to write screenshots')
  const phone = isPhone(page)
  const name = (n: string) => path.join(SHOTS!, `${n}-${phone ? 'phone' : 'desktop'}.png`)
  const a = await api(page)
  const item = await post<{ id: string }>(a, '/items', { title: 'Pay the electricity bill', body_md: 'Account 4471-02. Pay from the joint account before the due date.', due_at: iso(at(1, 18)), labels: { urgency: 'high' }, tags: ['bills'] })
  await post(a, `/items/${item.id}/reminders`, { offset: '-15m', anchor: 'due_at', channels: ['telegram', 'web_push', 'pulse'] })
  await post(a, `/items/${item.id}/reminders`, { at: iso(at(2, 8)), channels: ['web_push'] })

  await page.goto(`/upcoming?item=${item.id}`)
  const panel = panelOf(page)
  await expect(panel.getByRole('textbox', { name: 'Title' })).toHaveValue('Pay the electricity bill')
  const section = panel.getByRole('region', { name: 'Reminders' })
  await expect(section.getByRole('listitem')).toHaveCount(2)
  await section.scrollIntoViewIfNeeded()
  await page.waitForTimeout(300)
  await page.screenshot({ path: name('reminders-list') })
  await section.getByRole('button', { name: 'Add reminder' }).click()
  await expect(page.getByRole('dialog', { name: 'Add reminder' }).getByRole('button', { name: /^15 min before/ })).toBeVisible()
  await page.waitForTimeout(400)
  await page.screenshot({ path: name('reminders') })
  await page.keyboard.press('Escape')

  await page.goto('/search?q=washer')
  await expect(page.getByRole('region', { name: 'Search results' }).locator('mark').first()).toBeVisible()
  await page.waitForLoadState('networkidle')
  await page.screenshot({ path: name('search') })
  await page.goto('/search?q=re')
  await expect(page.getByRole('region', { name: 'Search results' }).locator('[data-item-id]').nth(1)).toBeVisible()
  await page.waitForLoadState('networkidle')
  await page.screenshot({ path: name('search-results') })
  await del(a, `/items/${item.id}`)
})
