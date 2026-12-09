import { mkdirSync } from 'node:fs'
import path from 'node:path'
import type { Page } from '@playwright/test'
import { expect, expectAccessible, expectNoPageScroll, isPhone, signIn, test } from './fixtures'

// Screenshots are written only when ORBIT_SCREENSHOTS_DIR is set (docs/guides/trash.md).
const SHOTS = process.env.ORBIT_SCREENSHOTS_DIR
async function shot(page: Page, name: string) {
  if (!SHOTS || (page.viewportSize()?.width ?? 1280) < 360) return
  mkdirSync(SHOTS, { recursive: true })
  await page.waitForTimeout(450)
  await page.screenshot({ path: path.join(SHOTS, `${name}-${isPhone(page) ? 'phone' : 'desktop'}.png`) })
}

/** call sends a write through fetch inside the page: Playwright's page.request is rejected by the CSRF origin check. */
async function call(page: Page, method: string, url: string, body?: unknown) {
  return page.evaluate(
    async ([method, url, body]) => {
      const s = await (await fetch('/api/v1/session')).json()
      const res = await fetch('/api/v1' + url, {
        method: method as string,
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': s.csrf_token ?? '' },
        body: body ? JSON.stringify(body) : undefined,
      })
      const text = await res.text()
      return { status: res.status, json: text ? (JSON.parse(text) as Record<string, unknown>) : {} }
    },
    [method, url, body] as const,
  )
}

async function createItem(page: Page, title: string) {
  const r = await call(page, 'POST', '/items', { title })
  expect(r.status).toBe(201)
  return r.json.id as string
}

async function trashItem(page: Page, title: string) {
  const id = await createItem(page, title)
  expect((await call(page, 'DELETE', `/items/${id}`)).status).toBe(204)
  return id
}

const suffix = (page: Page) => (isPhone(page) ? 'phone' : 'desktop')

/** checks runs axe and the overflow check on the current page. */
async function checks(page: Page) {
  await expectAccessible(page)
  await expectNoPageScroll(page)
}

test.beforeEach(async ({ page }) => {
  await signIn(page)
  // Start every test from an empty trash.
  await call(page, 'DELETE', '/trash')
})

test('delete an item, then undo it from the toast', async ({ page }) => {
  const title = `Undo me ${suffix(page)}`
  await createItem(page, title)
  await page.goto('/anytime')
  const list = page.getByRole('region', { name: 'Items' })
  await list.getByRole('link', { name: title }).click()
  const panel = isPhone(page) ? page.getByRole('dialog') : page.getByRole('complementary', { name: /^Item details/ })
  await expect(panel.getByRole('textbox', { name: 'Title' })).toHaveValue(title)
  await panel.getByRole('button', { name: 'Item actions' }).click()
  await page.getByRole('menuitem', { name: 'Delete' }).click()

  const toast = page.locator('[data-sonner-toast]').filter({ hasText: 'Moved to trash' })
  await expect(toast).toBeVisible()
  await expect(list.getByRole('link', { name: title })).toHaveCount(0)
  await checks(page)
  await shot(page, 'trash-undo')
  await toast.getByRole('button', { name: 'Undo' }).click()
  await expect(list.getByRole('link', { name: title })).toBeVisible()
  expect((await call(page, 'GET', '/trash')).json.items).toEqual([])
})

test('delete an item, then restore it from the Trash', async ({ page }) => {
  const title = 'Call the dentist'
  await trashItem(page, 'Renew passport')
  await trashItem(page, 'Old grocery list')
  await createItem(page, title)
  await page.goto('/anytime')
  const list = page.getByRole('region', { name: 'Items' })
  await list.getByRole('link', { name: title }).click()
  const panel = isPhone(page) ? page.getByRole('dialog') : page.getByRole('complementary', { name: /^Item details/ })
  await panel.getByRole('button', { name: 'Item actions' }).click()
  await page.getByRole('menuitem', { name: 'Delete' }).click()
  await expect(page.locator('[data-sonner-toast]').filter({ hasText: 'Moved to trash' })).toBeVisible()

  // The sidebar entry on the desktop, the More menu on the phone.
  if (isPhone(page)) {
    await page.getByRole('link', { name: 'More' }).click()
    await page.getByRole('link', { name: /^Trash/ }).click()
  } else {
    await page.getByRole('navigation', { name: 'Primary' }).getByRole('link', { name: 'Trash' }).click()
  }
  await expect(page.getByRole('heading', { level: 1, name: 'Trash' })).toBeVisible()
  const row = page.getByRole('list', { name: 'Deleted items' }).getByRole('listitem').filter({ hasText: title })
  await expect(row).toContainText('Deleted today, gone in 30 days')
  await checks(page)
  // The screenshot shows the page without the Undo toast.
  if (SHOTS) await expect(page.locator('[data-sonner-toast]')).toHaveCount(0, { timeout: 15000 })
  await shot(page, 'trash')
  await page.getByRole('button', { name: `Restore ${title}` }).click()
  await expect(row).toHaveCount(0)
  await expect(row).toHaveCount(0)
  await page.goto('/anytime')
  await expect(page.getByRole('region', { name: 'Items' }).getByRole('link', { name: title })).toBeVisible()
})

