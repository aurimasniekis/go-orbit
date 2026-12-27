import type { Locator, Page } from '@playwright/test'
import { expect, expectAccessible, expectNoPageScroll, isPhone, pressMod, signIn, test } from './fixtures'
import { api, post } from './seed'

// Notes: items with no checkmark. Each project has its own demo server.

async function newView(page: Page, template: string) {
  if (isPhone(page)) {
    await page.goto('/views')
    await page.getByRole('button', { name: 'New view' }).click()
  } else {
    await page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: 'Add view or folder' }).click()
    await page.getByRole('menuitem', { name: 'New view' }).click()
  }
  const d = drawer(page)
  await d.locator(`[data-template="${template}"]`).click()
  await d.getByRole('button', { name: 'Create view' }).click()
  await expect(page).toHaveURL(/\/views\/[a-z0-9-]+$/)
  await expect(d).toHaveCount(0)
}

function drawer(page: Page): Locator {
  return page.locator('[data-view-editor], [role="dialog"]').filter({ has: page.getByRole('heading', { name: /^(New view|Edit view)$/ }) })
}

async function openComposer(page: Page) {
  if (isPhone(page)) await page.getByRole('button', { name: 'Capture anything…' }).click()
  else await page.keyboard.press('c')
  const dialog = page.getByRole('dialog', { name: 'New item' })
  await expect(dialog.locator('.cm-content')).toBeFocused()
  return dialog
}

const row = (page: Page, title: string) => page.locator('[data-item-id]').filter({ has: page.getByRole('link', { name: title }) })

async function checkPage(page: Page) {
  // Let toasts finish animating in before axe reads their colours.
  await page.waitForTimeout(600)
  await expectNoPageScroll(page)
  await expectAccessible(page)
}

test.beforeEach(async ({ page }) => {
  await signIn(page)
})

test('a link list: what is added there is a note, and it converts both ways', async ({ page }) => {
  await newView(page, 'notes')
  await expect(page.getByRole('heading', { level: 1, name: 'Notes & links' })).toBeVisible()

  const composer = await openComposer(page)
  await expect(composer.getByRole('radio', { name: 'Note' })).toBeChecked()
  await page.keyboard.type('Reading list')
  await checkPage(page)
  await pressMod(page, 'Enter')
  await expect(composer).toHaveCount(0)

  const note = row(page, 'Reading list')
  await expect(note.getByRole('img', { name: 'Note' })).toBeVisible()
  await expect(note.getByRole('checkbox')).toHaveCount(0)
  await checkPage(page)

  // The keyboard cannot complete it, and says why.
  if (!isPhone(page)) {
    await page.keyboard.press('j')
    await page.keyboard.press('x')
    await expect(page.getByText(/Notes have no done state/)).toBeVisible()
  }

  // Item panel: note → task → note.
  await page.getByRole('link', { name: 'Reading list' }).click()
  const panel = isPhone(page) ? page.getByRole('dialog') : page.getByRole('complementary', { name: /^Item details/ })
  await expect(panel.getByRole('radio', { name: 'Note' })).toBeChecked()
  await expect(panel.getByRole('checkbox', { name: /Reading list/ })).toHaveCount(0)
  await panel.getByRole('radio', { name: 'Task' }).click()
  await expect(panel.getByRole('checkbox', { name: 'Complete Reading list' })).toBeVisible()
  await panel.getByRole('radio', { name: 'Note' }).click()
  await expect(panel.getByRole('checkbox', { name: /Reading list/ })).toHaveCount(0)
})

test('the items already in a view can be turned into notes', async ({ page }) => {
  const a = await api(page)
  await post(a, '/items', { title: 'An article to keep', tags: ['links'] })
  await post(a, '/views', {
    name: 'Links', slug: 'links', icon: 'link', description: '', filter: '"links" in tags && status != "archived"',
    layout: 'list', group_by: '', sort: '', visible_fields: [], options: {}, position: 10, shared_with: [],
  })
  await page.goto('/views/links')
  await expect(row(page, 'An article to keep').getByRole('checkbox')).toBeVisible()

  if (isPhone(page)) {
    await page.getByRole('button', { name: 'View options' }).click()
    await page.getByRole('menuitem', { name: 'Edit view' }).click()
  } else {
    await page.getByRole('button', { name: 'Edit view' }).click()
  }
  const d = drawer(page)
  await d.getByRole('radio', { name: 'Notes', exact: true }).click()
  await d.getByRole('textbox', { name: 'Starting text' }).fill('#links')
  await d.getByRole('button', { name: 'Turn the 1 item here into notes' }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Turn into notes' }).click()
  await expect(d.getByText('Turned 1 item into a note.')).toBeVisible()
  await checkPage(page)
  await d.getByRole('button', { name: 'Save' }).click()
  await expect(d).toHaveCount(0)
  await expect(row(page, 'An article to keep').getByRole('img', { name: 'Note' })).toBeVisible()

  // The composer starts with the view's text, as a note.
  const composer = await openComposer(page)
  await expect(composer.locator('.cm-content')).toHaveText('#links ')
  await expect(composer.getByRole('radio', { name: 'Note' })).toBeChecked()
})
