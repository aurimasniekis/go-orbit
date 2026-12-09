import { mkdirSync } from 'node:fs'
import path from 'node:path'
import type { Locator, Page } from '@playwright/test'
import { expect, expectAccessible, expectNoPageScroll, isPhone, pressMod, signIn, test } from './fixtures'

// Screenshots are written only when ORBIT_SCREENSHOTS_DIR is set.
const SHOTS = process.env.ORBIT_SCREENSHOTS_DIR
async function shot(page: Page, name: string) {
  if (!SHOTS) return
  mkdirSync(SHOTS, { recursive: true })
  await page.waitForTimeout(450) // let a sheet finish sliding in
  await page.screenshot({ path: path.join(SHOTS, `${isPhone(page) ? 'phone' : 'desktop'}-${name}.png`) })
}

/**
 * clearRules deletes every rule through fetch inside the page (Playwright's
 * page.request is refused by the CSRF origin check), so the spec starts from
 * the empty state whichever project ran before it on the same server.
 */
async function clearRules(page: Page) {
  await page.evaluate(async () => {
    const s = await (await fetch('/api/v1/session')).json()
    const list = (await (await fetch('/api/v1/pulse/rules')).json()) as { items: { id: string }[] }
    for (const r of list.items) await fetch(`/api/v1/pulse/rules/${r.id}`, { method: 'DELETE', headers: { 'X-CSRF-Token': s.csrf_token ?? '', 'If-Match': '*' } })
  })
}

/** typeInEditor appends text to a CodeMirror expression editor. */
async function typeInEditor(editor: Locator, text: string) {
  await editor.click()
  await editor.press('End')
  await editor.pressSequentially(text)
}

const PASTED = {
  subject: 'evt.github.pr.review_requested',
  id: 'gh-42',
  type: 'github.pr.review_requested.v1',
  source: 'github-bridge',
  time: '2026-11-15T09:00:00Z',
  payload: { requested_reviewer: 'me', repository: 'Acme/Rocket', pull_request: { title: 'Bump deps', html_url: 'https://github.com/acme/rocket/pull/42' } },
}

