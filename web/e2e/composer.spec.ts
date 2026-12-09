import { mkdirSync } from 'node:fs'
import path from 'node:path'
import type { Page } from '@playwright/test'
import { expect, expectAccessible, expectNoPageScroll, isPhone, pressMod, signIn, test } from './fixtures'

// Screenshots are written only when ORBIT_SCREENSHOTS_DIR is set.
const SHOTS = process.env.ORBIT_SCREENSHOTS_DIR
async function shot(page: Page, name: string) {
  if (!SHOTS) return
  mkdirSync(SHOTS, { recursive: true })
  await page.screenshot({ path: path.join(SHOTS, `${isPhone(page) ? 'phone' : 'desktop'}-${name}.png`) })
}

/** api calls the JSON API from the page, with its session and CSRF token, as the app does. */
async function api(page: Page, method: string, url: string, data?: unknown) {
  return page.evaluate(
    async ({ method, url, data }) => {
      const s = await (await fetch('/api/v1/session')).json()
      const res = await fetch(`/api/v1${url}`, {
        method,
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': s.csrf_token ?? '' },
        body: data === undefined ? undefined : JSON.stringify(data),
      })
      return { status: res.status, body: res.status === 204 ? null : await res.json() }
    },
    { method, url, data },
  )
}

/** seed gives autocomplete something to offer: an enum label key, a tag and a person. */
async function seed(page: Page) {
  const r = await api(page, 'POST', '/label-keys', {
    key: 'urgency',
    name: 'Urgency',
    type: 'enum',
    icon: 'flame',
    values: [
      { value: 'high', name: 'High', color: 'urgent' },
      { value: 'medium', name: 'Medium', color: 'time' },
      { value: 'low', name: 'Low', color: 'neutral' },
    ],
  })
  expect([201, 422]).toContain(r.status) // 422: already there from the other project
  await api(page, 'POST', '/items/capture', { text: 'Water the plants #home #garden @someone' })
}

/** pasteImage pastes a generated PNG into the editor, as a screenshot paste would. */
async function pasteImage(page: Page) {
  await page.locator('.cm-content').evaluate(async (el) => {
    const c = document.createElement('canvas')
    c.width = 480
    c.height = 320
    const g = c.getContext('2d')!
    const grad = g.createLinearGradient(0, 0, 480, 320)
    grad.addColorStop(0, '#3b4252')
    grad.addColorStop(1, '#88c0d0')
    g.fillStyle = grad
    g.fillRect(0, 0, 480, 320)
    g.fillStyle = '#d8dee9'
    g.fillRect(200, 60, 80, 200)
    const blob = await new Promise<Blob>((r) => c.toBlob((b) => r(b!), 'image/png'))
    const dt = new DataTransfer()
    dt.items.add(new File([blob], 'sink-pipe.png', { type: 'image/png' }))
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }))
  })
}

async function openComposer(page: Page) {
  if (isPhone(page)) await page.getByRole('button', { name: 'Capture anything…' }).click()
  else await page.keyboard.press('c')
  const dialog = page.getByRole('dialog', { name: 'New item' })
  await expect(dialog).toBeVisible()
  await expect(dialog.locator('.cm-content')).toBeFocused()
  return dialog
}

