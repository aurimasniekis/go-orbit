import { mkdirSync } from 'node:fs'
import path from 'node:path'
import type { Page } from '@playwright/test'
import { expect, expectAccessible, expectNoPageScroll, isPhone, signIn, test } from './fixtures'

// Screenshots are written only when ORBIT_SCREENSHOTS_DIR is set.
const SHOTS = process.env.ORBIT_SCREENSHOTS_DIR
async function shot(page: Page, name: string, fullPage = false) {
  if (!SHOTS) return
  mkdirSync(SHOTS, { recursive: true })
  await page.screenshot({ path: path.join(SHOTS, `${isPhone(page) ? 'phone' : 'desktop'}-${name}.png`), fullPage })
}

/**
 * seedAssistantActivity creates a token and lets it capture an item through the
 * MCP endpoint, so the activity list has rows. Writes go through fetch inside
 * the page: Playwright's page.request is rejected by the CSRF origin check.
 */
async function seedAssistantActivity(page: Page, name: string, text = 'Pick up the dry cleaning') {
  return page.evaluate(async ({ name, text }) => {
    const s = await (await fetch('/api/v1/session')).json()
    const res = await fetch('/api/v1/tokens', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': s.csrf_token ?? '' },
      body: JSON.stringify({ name, grants: ['items.read', 'items.write'] }),
    })
    const tok = (await res.json()).token as string
    const call = await fetch('/api/v1/mcp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', Authorization: `Bearer ${tok}` },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'capture', arguments: { body: { text } } } }),
    })
    return { created: res.status, called: call.status }
  }, { name, text })
}

test('connect an assistant: create a token, see it in the snippets, revoke it', async ({ page }) => {
  const phone = isPhone(page)
  const suffix = phone ? 'phone' : 'desktop'
  await signIn(page)
  const seeded = await seedAssistantActivity(page, `seed-${suffix}`)
  expect(seeded).toEqual({ created: 201, called: 200 })

  await page.goto('/mcp')
  await expect(page.getByRole('heading', { level: 1, name: 'MCP' })).toBeVisible()
  await expect(page.getByLabel('Server URL', { exact: true })).toHaveText(`${new URL(page.url()).origin}/api/v1/mcp`)

  // Snippets start with a placeholder.
  const code = page.locator('[role=tabpanel]:visible pre')
  await expect(code).toContainText('claude mcp add --transport http orbit')
  await expect(code).toContainText('<your-token>')

  // Create a token with the "Full access" preset.
  await page.getByRole('button', { name: 'Create token for an assistant' }).click()
  const dialog = page.getByRole('dialog', { name: 'Create a token for an assistant' })
  await expect(dialog).toBeVisible()
  await dialog.getByLabel('Name').fill(`e2e-${suffix}`)
  await expect(dialog.getByRole('radio', { name: /Full access/ })).toBeChecked()
  await shot(page, 'mcp-create')
  await dialog.getByRole('button', { name: 'Create token' }).click()
  await expect(dialog).toBeHidden()

  // The token is shown once and filled into every snippet.
  await expect(page.getByText(`Token “e2e-${suffix}” created.`)).toBeVisible()
  const token = (await page.getByLabel('New token').textContent()) ?? ''
  expect(token).toMatch(/^orb_/)
  await expect(code).toContainText(`Authorization: Bearer ${token}`)
  await expect(code).not.toContainText('<your-token>')
  await page.getByRole('tab', { name: 'JSON config' }).click()
  await expect(code).toContainText(`"Authorization": "Bearer ${token}"`)
  await page.getByRole('tab', { name: 'stdio' }).click()
  await expect(code).toContainText(`ORBIT_TOKEN=${token}`)
  await expect(code).toContainText('orbit mcp stdio')
  await page.getByRole('tab', { name: 'Claude Code' }).click()

  // It is listed with its grants.
  const list = page.getByRole('list', { name: 'Connected assistants' })
  const row = list.getByRole('listitem').filter({ hasText: `e2e-${suffix}` })
  await expect(row).toBeVisible()
  await expect(row.getByText('items.write')).toBeVisible()

  // Activity shows what the seeded assistant did, with a link to the item.
  const activity = page.getByRole('list', { name: 'Assistant activity' })
  await expect(activity).toContainText('capture')
  await expect(activity.getByRole('link', { name: /Open item itm_/ }).first()).toBeVisible()

  // Tools: grouped, searchable.
  const tools = page.getByRole('heading', { name: 'Tools', level: 2 })
  await tools.scrollIntoViewIfNeeded()
  await page.getByRole('button', { name: /^Read\s*\d+/ }).click() // groups start collapsed
  await expect(page.getByRole('list', { name: 'Read tools' })).toContainText('find_items')
  await page.getByRole('searchbox', { name: 'Search tools' }).fill('delete item')
  await expect(page.getByRole('list', { name: 'Destructive tools' })).toContainText('delete_item')
  await expect(page.getByRole('list', { name: 'Read tools' })).toHaveCount(0)
  await page.getByRole('searchbox', { name: 'Search tools' }).fill('zzzz')
  await expect(page.getByText('No tools match “zzzz”.')).toBeVisible()
  await page.getByRole('searchbox', { name: 'Search tools' }).fill('')
  await expect(page.getByRole('list', { name: 'Read tools' })).toHaveCount(1) // still open after clearing the search
  await page.getByRole('button', { name: /^Read\s*\d+/ }).click() // collapse
  await expect(page.getByRole('list', { name: 'Read tools' })).toHaveCount(0)

  await page.evaluate(() => window.scrollTo(0, 0))
  await shot(page, 'mcp')
  await shot(page, 'mcp-full', true)
  await expectNoPageScroll(page)
  await expectAccessible(page)

  // Revoke with confirmation.
  await row.getByRole('button', { name: `Revoke token e2e-${suffix}` }).click()
  const confirm = page.getByRole('alertdialog')
  await expect(confirm).toContainText(`Revoke “e2e-${suffix}”?`)
  await confirm.getByRole('button', { name: 'Revoke token' }).click()
  await expect(row).toHaveCount(0)

  // An activity row opens the item on Today.
  await activity.getByRole('link', { name: /Open item itm_/ }).first().click()
  await expect(page).toHaveURL(/\/today\?item=itm_/)
})

