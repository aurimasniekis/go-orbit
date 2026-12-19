import path from 'node:path'
import type { Locator, Page } from '@playwright/test'
import { expect, expectAccessible, expectNoPageScroll, isPhone, signIn, test } from './fixtures'
import { api, type Api } from './seed'
import { seedLayouts } from './seed-layouts'
import { at, dayHeading } from './time'

// Seeded dates are relative to today (e2e/time.ts): the trip starts in three days.

/** Screenshots for the knowledge base are written only when this is set. */
const SHOTS = process.env.ORBIT_SCREENSHOTS_DIR

async function shot(page: Page, name: string) {
  if (!SHOTS) return
  await page.waitForLoadState('networkidle')
  await page.waitForTimeout(350)
  await page.screenshot({ path: path.join(SHOTS, `${name}-${isPhone(page) ? 'phone' : 'desktop'}.png`) })
}

test.beforeEach(async ({ page }) => {
  await signIn(page)
  const a = await api(page)
  const r = await a.req.get(`${a.base}/api/v1/items`, { params: { filter: 'labels.trip == "Rome"', limit: 1 } })
  if (((await r.json()) as { items: unknown[] }).items.length === 0) await seedLayouts(page)
})

async function itemByTitle(a: Api, title: string): Promise<{ id: string; status: string; labels: Record<string, string> }> {
  const r = await a.req.get(`${a.base}/api/v1/items`, { params: { filter: `title == ${JSON.stringify(title)}`, limit: 1 } })
  const items = ((await r.json()) as { items: { id: string; status: string; labels: Record<string, string> }[] }).items
  expect(items, title).toHaveLength(1)
  return items[0]!
}

/** drawer is the Edit View panel (a push panel on wide screens, a dialog otherwise). */
function drawer(page: Page): Locator {
  return page.locator('[data-view-editor], [role="dialog"]').filter({ has: page.getByRole('heading', { name: /^(New view|Edit view)$/ }) })
}

async function openNewView(page: Page) {
  if (isPhone(page)) {
    await page.goto('/views')
    await page.getByRole('button', { name: 'New view' }).click()
  } else {
    const nav = page.getByRole('navigation', { name: 'Primary' })
    await nav.getByRole('button', { name: 'Add view or folder' }).click()
    await page.getByRole('menuitem', { name: 'New view' }).click()
  }
  await expect(drawer(page).getByRole('heading', { name: 'New view' })).toBeVisible()
}

/** createFromTemplate makes a view from a starter template through the drawer and returns its slug. */
async function createFromTemplate(page: Page, template: string, snap?: string): Promise<string> {
  await openNewView(page)
  const d = drawer(page)
  await expect(d.locator(`[data-template="${template}"]`)).toBeVisible()
  if (snap) await shot(page, snap)
  await d.locator(`[data-template="${template}"]`).click()
  await d.getByRole('button', { name: 'Create view' }).click()
  await expect(page).toHaveURL(/\/views\/[a-z0-9-]+$/)
  await expect(d).toHaveCount(0)
  return new URL(page.url()).pathname.split('/').pop()!
}

async function openEditView(page: Page) {
  if (isPhone(page)) {
    await page.getByRole('button', { name: 'View options' }).click()
    await page.getByRole('menuitem', { name: 'Edit view' }).click()
  } else {
    await page.getByRole('button', { name: 'Edit view' }).click()
  }
  await expect(drawer(page).getByRole('heading', { name: 'Edit view' })).toBeVisible()
}

async function switchLayout(page: Page, name: string) {
  if (isPhone(page)) {
    await page.getByRole('button', { name: 'View options' }).click()
    await page.getByRole('menuitemradio', { name }).click()
  } else {
    await page.getByRole('radiogroup', { name: 'Layout' }).getByRole('radio', { name }).click()
  }
}

async function checkPage(page: Page) {
  // Let toasts finish animating in before axe reads their colours.
  await page.waitForTimeout(600)
  await expectNoPageScroll(page)
  await expectAccessible(page)
}