test('pulse: status, a rule from a template, positioned errors, dry run, toggle, delete', async ({ page }) => {
  const phone = isPhone(page)
  await signIn(page)
  await page.goto('/pulse')
  await clearRules(page)
  await page.reload()

  // Status: demo mode has Pulse off; the explainer says how to connect, and the page still works.
  await expect(page.getByRole('heading', { level: 1, name: 'Pulse' })).toBeVisible()
  await expect(page.getByTestId('pulse-state')).toHaveText(/Disabled|Not connected/)
  await expect(page.getByText(/Rules can still be written and tried with a dry run/)).toBeVisible()
  await expect(page.locator('pre').filter({ hasText: 'creds_file:' })).toBeVisible()
  await expect(page.getByRole('list', { name: 'Grants the Pulse client needs' })).toContainText('evt.orbit.>')

  // Empty rules and an empty event stream.
  await expect(page.getByText('No rules yet.')).toBeVisible()
  await expect(page.getByText('No events yet.')).toBeVisible()
  await expectNoPageScroll(page)
  await shot(page, 'pulse-empty')
  await expectAccessible(page)

  // Start from the GitHub template: the sample event runs live in the dry run.
  await page.getByRole('list', { name: 'Starter templates' }).getByRole('button', { name: /GitHub review requested/ }).click()
  await expect(page).toHaveURL(/rule=new&template=review|template=review.*rule=new/)
  const sheet = page.getByRole('dialog', { name: 'New rule' })
  await expect(sheet).toBeVisible()
  await expect(sheet.getByLabel('Name')).toHaveValue('Review requests')
  await expect(sheet.getByLabel('Subject filter')).toHaveValue('evt.github.pr.>')
  const labels = sheet.getByRole('list', { name: 'Labels' })
  await expect(labels.getByRole('combobox', { name: 'Label 1 key' })).toHaveValue('source')
  await expect(labels.getByRole('combobox', { name: 'Label 2 key' })).toHaveValue('repo')

  const openDry = async () => {
    if (phone) await sheet.getByRole('tab', { name: /Dry run/ }).click()
  }
  const openRule = async () => {
    if (phone) await sheet.getByRole('tab', { name: 'Rule' }).click()
  }
  await openDry()
  const result = sheet.getByTestId('dry-run-result')
  await expect(result).toContainText('Would create an item')
  await expect(result.getByRole('region', { name: 'Computed fields' })).toContainText('"Review: Fix login"')
  await expect(result.getByRole('region', { name: 'Computed fields' })).toContainText('"repo": "owner-repo"')
  await expect(sheet.getByTestId('item-preview')).toContainText('Review: Fix login')
  await expect(sheet.getByTestId('item-preview')).toContainText('#review')
  await expect(sheet.getByTestId('item-preview')).toContainText('Pulse')

  // Subject validation is immediate.
  await openRule()
  const subject = sheet.getByLabel('Subject filter')
  await subject.fill('evt.orbit.>')
  await expect(sheet.getByText('Rules cannot listen to evt.orbit.>: Orbit does not consume its own events')).toBeVisible()
  await subject.fill('evt.github.pr.>')

  // Break the title expression: the server's position lands on the title editor, at the right character.
  const title = sheet.locator('[data-field="title"] .cm-content')
  await typeInEditor(title, ' +')
  const titleError = sheet.locator('[data-field="title"]').getByTestId('expr-error')
  await expect(titleError).toBeVisible()
  await expect(titleError).toContainText(/at character \d+/)
  await expect(sheet.locator('[data-field="title"] .cm-expr-error, [data-field="title"] .cm-expr-error-end')).toHaveCount(1)
  // A broken label value is marked on its own row, not on the whole map.
  const repoValue = labels.getByRole('textbox', { name: 'Label 2 value' })
  await typeInEditor(repoValue, '(')
  await expect(labels.locator('[data-label-row="2"]').getByTestId('expr-error')).toBeVisible()
  await expect(labels.locator('[data-label-row="1"]').getByTestId('expr-error')).toHaveCount(0)
  await sheet.locator('[data-field="title"]').scrollIntoViewIfNeeded()
  await shot(page, 'pulse-expression-error')
  await expectAccessible(page)
  await repoValue.press('Backspace')
  await title.press('Backspace')
  await title.press('Backspace')
  await expect(titleError).toHaveCount(0)

  // Paste an event: invalid JSON is caught with its position, then a valid one runs.
  await openDry()
  const json = sheet.getByLabel('Event JSON')
  await json.fill('{"subject": "evt.github.pr.review_requested", "payload": {,}}')
  await expect(sheet.getByTestId('event-error')).toContainText('not valid JSON')
  await json.fill(JSON.stringify(PASTED, null, 2))
  await expect(result.getByRole('region', { name: 'Computed fields' })).toContainText('"Review: Bump deps"')
  await expect(result.getByRole('region', { name: 'Computed fields' })).toContainText('"repo": "acme-rocket"')
  await expect(sheet.getByTestId('item-preview')).toContainText('Review: Bump deps')
  await result.getByRole('button', { name: 'Raw result' }).click()
  await expect(result.locator('pre').filter({ hasText: '"outcome": "would_create"' })).toBeVisible()
  await result.getByRole('button', { name: 'Raw result' }).click()
  // when false → skipped.
  await json.fill(JSON.stringify({ ...PASTED, payload: { ...PASTED.payload, requested_reviewer: 'someone-else' } }, null, 2))
  await expect(result).toContainText('Would skip')
  await json.fill(JSON.stringify(PASTED, null, 2))
  await expect(result).toContainText('Would create an item')
  await sheet.getByTestId('item-preview').scrollIntoViewIfNeeded()
  await shot(page, 'pulse-editor-dry-run')
  await expectAccessible(page)

  // Closing with unsaved changes asks first (the edits above were all undone, so make a real one).
  await openRule()
  await sheet.getByLabel('Description').fill('Pull requests waiting for my review')
  await sheet.getByLabel('Description').press('Escape')
  const discard = page.getByRole('alertdialog', { name: 'Discard unsaved changes?' })
  await expect(discard).toBeVisible()
  await discard.getByRole('button', { name: 'Keep editing' }).click()
  await expect(sheet).toBeVisible()

  // Create it: the sheet stays open on the saved rule, with its durable consumer.
  await sheet.getByRole('button', { name: 'Create rule' }).click()
  const saved = page.getByRole('dialog', { name: 'Review requests' })
  await expect(saved).toBeVisible()
  await expect(page).toHaveURL(/rule=rul_/)
  if (phone) await saved.getByRole('tab', { name: 'Rule' }).click()
  await expect(saved.getByText(/Durable consumer orbit-rules-[0-9a-f]{12}/)).toBeVisible()
  await expect(saved.getByRole('button', { name: 'Save rule' })).toBeDisabled()
  await page.keyboard.press('Escape')
  await expect(saved).toBeHidden()

  // A second rule straight from a link: the update template.
  await page.goto('/pulse?rule=new&template=delivered')
  const second = page.getByRole('dialog', { name: 'New rule' })
  await expect(second.getByLabel('Name')).toHaveValue('Delivered')
  await expect(second.getByRole('radio', { name: 'Update item' })).toHaveAttribute('aria-checked', 'true')
  await openDryOn(second, phone)
  await expect(second.getByTestId('dry-run-result')).toContainText('no item matched the target')
  await second.getByRole('button', { name: 'Create rule' }).click()
  await expect(page.getByRole('dialog', { name: 'Delivered' })).toBeVisible()
  await page.keyboard.press('Escape')

  const list = page.getByRole('list', { name: 'Rules' })
  const row = list.getByRole('listitem').filter({ hasText: 'Review requests' })
  await expect(row).toContainText('evt.github.pr.>')
  await expect(row).toContainText('Create item')
  await expect(list.getByRole('listitem').filter({ hasText: 'Delivered' })).toContainText('Update item')
  await expectNoPageScroll(page)
  // Folded once rules exist; it opens again on demand.
  await expect(page.locator('pre').filter({ hasText: 'creds_file:' })).toHaveCount(0)
  await page.getByRole('heading', { name: /^Rules/ }).scrollIntoViewIfNeeded()
  await page.waitForTimeout(4500) // let the "created" toast go
  await shot(page, 'pulse-rules')
  await expectAccessible(page)

  // Toggle enabled (optimistic, If-Match); it sticks across a reload.
  const toggle = row.getByRole('switch', { name: 'Review requests enabled' })
  await expect(toggle).toBeChecked()
  await toggle.click()
  await expect(toggle).not.toBeChecked()
  await expect(row).toContainText('Off')
  await page.reload()
  await expect(page.getByRole('switch', { name: 'Review requests enabled' })).not.toBeChecked()

  // The stream filters by outcome and rule, and links stay in the URL.
  await page.getByRole('group', { name: 'Filter by outcome' }).getByRole('button', { name: 'Error' }).click()
  await expect(page).toHaveURL(/outcome=error/)
  await expect(page.getByText('No events match.')).toBeVisible()
  await page.getByRole('button', { name: 'Clear filters' }).click()
  await expect(page.getByText('No events yet.')).toBeVisible()
  await page.getByRole('button', { name: 'Pause' }).click()
  await expect(page.getByRole('button', { name: 'Resume' })).toBeVisible()
  await page.locator('#pulse-events').scrollIntoViewIfNeeded()
  await shot(page, 'pulse-events')
  await page.getByRole('button', { name: 'Resume' }).click()

  // Duplicate, then delete both through the … menu with a confirmation.
  await page.getByRole('button', { name: 'More for Review requests' }).click()
  await page.getByRole('menuitem', { name: 'Duplicate' }).click()
  const copy = page.getByRole('dialog', { name: 'New rule' })
  await expect(copy.getByLabel('Name')).toHaveValue('Review requests (copy)')
  await page.keyboard.press('Escape')
  await expect(copy).toBeHidden()

  for (const name of ['Review requests', 'Delivered']) {
    await page.getByRole('button', { name: `More for ${name}` }).click()
    await page.getByRole('menuitem', { name: 'Delete' }).click()
    const confirm = page.getByRole('alertdialog', { name: `Delete ${name}?` })
    await confirm.getByRole('button', { name: 'Delete rule' }).click()
    await expect(confirm).toBeHidden()
  }
  await expect(page.getByText('No rules yet.')).toBeVisible()
})

async function openDryOn(sheet: Locator, phone: boolean) {
  if (phone) await sheet.getByRole('tab', { name: /Dry run/ }).click()
}

test('pulse: palette entries open the editor and the stream', async ({ page }) => {
  test.skip(isPhone(page), 'the palette is a desktop shortcut; the phone reaches Pulse through More')
  await signIn(page)
  await pressMod(page, 'k')
  const palette = page.getByRole('dialog').filter({ has: page.getByRole('combobox') })
  await palette.getByRole('combobox').fill('New Pulse rule')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('dialog', { name: 'New rule' })).toBeVisible()
  await expect(page).toHaveURL(/\/pulse\?rule=new/)
})