test('agent inbox: what the assistant captured, approve it, open it in the inspector', async ({ page }) => {
  // Its own title: the other tests in this file capture on the same server.
  const TITLE = 'Collect the parcel from the post office'
  await signIn(page)
  expect(await seedAssistantActivity(page, 'inbox-seed', TITLE)).toEqual({ created: 201, called: 200 })
  await page.goto('/mcp')
  const section = page.getByRole('region', { name: 'Agent inbox', exact: true })
  await expect(page.getByRole('tab', { name: /^Inbox/ })).toHaveAttribute('aria-selected', 'true')
  const row = section.locator('[data-item-id]').filter({ hasText: TITLE }).first()
  await expect(row).toBeVisible()
  await shot(page, 'mcp-agent-inbox')
  await expectAccessible(page)
  await expectNoPageScroll(page)

  // The title opens the inspector right here.
  await row.getByRole('link', { name: TITLE }).click()
  await expect(page).toHaveURL(/\/mcp\?item=itm_/)
  const panel = isPhone(page) ? page.getByRole('dialog') : page.getByRole('complementary', { name: /^Item details/ })
  await expect(panel.getByRole('textbox', { name: 'Title' })).toHaveValue(TITLE)
  await page.goBack()
  await expect(panel).toHaveCount(0)

  // Approve moves it to Processed.
  await row.getByRole('button', { name: `Approve ${TITLE}` }).click()
  await expect(section.locator('[data-item-id]').filter({ hasText: TITLE })).toHaveCount(0)
  // Approving what is left (captures by the other tests) empties the Inbox tab.
  const approve = section.getByRole('button', { name: /^Approve / })
  while ((await approve.count()) > 0) {
    const n = await approve.count()
    await approve.first().click()
    await expect(approve).toHaveCount(n - 1)
  }
  await expect(section.getByText('Nothing waiting.')).toBeVisible()
  await page.getByRole('tab', { name: 'Processed' }).click()
  await expect(section.locator('[data-item-id]').filter({ hasText: TITLE }).first()).toBeVisible()
})