test('each template creates a view and its layout renders', async ({ page }) => {
  // Five templates, seven axe scans and a screenshot each: about 30 s of real work, the default timeout.
  test.slow()
  const a = await api(page)
  const phone = isPhone(page)

  // Groceries → aisle.
  await createFromTemplate(page, 'groceries', 'drawer-templates')
  await expect(page.getByRole('heading', { level: 1, name: 'Groceries' })).toBeVisible()
  const list = page.getByRole('region', { name: 'Shopping list' })
  await expect(list.getByRole('heading', { name: /Produce/ })).toBeVisible()
  await expect(list.getByRole('progressbar', { name: 'Checked off' })).toHaveAttribute('aria-valuetext', '2 of 12')
  await expect(list.getByRole('checkbox', { name: /^Bananas/ })).toBeVisible()
  // The template created the label key it needs that did not exist yet.
  const keys = ((await (await a.req.get(`${a.base}/api/v1/label-keys`)).json()) as { items: { key: string }[] }).items
  expect(keys.map((k) => k.key)).toContain('store')
  await checkPage(page)
  await shot(page, 'layout-aisle')

  // Trip → timeline: day headers, the stay as a span, the Now line, an undated section.
  await createFromTemplate(page, 'trip')
  const tl = page.getByRole('region', { name: 'Timeline' })
  await expect(tl.getByText('Hotel Artemide').first()).toBeVisible()
  await expect(tl.getByRole('heading', { name: new RegExp(dayHeading(at(3, 12))) })).toBeVisible()
  await expect(tl.getByText(/Day 2 of 5/).first()).toBeVisible()
  await expect(tl.getByRole('listitem', { name: /^Now, / })).toBeVisible()
  await expect(page.getByRole('button', { name: /No date/ })).toBeVisible()
  await checkPage(page)
  await page.evaluate(() => window.scrollTo(0, 0))
  await shot(page, 'layout-timeline')

  // Moodboard → gallery.
  await createFromTemplate(page, 'moodboard')
  const gallery = page.getByRole('region', { name: 'Items' })
  await expect(gallery.getByRole('button', { name: /View image mood-tall/ })).toBeVisible()
  await expect(gallery.getByRole('button', { name: /^Play / })).toBeVisible()
  await checkPage(page)
  await shot(page, 'layout-gallery')
  await gallery.getByRole('button', { name: /View image mood-landscape/ }).click()
  await expect(page.getByRole('dialog', { name: 'Morning over the Tiber' })).toBeVisible()
  await shot(page, 'layout-gallery-lightbox')
  await page.keyboard.press('Escape')

  // Projects board → board with status columns.
  await createFromTemplate(page, 'projects')
  const board = page.getByRole('region', { name: 'Board' })
  for (const col of ['Open', 'In progress', 'Done']) await expect(board.getByRole('heading', { level: 2, name: col, exact: true })).toBeVisible()
  await expect(board.getByRole('link', { name: 'Draft Q1 roadmap' })).toBeVisible()
  await checkPage(page)
  await shot(page, 'layout-board')

  // Everything → table (cards on phones), then grid and list through the switcher.
  await createFromTemplate(page, 'everything')
  if (phone) await expect(page.getByRole('region', { name: 'Items' }).getByRole('link', { name: 'Hotel Artemide', exact: true })).toBeVisible()
  else {
    const table = page.getByRole('table', { name: 'Items' })
    await expect(table.getByRole('columnheader', { name: /Item/ })).toBeVisible()
    await expect(table.getByRole('link', { name: 'Hotel Artemide', exact: true })).toBeVisible()
  }

  // The place chip is a Maps link in a new tab; clicking it must not open the item sheet.
  await page.context().route('https://www.google.com/**', (route) => route.abort())
  const mapsLink = page.getByRole('region', { name: 'Items' }).or(page.getByRole('table', { name: 'Items' })).getByRole('link', { name: 'Open in Google Maps: Hotel Artemide' }).first()
  await expect(mapsLink).toHaveAttribute('href', /google\.com\/maps\/search/)
  const popup = page.waitForEvent('popup')
  await mapsLink.click()
  await popup
  await expect(page.getByRole('textbox', { name: 'Title' })).toHaveCount(0)
  await checkPage(page)
  await shot(page, 'layout-table')

  await switchLayout(page, 'Grid')
  await expect(page.getByRole('region', { name: 'Items' }).getByRole('listitem').filter({ hasText: 'Terracotta stairwell' })).toBeVisible()
  await checkPage(page)
  await shot(page, 'layout-grid')

  await switchLayout(page, 'List')
  await expect(page.getByRole('region', { name: 'Items' }).getByRole('link').first()).toBeVisible()
  await checkPage(page)
})

