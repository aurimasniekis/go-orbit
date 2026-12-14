import { mkdirSync } from 'node:fs'
import path from 'node:path'
import type { Page } from '@playwright/test'
import { expect, isPhone, pressMod, signIn, test } from './fixtures'

/**
 * tour walks every route and the major states on the demo's sample data
 * (`orbit demo --seed rich`) and saves a screenshot of each: 1440×900 on the desktop project, 390×844 on the phone project, and
 * 820×1180 (tablet: rail sidebar, overlay inspector) for a list, a board and
 * the inspector. It only runs when ORBIT_SCREENSHOTS_DIR is set; the other
 * specs check behaviour, this one is for looking at.
 */
const SHOTS = process.env.ORBIT_SCREENSHOTS_DIR

test.skip(!SHOTS, 'screenshots only (set ORBIT_SCREENSHOTS_DIR)')
test.use({ demoSeed: 'rich' })
test.setTimeout(240_000)

let prefix = ''

async function shot(page: Page, name: string) {
  mkdirSync(SHOTS!, { recursive: true })
  await page.waitForLoadState('networkidle').catch(() => {})
  await page.waitForTimeout(450) // sheets and toasts settle
  await page.screenshot({ path: path.join(SHOTS!, `${prefix}-${name}.png`) })
}

async function heading(page: Page, name: string | RegExp) {
  await expect(page.getByRole('heading', { level: 1, name })).toBeVisible()
}

/** openNewView opens the view editor's template picker. */
async function openNewView(page: Page) {
  if (isPhone(page)) {
    await page.goto('/views')
    await page.getByRole('button', { name: 'New view' }).click()
  } else {
    const nav = page.getByRole('navigation', { name: 'Primary' })
    await nav.getByRole('button', { name: 'Add view or folder' }).click()
    await page.getByRole('menuitem', { name: 'New view' }).click()
  }
  await expect(page.getByRole('heading', { name: 'New view' })).toBeVisible()
}

async function openItem(page: Page, title: string) {
  await page.getByRole('link', { name: title, exact: true }).first().click()
  await expect(page).toHaveURL(/[?&]item=itm_/)
  await expect(page.getByRole('heading', { name: title }).or(page.getByRole('textbox', { name: 'Title' })).first()).toBeVisible()
}