test('open a trashed item: read-only, with a Restore banner', async ({ page }) => {
  const title = `Banner ${suffix(page)}`
  const id = await trashItem(page, title)
  await page.goto('/trash')
  await page.getByRole('button', { name: title, exact: false }).first().click()
  await expect(page).toHaveURL(new RegExp(`item=${id}`))
  const panel = isPhone(page) ? page.getByRole('dialog') : page.getByRole('complementary', { name: /^Item details/ })
  await expect(panel.getByText('This item is in the trash.')).toBeVisible()
  await checks(page)
  await shot(page, 'trash-banner')
  await panel.getByRole('button', { name: 'Restore' }).click()
  await expect(panel.getByText('This item is in the trash.')).toHaveCount(0)
  expect((await call(page, 'GET', `/items/${id}`)).json.trashed_at).toBeNull()
})

test('delete forever asks first and removes the item for good', async ({ page }) => {
  const title = `Gone for good ${suffix(page)}`
  const keep = `Keep in trash ${suffix(page)}`
  const id = await trashItem(page, title)
  await trashItem(page, keep)
  await page.goto('/trash')
  await page.getByRole('button', { name: `Delete forever ${title}` }).click()
  const dialog = page.getByRole('alertdialog', { name: 'Delete forever?' })
  await expect(dialog).toContainText(title)
  await checks(page)
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await expect(page.getByRole('list', { name: 'Deleted items' }).getByRole('listitem').filter({ hasText: title })).toBeVisible()

  await page.getByRole('button', { name: `Delete forever ${title}` }).click()
  await page.getByRole('alertdialog', { name: 'Delete forever?' }).getByRole('button', { name: 'Delete forever' }).click()
  await expect(page.getByRole('list', { name: 'Deleted items' }).getByRole('listitem').filter({ hasText: title })).toHaveCount(0)
  await expect(page.getByRole('list', { name: 'Deleted items' }).getByRole('listitem').filter({ hasText: keep })).toBeVisible()
  expect((await call(page, 'GET', `/items/${id}`)).status).toBe(404)
})

test('empty trash asks first and deletes everything in it', async ({ page }) => {
  await page.goto('/trash')
  await expect(page.getByText('The trash is empty.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Empty trash' })).toHaveCount(0)
  await checks(page)

  const a = await trashItem(page, `Empty A ${suffix(page)}`)
  await trashItem(page, `Empty B ${suffix(page)}`)
  await page.goto('/trash')
  await expect(page.getByRole('list', { name: 'Deleted items' }).getByRole('listitem').filter({ hasText: 'Empty A' })).toBeVisible()
  await page.getByRole('button', { name: 'Empty trash' }).click()
  const dialog = page.getByRole('alertdialog', { name: 'Empty the trash?' })
  await expect(dialog).toContainText('2 items')
  await checks(page)
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await expect(page.getByRole('list', { name: 'Deleted items' }).getByRole('listitem').filter({ hasText: 'Empty A' })).toBeVisible()

  await page.getByRole('button', { name: 'Empty trash' }).click()
  await page.getByRole('alertdialog', { name: 'Empty the trash?' }).getByRole('button', { name: 'Empty trash' }).click()
  await expect(page.getByText('The trash is empty.')).toBeVisible()
  expect((await call(page, 'GET', `/items/${a}`)).status).toBe(404)
})

test('a double click on Restore sends one request', async ({ page }) => {
  const title = `Double click ${suffix(page)}`
  await trashItem(page, title)
  await page.goto('/trash')
  const posts: string[] = []
  page.on('request', (r) => r.method() === 'POST' && r.url().endsWith('/restore') && posts.push(r.url()))
  await page.getByRole('button', { name: `Restore ${title}` }).dblclick()
  await expect(page.getByText('The trash is empty.')).toBeVisible()
  expect(posts).toHaveLength(1)
})

test('empty trash counts the whole trash, not the pages loaded', async ({ page }) => {
  const n = 53
  for (let i = 0; i < n; i++) await trashItem(page, `Bulk ${i} ${suffix(page)}`)
  await page.goto('/trash')
  await expect(page.getByRole('list', { name: 'Deleted items' }).getByRole('listitem')).toHaveCount(50)
  await page.getByRole('button', { name: 'Empty trash' }).click()
  const dialog = page.getByRole('alertdialog', { name: 'Empty the trash?' })
  await expect(dialog).toContainText(`${n} items`)
  await dialog.getByRole('button', { name: 'Empty trash' }).click()
  await expect(page.getByText('The trash is empty.')).toBeVisible()
  expect((await call(page, 'GET', '/trash')).json.total).toBe(0)
})

for (const width of [320, 390]) {
  test(`the Trash fits a ${width} px screen`, async ({ page }) => {
    await page.setViewportSize({ width, height: 700 })
    const title = `A rather long item title that has to wrap or truncate on a narrow screen ${width}`
    await trashItem(page, title)
    await page.goto('/trash')
    await expect(page.getByRole('heading', { level: 1, name: 'Trash' })).toBeVisible()
    await expect(page.getByRole('button', { name: `Restore ${title}` })).toBeVisible()
    await checks(page)
    await page.getByRole('button', { name: 'Empty trash' }).click()
    await expect(page.getByRole('alertdialog', { name: 'Empty the trash?' })).toBeVisible()
    await checks(page)
  })
}