test('dragging a board card moves it and saves the status', async ({ page }) => {
  const a = await api(page)
  await createFromTemplate(page, 'projects')
  const board = page.getByRole('region', { name: 'Board' })
  const column = (name: string) => board.locator('section').filter({ has: page.getByRole('heading', { level: 2, name, exact: true }) })
  const title = isPhone(page) ? 'Service the bike' : 'Sort holiday photos'
  await expect(column('Open').getByRole('link', { name: title })).toBeVisible()

  if (isPhone(page)) {
    // Phones: the card menu's "Move to…" (long-press drag is the touch gesture).
    await column('Open').getByRole('button', { name: `More actions for ${title}`, exact: true }).click()
    const moveTo = page.getByRole('menuitem', { name: 'Move to…' })
    await expect(moveTo).toBeVisible()
    await moveTo.click()
    await page.getByRole('dialog', { name: 'Move to…' }).getByRole('button', { name: 'In progress' }).click()
  } else {
    const card = column('Open').locator('[data-item-id]').filter({ hasText: title })
    const from = (await card.boundingBox())!
    const to = (await column('In progress').boundingBox())!
    await page.mouse.move(from.x + from.width / 2, from.y + 20)
    await page.mouse.down()
    await page.mouse.move(from.x + from.width / 2 + 10, from.y + 24, { steps: 4 })
    await page.mouse.move(to.x + to.width / 2, to.y + 90, { steps: 12 })
    await page.mouse.move(to.x + to.width / 2, to.y + 96, { steps: 3 })
    await page.mouse.up()
  }
  await expect(column('In progress').getByRole('link', { name: title })).toBeVisible()
  await expect.poll(async () => (await itemByTitle(a, title)).status).toBe('in_progress')
})

test('checking off aisle items on the phone', async ({ page }) => {
  test.skip(!isPhone(page), 'the shopping list is checked off on the phone')
  const a = await api(page)
  await createFromTemplate(page, 'groceries')
  const list = page.getByRole('region', { name: 'Shopping list' })
  const progress = list.getByRole('progressbar', { name: 'Checked off' })
  await expect(progress).toHaveAttribute('aria-valuetext', '2 of 12')

  await list.getByRole('checkbox', { name: /^Bananas/ }).click()
  await expect(progress).toHaveAttribute('aria-valuetext', '3 of 12')
  await list.getByRole('checkbox', { name: /^Oat milk/ }).click()
  await expect(progress).toHaveAttribute('aria-valuetext', '4 of 12')
  await expect(list.getByRole('checkbox', { name: /^Bananas/ })).toHaveCount(0)

  // Checked items sink into the collapsed Done group.
  await list.getByRole('button', { name: /^Done/ }).click()
  await expect(list.getByRole('checkbox', { name: /^Bananas/ })).toHaveAttribute('aria-checked', 'true')
  await expect.poll(async () => (await itemByTitle(a, 'Bananas')).status).toBe('done')
  await expect.poll(async () => (await itemByTitle(a, 'Oat milk')).status).toBe('done')
  await expectNoPageScroll(page)
  await shot(page, 'layout-aisle-checked')

  // Unchecking puts it back in its aisle.
  await list.getByRole('checkbox', { name: /^Oat milk/ }).click()
  await expect(progress).toHaveAttribute('aria-valuetext', '3 of 12')
  await expect.poll(async () => (await itemByTitle(a, 'Oat milk')).status).toBe('open')
})