test('tour: every route and the major states', async ({ page }) => {
  const phone = isPhone(page)
  if (phone) await page.setViewportSize({ width: 390, height: 844 })
  else await page.setViewportSize({ width: 1440, height: 900 })
  prefix = phone ? 'phone' : 'desktop'

  await page.goto('/sign-in')
  await expect(page.getByLabel('Username')).toBeVisible()
  await shot(page, '01-sign-in')
  await signIn(page)

  // Smart views.
  await page.goto('/today')
  await heading(page, 'Today')
  await shot(page, '02-today')
  await page.goto('/inbox')
  await heading(page, 'Inbox')
  await shot(page, '03-inbox')
  await page.goto('/upcoming')
  await heading(page, 'Upcoming')
  await shot(page, '04-upcoming')
  await page.goto('/anytime')
  await heading(page, 'Anytime')
  await shot(page, '05-anytime')

  // Item: inspector, menu, snooze, reminder.
  await page.goto('/today')
  await openItem(page, 'Return library books')
  await shot(page, '06-inspector')
  await page.goBack()
  await page.getByRole('button', { name: 'More actions for Return library books' }).click()
  await shot(page, '07-item-menu')
  await page.getByRole('menuitem', { name: 'Snooze…' }).click()
  await expect(page.getByRole('dialog', { name: /^Snooze (item|reminder)$/ })).toBeVisible()
  await shot(page, '08-snooze')
  await page.keyboard.press('Escape')

  // Composer and palette.
  if (phone) await page.getByRole('button', { name: 'Capture anything…' }).click()
  else await page.keyboard.press('c')
  const editor = page.locator('[data-composer] .cm-content, [role="dialog"][aria-label="New item"] .cm-content, [role="dialog"] .cm-content').first()
  await expect(editor).toBeVisible()
  await editor.click()
  await page.keyboard.type('Buy stamps tomorrow 10am #errands')
  await shot(page, '09-composer')
  await page.keyboard.press('Escape')
  if (phone) {
    await page.evaluate(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', code: 'KeyK', metaKey: true, bubbles: true })))
  } else {
    await pressMod(page, 'k')
  }
  await expect(page.getByRole('dialog', { name: 'Command palette' })).toBeVisible()
  await shot(page, '10-palette')
  await page.keyboard.press('Escape')

  // Search: results with highlights, then nothing found.
  await page.goto('/search?q=tokyo')
  await expect(page.locator('[data-item-id]').first()).toBeVisible()
  await shot(page, '11-search')
  await page.goto('/search?q=zebra%20crossing')
  await shot(page, '12-search-empty')

  // Views: the index and each layout of the sample views.
  await page.goto('/views')
  await heading(page, 'Views')
  await shot(page, '13-views')
  await page.goto('/upcoming')
  await heading(page, 'Upcoming')
  if (phone) {
    // Scrolled: the large title collapses into the compact bar.
    await page.mouse.wheel(0, 700)
    await expect(page.locator('[data-compact-title][data-shown]')).toBeVisible()
    await shot(page, '14-list-scrolled')
  }
  for (const [slug, title, name] of [
    ['groceries', 'Groceries', '15-view-aisle'],
    ['tokyo-trip', 'Tokyo trip', '16-view-timeline'],
    ['moodboard', 'Moodboard', '17-view-gallery'],
    ['priorities', 'Priorities', '18-view-board'],
    ['everything', 'Everything', '19-view-table'],
  ] as const) {
    await page.goto(`/views/${slug}`)
    await heading(page, title)
    await shot(page, name)
  }
  await openNewView(page)
  await shot(page, '20-view-new')
  await page.keyboard.press('Escape')
  await page.goto('/views/priorities')
  if (phone) {
    await page.getByRole('button', { name: 'View options' }).click()
    await page.getByRole('menuitem', { name: 'Edit view' }).click()
  } else {
    await page.getByRole('button', { name: 'Edit view' }).click()
  }
  await expect(page.getByRole('heading', { name: 'Edit view' })).toBeVisible()
  await shot(page, '21-view-editor')
  await page.keyboard.press('Escape')

  // Phone-only hub.
  if (phone) {
    await page.goto('/more')
    await heading(page, 'More')
    await shot(page, '22-more')
  }

  // People, Pulse, MCP, webhooks.
  await page.goto('/people')
  await heading(page, 'People & bots')
  await shot(page, '23-people')
  await page.goto('/pulse')
  await heading(page, 'Pulse')
  await shot(page, '24-pulse')
  await page.goto('/pulse?rule=new&template=review')
  await expect(page.getByRole('dialog')).toBeVisible()
  await shot(page, '25-pulse-rule')
  await page.goto('/mcp')
  await expect(page.getByRole('region', { name: 'Agent inbox', exact: true })).toBeVisible()
  await shot(page, '26-mcp')
  await page.getByRole('region', { name: 'Agent inbox', exact: true }).scrollIntoViewIfNeeded()
  await shot(page, '27-mcp-agent-inbox')
  await page.goto('/webhooks')
  await heading(page, 'Webhooks')
  await shot(page, '28-webhooks')

  // Settings.
  if (phone) {
    await page.goto('/settings')
    await heading(page, 'Settings')
    await shot(page, '29-settings')
  }
  for (const [p, h, name] of [
    ['profile', 'Profile', '30-settings-profile'],
    ['security', 'Security', '31-settings-security'],
    ['tokens', 'API tokens', '32-settings-tokens'],
    ['users', 'Users', '33-settings-users'],
    ['notifications', 'Notifications', '34-settings-notifications'],
    ['calendar', /^Calendar/, '35-settings-calendar'],
    ['labels', 'Labels & fields', '36-settings-labels'],
  ] as const) {
    await page.goto(`/settings/${p}`)
    await heading(page, h)
    await shot(page, name)
  }
  // The field editor on a choice field.
  await page.getByRole('button', { name: /^Urgency, Choice/ }).click()
  await expect(page.getByRole('dialog', { name: 'Urgency' })).toBeVisible()
  await shot(page, '37-label-editor')

  // Tablet: rail sidebar, overlay inspector.
  if (!phone) {
    prefix = 'tablet'
    await page.setViewportSize({ width: 820, height: 1180 })
    await page.goto('/today')
    await heading(page, 'Today')
    await shot(page, '02-today')
    await page.goto('/views/priorities')
    await heading(page, 'Priorities')
    await shot(page, '18-view-board')
    await page.goto('/today')
    await openItem(page, 'Return library books')
    await shot(page, '06-inspector')
  }
})