test('compose an item with tokens, a date and a pasted image, then create it with the keyboard', async ({ page }) => {
  if (isPhone(page)) await page.setViewportSize({ width: 390, height: 844 })
  // Both projects share one server; each writes its own item.
  const room = isPhone(page) ? 'kitchen' : 'bathroom'
  const text = `Fix leaky ${room} faucet urgency=high #home @someone tomorrow 9am`
  const title = `Fix leaky ${room} faucet tomorrow 9am`
  await signIn(page)
  await seed(page)

  let dialog = await openComposer(page)
  await expect(dialog.getByText('Capture anything…')).toBeVisible()
  await expectAccessible(page)
  await shot(page, 'composer-empty')

  await page.keyboard.type(text, { delay: 15 })
  const chips = dialog.getByRole('list', { name: 'Detected details' })
  // Label values show their display name, never key=value.
  await expect(chips.getByRole('button', { name: 'Remove Urgency High' })).toBeVisible()
  await expect(chips).toContainText('High')
  await expect(chips).not.toContainText('urgency=high')
  await expect(chips.getByText('#home')).toBeVisible()
  await expect(chips.getByText('@someone')).toBeVisible()
  await expect(chips.getByRole('button', { name: /^Due Tomorrow 9:00/ })).toBeVisible()
  await expect(dialog.locator('.cm-tok-label')).toHaveText('urgency=high')
  await expect(dialog.locator('.cm-tok-date')).toHaveText('tomorrow 9am')

  await pasteImage(page)
  const card = dialog.locator('[data-attachment="image"]')
  await expect(card).toHaveAttribute('data-status', 'done')
  await expect(card.getByText('sink-pipe.png')).toBeVisible()

  // Autocomplete: tags after "#" on a new line; Escape closes the list, not the composer.
  await page.keyboard.press('Enter')
  await page.keyboard.type('#')
  const list = page.getByRole('listbox')
  await expect(list.getByText('#garden')).toBeVisible()
  await shot(page, 'composer-autocomplete')
  await page.keyboard.press('Escape')
  await expect(list).toHaveCount(0)
  await expect(dialog).toBeVisible()
  await page.keyboard.press('Backspace')
  await page.keyboard.press('Backspace')

  await expectAccessible(page)
  await expectNoPageScroll(page)
  await shot(page, 'composer-filled')

  // Escape keeps the draft; so does a reload.
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await page.reload()
  await expect(page.getByRole('heading', { level: 1, name: 'Today' })).toBeVisible()
  dialog = await openComposer(page)
  await expect(dialog.locator('.cm-content')).toHaveText(text)
  await expect(dialog.locator('[data-attachment="image"]')).toHaveAttribute('data-status', 'done')

  const expectedDue = await page.evaluate(() => {
    const d = new Date()
    d.setDate(d.getDate() + 1)
    d.setHours(9, 0, 0, 0)
    return d.getTime()
  })
  await pressMod(page, 'Enter')
  await expect(dialog).toHaveCount(0)
  const toast = page.locator('[data-sonner-toast]').filter({ hasText: `Created “${title}”` })
  await expect(toast).toBeVisible()
  await expect(toast.getByRole('button', { name: 'Open' })).toBeVisible()

  const found = await api(page, 'GET', `/items?q=${room}`)
  expect(found.body.items).toHaveLength(1)
  const item = found.body.items[0]
  expect(item.title).toBe(title)
  expect(item.labels).toEqual({ urgency: 'high' })
  expect(item.tags).toEqual(['home'])
  expect(item.mentions).toEqual(['someone'])
  expect(new Date(item.due_at).getTime()).toBe(expectedDue)
  expect(item.all_day).toBe(false)
  expect(item.attachments).toHaveLength(1)
  expect(item.attachments[0]).toMatchObject({ kind: 'image', filename: 'sink-pipe.png', mime_type: 'image/png' })

  // The draft is gone after create.
  dialog = await openComposer(page)
  await expect(dialog.locator('.cm-placeholder')).toBeVisible()
  await page.keyboard.press('Escape')
})

test('capture straight from the command palette with ⌘↵', async ({ page }) => {
  test.skip(isPhone(page), 'the palette shortcut is a desktop keyboard flow')
  await signIn(page)
  await pressMod(page, 'k')
  await page.keyboard.type('Buy oat milk #groceries')
  await expect(page.getByRole('option', { name: /Capture: Buy oat milk #groceries/ })).toBeVisible()
  await pressMod(page, 'Enter')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.getByText('Created “Buy oat milk”')).toBeVisible()
  const found = await api(page, 'GET', '/items?q=oat')
  expect(found.body.items.map((i: { title: string; tags: string[] }) => [i.title, i.tags])).toEqual([['Buy oat milk', ['groceries']]])

  // Enter on "Capture: …" opens the composer prefilled instead.
  await pressMod(page, 'k')
  await page.keyboard.type('Call the plumber')
  await page.getByRole('option', { name: /Capture: Call the plumber/ }).click()
  const dialog = page.getByRole('dialog', { name: 'New item' })
  await expect(dialog.locator('.cm-content')).toHaveText('Call the plumber')
  await page.keyboard.press('Escape')
})

test('a voice note gets its duration and waveform from the browser', async ({ page }) => {
  test.skip(isPhone(page), 'same code path on both; desktop is enough')
  await signIn(page)
  const dialog = await openComposer(page)
  // A 1.5 s 440 Hz tone as 16-bit mono WAV, pasted like a file.
  await page.locator('.cm-content').evaluate((el) => {
    const rate = 8000
    const n = rate * 1.5
    const buf = new ArrayBuffer(44 + n * 2)
    const v = new DataView(buf)
    const str = (o: number, s: string) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)))
    str(0, 'RIFF')
    v.setUint32(4, 36 + n * 2, true)
    str(8, 'WAVEfmt ')
    v.setUint32(16, 16, true)
    v.setUint16(20, 1, true)
    v.setUint16(22, 1, true)
    v.setUint32(24, rate, true)
    v.setUint32(28, rate * 2, true)
    v.setUint16(32, 2, true)
    v.setUint16(34, 16, true)
    str(36, 'data')
    v.setUint32(40, n * 2, true)
    for (let i = 0; i < n; i++) v.setInt16(44 + i * 2, Math.sin((2 * Math.PI * 440 * i) / rate) * 12000 * (i / n), true)
    const dt = new DataTransfer()
    dt.items.add(new File([buf], 'voice-note.wav', { type: 'audio/wav' }))
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }))
  })
  const card = dialog.locator('[data-attachment="audio"]')
  await expect(card).toHaveAttribute('data-status', 'done')
  await expect(card).toContainText('0:02') // 1.5 s rounds to 0:02
  await expectAccessible(page)
  await expect
    .poll(async () => {
      const r = await api(page, 'GET', '/attachments')
      const a = r.body.items.find((x: { filename: string }) => x.filename === 'voice-note.wav')
      return a ? [a.kind, a.meta.duration_sec, a.meta.waveform?.length] : null
    })
    .toEqual(['audio', 1.5, 48])
  await page.keyboard.press('Escape')
})