test('an invalid expression shows the error at its position', async ({ page }) => {
  await createFromTemplate(page, 'groceries')
  await openEditView(page)
  const d = drawer(page)
  await shot(page, 'drawer-builder')
  await d.getByRole('tab', { name: 'Expression' }).click()
  const editor = d.getByRole('textbox', { name: 'Filter expression' })
  await editor.click()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.type('"groceries" in tags && colour == "red"')
  const error = d.locator('[data-filter-error]')
  await expect(error).toBeVisible()
  await expect(error).toContainText(/at \d+/)
  const underline = d.locator('.cm-x-problem')
  await expect(underline).toHaveCount(1)
  await expect(underline).toHaveText('colour')
  await shot(page, 'drawer-expression-error')

  // Fixing it clears the error; the builder can show it again.
  await editor.click()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.type('"groceries" in tags && status != "archived"')
  await expect(d.getByText('Valid filter')).toBeVisible()
  await expect(d.locator('.cm-x-problem')).toHaveCount(0)
  await expect(d.getByRole('tab', { name: 'Builder' })).toBeEnabled()
  // The fixed filter equals the saved one, so the draft is clean and Discard closes without asking.
  await d.getByRole('button', { name: 'Discard' }).click()
  await expect(page.getByRole('alertdialog', { name: 'Discard unsaved changes?' })).toHaveCount(0)
  await expect(drawer(page)).toHaveCount(0)
})

test('saving a filter changes the count', async ({ page }) => {
  const a = await api(page)
  const slug = await createFromTemplate(page, 'groceries')
  await expect(page.getByText(/· 12 items|^12 items/).first()).toBeVisible()
  await openEditView(page)
  const d = drawer(page)
  await d.getByRole('tab', { name: 'Expression' }).click()
  await d.getByRole('textbox', { name: 'Filter expression' }).click()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.type('"groceries" in tags && labels.aisle == "dairy"')
  await expect(d.getByText('Valid filter')).toBeVisible()
  // Live count in the drawer and the page behind previews the draft.
  await expect(d.getByText(/^2\s*items$/)).toBeVisible()
  // (A modal sheet on phones hides the page from the accessibility tree, so rows are found by their item.)
  await expect(page.locator('[data-item-id]').filter({ hasText: 'Oat milk' })).toBeVisible()
  await expect(page.locator('[data-item-id]').filter({ hasText: 'Bananas' })).toHaveCount(0)

  // The builder shows the same filter as rows.
  await d.getByRole('tab', { name: 'Builder' }).click()
  await expect(d.locator('[data-condition]')).toHaveCount(2)
  await shot(page, 'drawer-builder-filter')
  await d.getByRole('heading', { name: 'Layout', exact: true }).scrollIntoViewIfNeeded()
  await shot(page, 'drawer-layout-options')

  await d.getByRole('button', { name: 'Save' }).click()
  await expect(drawer(page)).toHaveCount(0)
  await expect(page.getByText(/2 items/).first()).toBeVisible()
  const r = await a.req.get(`${a.base}/api/v1/views/${slug}`)
  expect(((await r.json()) as { filter: string }).filter).toBe('"groceries" in tags && labels.aisle == "dairy"')
})

/** dirtyDraft opens the editor on the current view and types a filter that differs from the saved one. */
async function dirtyDraft(page: Page, edited: string) {
  await openEditView(page)
  const d = drawer(page)
  await d.getByRole('tab', { name: 'Expression' }).click()
  await d.getByRole('textbox', { name: 'Filter expression' }).click()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.type(edited)
  await expect(d.getByText('Valid filter')).toBeVisible()
  return d
}

const discardDialog = (page: Page) => page.getByRole('alertdialog', { name: 'Discard unsaved changes?' })

async function savedFilter(page: Page, slug: string): Promise<string> {
  const a = await api(page)
  return ((await (await a.req.get(`${a.base}/api/v1/views/${slug}`)).json()) as { filter: string }).filter
}

const EDITED = '"groceries" in tags && labels.aisle == "dairy"'

