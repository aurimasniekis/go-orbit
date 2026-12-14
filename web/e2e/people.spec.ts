import { mkdirSync } from 'node:fs'
import path from 'node:path'
import type { Page } from '@playwright/test'
import { expect, expectAccessible, expectNoPageScroll, isPhone, signIn, test } from './fixtures'

// Screenshots are written only when ORBIT_SCREENSHOTS_DIR is set.
const SHOTS = process.env.ORBIT_SCREENSHOTS_DIR
async function shot(page: Page, name: string) {
  if (!SHOTS) return
  mkdirSync(SHOTS, { recursive: true })
  await page.waitForTimeout(450) // let a sheet finish sliding in
  await page.screenshot({ path: path.join(SHOTS, `${isPhone(page) ? 'phone' : 'desktop'}-${name}.png`) })
}

/** createItem writes through fetch inside the page: Playwright's page.request is rejected by the CSRF origin check. */
async function createItem(page: Page, body: Record<string, unknown>) {
  return page.evaluate(async (body) => {
    const s = await (await fetch('/api/v1/session')).json()
    const res = await fetch('/api/v1/items', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': s.csrf_token ?? '' }, body: JSON.stringify(body) })
    return { status: res.status, id: ((await res.json()) as { id?: string }).id ?? '' }
  }, body)
}

// The server refuses loopback and private webhook targets (no allowance exists in
// the binary), so the receiver here is a public name that cannot be reached from the
// test machine: the delivery is created, then fails and retries. That is the failed
// path; the delivered path is covered by the Go acceptance tests.
const URL_PUBLIC = 'https://hooks.example.com/orbit'

test('bots: create one, see the secret once, preview, mention it, follow the delivery', async ({ page }) => {
  const phone = isPhone(page)
  const suffix = phone ? 'phone' : 'desktop'
  const handle = `e2e-bot-${suffix}`
  await signIn(page)

  await page.goto('/people')
  await expect(page.getByRole('heading', { level: 1, name: 'People & bots' })).toBeVisible()
  const humans = page.getByRole('list', { name: 'Humans' })
  await expect(humans).toContainText('@demo')
  await expect(page.getByRole('heading', { name: /^Bots/ })).toBeVisible()
  await expect(page.getByText('No bots yet.')).toBeVisible()
  await shot(page, 'people-empty')

  // New bot: live handle validation.
  await page.getByRole('button', { name: 'New bot' }).first().click()
  const sheet = page.getByRole('dialog', { name: 'New bot' })
  await expect(sheet).toBeVisible()
  const handleField = sheet.getByLabel('Handle')
  await handleField.fill('Bad handle!')
  await expect(sheet.getByText('Use lower-case letters, digits and _ . - only')).toBeVisible()
  await handleField.fill('me')
  await expect(sheet.getByText('“me” is reserved')).toBeVisible()
  await handleField.fill('@demo')
  await expect(sheet.getByText('@demo is already taken')).toBeVisible()
  await handleField.fill(`@${handle.toUpperCase()}`)
  await expect(sheet.getByText(/is already taken|reserved|Use /)).toHaveCount(0)

  await sheet.getByLabel('Display name').fill(`Home bot ${suffix}`)
  await sheet.getByLabel('Webhook URL').fill(URL_PUBLIC)

  // Filter validation shows the error at its position, then a valid verdict.
  const when = sheet.getByLabel('Only when (optional)')
  await when.fill('status ==')
  await expect(sheet.getByRole('alert').filter({ hasText: /character \d+/ })).toBeVisible()
  await when.fill('status != "done"')
  await expect(sheet.getByText('Valid filter')).toBeVisible()

  // Headers: write-only.
  await sheet.getByRole('button', { name: 'Add header' }).click()
  await sheet.getByLabel('Header 1 name').fill('X-Api-Key')
  await sheet.getByLabel('Header 1 value').fill('hunter2-never-shown')
  await sheet.getByRole('radiogroup', { name: 'Colour', exact: true }).getByRole('radio', { name: 'Green' }).click()
  await sheet.getByRole('radio', { name: 'bot', exact: true }).click()

  await sheet.getByRole('button', { name: 'Create bot' }).click()

  // The secret is shown once, with the snippets filled in.
  // The sheet now carries the new bot's name.
  const created = page.getByRole('dialog', { name: `@${handle}` })
  const secretPanel = created.getByRole('region', { name: 'Signing secret' })
  await expect(secretPanel).toBeVisible()
  const secret = ((await secretPanel.getByLabel('Signing secret value').textContent()) ?? '').trim()
  expect(secret).toMatch(/^whsec_/)
  await expect(secretPanel.locator('[role=tabpanel]:visible pre')).toContainText(`handler("${secret}")`)
  await secretPanel.getByRole('tab', { name: 'Node' }).click()
  await expect(secretPanel.locator('[role=tabpanel]:visible pre')).toContainText(`const SECRET = "${secret}"`)
  await secretPanel.scrollIntoViewIfNeeded()
  await created.evaluate((el) => el.querySelector('[class*="overflow-y-auto"]')?.scrollTo(0, 0))
  await shot(page, 'bot-created-secret')
  await expectAccessible(page)
  // Nothing secret reaches storage or the URL.
  const leaked = await page.evaluate((s) => [JSON.stringify(localStorage), JSON.stringify(sessionStorage), location.href].some((v) => v.includes(s) || v.includes('hunter2')), secret)
  expect(leaked).toBe(false)

  // Close the sheet: the secret is gone, the header shows as set and its value is not in the page.
  await page.keyboard.press('Escape')
  await expect(created).toBeHidden()
  const row = humans.page().getByRole('list', { name: 'Bots' }).getByRole('listitem').filter({ hasText: `@${handle}` })
  await expect(row).toContainText(new URL(URL_PUBLIC).host)
  await expect(row).toContainText('0 mentions')
  await shot(page, 'people')
  await expectNoPageScroll(page)
  await expectAccessible(page)

  await row.getByRole('button', { name: new RegExp(`@${handle}`) }).click()
  const detail = page.getByRole('dialog', { name: `@${handle}` })
  await expect(detail).toBeVisible()
  await expect(detail.getByRole('region', { name: 'Signing secret' })).toHaveCount(0)
  await expect(detail.getByRole('list', { name: 'Saved headers' })).toContainText('X-Api-Key')
  await expect(detail.getByRole('list', { name: 'Saved headers' })).toContainText('set')
  await expect(detail.getByText('hunter2-never-shown')).toHaveCount(0)
  await expect(detail.getByLabel('Only when (optional)')).toHaveValue('status != "done"')

  // Preview the exact payload and headers.
  await detail.getByRole('button', { name: 'Preview payload' }).click()
  await expect(detail.locator('pre').filter({ hasText: 'Orbit-Event: orbit.item.mentioned.v1' })).toBeVisible()
  await expect(detail.locator('pre').filter({ hasText: 'X-Api-Key: [secret]' })).toBeVisible()
  await expect(detail.locator('pre').filter({ hasText: '"person"' })).toBeVisible()

  // Send test: reports a result inline (here: the receiver cannot be reached).
  await detail.getByRole('button', { name: 'Send test' }).click()
  await expect(detail.getByTestId('test-result')).toContainText(/ms/, { timeout: 20_000 })

  // Rotate: confirm, then the new secret is shown once with the 24 h note.
  await detail.getByRole('button', { name: 'Rotate secret' }).click()
  const confirm = page.getByRole('alertdialog')
  await expect(confirm).toContainText('keeps working for 24 hours')
  await confirm.getByRole('button', { name: 'Rotate secret' }).click()
  const rotated = detail.getByRole('region', { name: 'Signing secret' })
  await expect(rotated).toContainText('keeps working for 24 hours')
  const secret2 = ((await rotated.getByLabel('Signing secret value').textContent()) ?? '').trim()
  expect(secret2).toMatch(/^whsec_/)
  expect(secret2).not.toBe(secret)
  await page.keyboard.press('Escape')
  await expect(detail).toBeHidden()

  // Mention the bot in a new item: a delivery is queued.
  const made = await createItem(page, { title: `Turn off the lights @${handle}`, mentions: [handle] })
  expect(made.status).toBe(201)

  await page.goto('/webhooks')
  await expect(page.getByRole('heading', { level: 1, name: 'Webhooks' })).toBeVisible()
  const table = phone ? page.getByRole('list', { name: /Webhook deliveries/ }) : page.getByRole('table', { name: /Webhook deliveries/ })
  const drow = (phone ? table.getByRole('listitem') : table.getByRole('row')).filter({ hasText: `@${handle}` }).first()
  await expect(drow).toBeVisible()
  await expect(drow).toContainText('Turn off the lights')
  await expect(drow.getByRole('link', { name: /Turn off the lights/ })).toHaveAttribute('href', `/today?item=${made.id}`)
  await expectNoPageScroll(page)
  await shot(page, 'deliveries')
  await expectAccessible(page)

  // Filters: dead has none; the bot select narrows.
  await page.getByRole('button', { name: 'Dead' }).click()
  await expect(page.getByText('No deliveries match.')).toBeVisible()
  await page.getByRole('button', { name: 'Clear filters' }).click()
  await expect(drow).toBeVisible()
  await page.getByRole('combobox', { name: 'Bot' }).click()
  await page.getByRole('option', { name: `@${handle}` }).click()
  await expect(page).toHaveURL(new RegExp(`person=${handle}`))
  await expect(drow).toBeVisible()

  // Detail sheet.
  await drow.getByRole('button', { name: /open delivery/i }).click()
  const dsheet = page.getByRole('dialog', { name: 'Delivery' })
  await expect(dsheet).toBeVisible()
  await expect(dsheet).toContainText('orbit.item.mentioned.v1')
  // The worker polls every 5 s; the sheet refetches while the delivery waits.
  await expect(dsheet.getByRole('list', { name: 'Attempt timeline, newest first' })).toBeVisible({ timeout: 30_000 })
  await expect(dsheet.locator('pre').filter({ hasText: 'Content-Type: application/json' })).toBeVisible()
  await expect(dsheet.locator('pre').filter({ hasText: 'Orbit-Signature' })).toHaveCount(0)
  await expect(dsheet.locator('pre').filter({ hasText: `"handle": "${handle}"` })).toBeVisible()
  await expect(dsheet.getByRole('button', { name: 'Redeliver' })).toBeEnabled()
  await shot(page, 'delivery-detail')
  await expectAccessible(page)

  // Redeliver queues a new delivery with the same event id.
  await dsheet.getByRole('button', { name: 'Redeliver' }).click()
  await expect(dsheet.getByText('Redelivery of')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(dsheet).toBeHidden()

  // A disabled bot cannot be redelivered to, and says why.
  await page.goto('/people')
  await page.getByRole('switch', { name: `@${handle} enabled` }).click()
  await expect(page.getByRole('switch', { name: `@${handle} enabled` })).not.toBeChecked()
  await page.goto('/webhooks')
  await page.getByRole('combobox', { name: 'Bot' }).click()
  await page.getByRole('option', { name: `@${handle}` }).click()
  await page.getByRole('button', { name: /open delivery/i }).first().click()
  await expect(page.getByRole('button', { name: 'Redeliver' })).toBeDisabled()
  await expect(page.getByText(`@${handle} is disabled`)).toBeVisible()
  await page.keyboard.press('Escape')

  // Delete the bot with confirmation.
  await page.goto('/people')
  await page.getByRole('button', { name: new RegExp(`@${handle}`) }).first().click()
  await page.getByRole('button', { name: 'Delete bot' }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Delete bot' }).click()
  await expect(page.getByRole('list', { name: 'Bots' })).toHaveCount(0)
})