test('navigating away asks before dropping a dirty draft and saves nothing', async ({ page }) => {
  const other = await createFromTemplate(page, 'trip')
  const slug = await createFromTemplate(page, 'groceries')
  const before = await savedFilter(page, slug)
  const otherBefore = await savedFilter(page, other)
  expect(before).not.toBe(EDITED)
  const confirm = discardDialog(page)

  // A clean draft closes without asking.
  await openEditView(page)
  await drawer(page).getByRole('button', { name: 'Discard' }).click()
  await expect(confirm).toHaveCount(0)
  await expect(drawer(page)).toHaveCount(0)

  const d = await dirtyDraft(page, EDITED)

  // Discard asks; Keep editing leaves the draft as it was.
  await d.getByRole('button', { name: 'Discard' }).click()
  await expect(confirm).toBeVisible()
  await confirm.getByRole('button', { name: 'Keep editing' }).click()
  await expect(confirm).toHaveCount(0)
  await expect(d).toBeVisible()

  // Navigating to another custom view asks too; Keep editing stays on this view.
  if (!isPhone(page)) {
    await page.getByRole('navigation', { name: 'Primary' }).getByRole('link', { name: /Trip/ }).first().click()
    await expect(confirm).toBeVisible()
    await confirm.getByRole('button', { name: 'Keep editing' }).click()
    await expect(page).toHaveURL(new RegExp(`/views/${slug}$`))
    await expect(d).toBeVisible()
  }

  // Back asks; Discard goes there and drops the draft.
  await page.goBack()
  await expect(confirm).toBeVisible()
  await expect(page).toHaveURL(new RegExp(`/views/${slug}$`))
  await confirm.getByRole('button', { name: 'Discard' }).click()
  await expect(page).not.toHaveURL(new RegExp(`/views/${slug}$`))
  await expect(drawer(page)).toHaveCount(0)

  // Forward is a real entry now: it returns to the first view with no editor and nothing saved.
  await page.goForward()
  await expect(page).toHaveURL(new RegExp(`/views/${slug}$`))
  await expect(drawer(page)).toHaveCount(0)
  expect(await savedFilter(page, slug)).toBe(before)
  expect(await savedFilter(page, other)).toBe(otherBefore)
})

test('a second Back while the dialog is open keeps the draft and the one dialog', async ({ page }) => {
  await createFromTemplate(page, 'trip')
  const slug = await createFromTemplate(page, 'groceries')
  const here = new RegExp(`/views/${slug}$`)
  const confirm = discardDialog(page)
  const d = await dirtyDraft(page, EDITED)

  await page.goBack()
  await expect(confirm).toBeVisible()
  await page.goBack()
  // Neither Back moved the page: it restores the entry and leaves the dialog alone.
  await expect(confirm).toHaveCount(1)
  await expect(page).toHaveURL(here)
  await page.waitForTimeout(300)
  await expect(page).toHaveURL(here)
  await expect(confirm).toHaveCount(1)

  await confirm.getByRole('button', { name: 'Keep editing' }).click()
  await expect(confirm).toHaveCount(0)
  await expect(page).toHaveURL(here)
  await expect(d).toBeVisible()
  // The draft is intact: closing still asks.
  await d.getByRole('button', { name: 'Discard' }).click()
  await expect(confirm).toBeVisible()
  await confirm.getByRole('button', { name: 'Keep editing' }).click()
  expect(await savedFilter(page, slug)).not.toBe(EDITED)
})

test('Close and Escape ask before dropping a dirty draft', async ({ page }) => {
  const slug = await createFromTemplate(page, 'groceries')
  const confirm = discardDialog(page)
  const d = await dirtyDraft(page, EDITED)

  await d.getByRole('button', { name: 'Close' }).click()
  await expect(confirm).toBeVisible()
  // Focus starts on the safe choice, so Enter keeps the draft.
  await expect(confirm.getByRole('button', { name: 'Keep editing' })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(confirm).toHaveCount(0)
  await expect(d).toBeVisible()

  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
  await page.keyboard.press('Escape')
  await expect(confirm).toBeVisible()
  await confirm.getByRole('button', { name: 'Keep editing' }).click()
  await expect(d).toBeVisible()

  await page.keyboard.press('Escape')
  await expect(confirm).toBeVisible()
  await confirm.getByRole('button', { name: 'Discard' }).click()
  await expect(drawer(page)).toHaveCount(0)
  expect(await savedFilter(page, slug)).not.toBe(EDITED)
})
