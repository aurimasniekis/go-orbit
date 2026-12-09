import { mkdirSync } from 'node:fs'
import path from 'node:path'
import type { BrowserContext, Page } from '@playwright/test'
import { expect, expectAccessible, expectNoPageScroll, isPhone, pressMod, signIn, test } from './fixtures'

// Screenshots are written only when ORBIT_SCREENSHOTS_DIR is set.
const SHOTS = process.env.ORBIT_SCREENSHOTS_DIR
async function shot(page: Page, name: string, fullPage = false) {
  if (!SHOTS) return
  mkdirSync(SHOTS, { recursive: true })
  await page.screenshot({ path: path.join(SHOTS, `${isPhone(page) ? 'phone' : 'desktop'}-${name}.png`), fullPage })
}

// The browser's own reports of requests that could not reach the network
// while the test has it switched off are expected here.
test.use({ allowedConsoleErrors: [/ERR_INTERNET_DISCONNECTED|ERR_NETWORK_CHANGED|Failed to fetch/] })

/** call uses the JSON API from the page with its session and CSRF token, as the app does. */
async function call<T = unknown>(page: Page, method: string, url: string, data?: unknown): Promise<{ status: number; body: T }> {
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
  ) as Promise<{ status: number; body: T }>
}

/** controlled waits until the service worker is active and controls the page (reloading once if needed). */
async function controlled(page: Page) {
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined))
  if (!(await page.evaluate(() => !!navigator.serviceWorker.controller))) await page.reload()
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true)
}

/** persisted reads the offline copy of the query cache from IndexedDB. */
async function persisted(page: Page): Promise<string> {
  return page.evaluate(
    () =>
      new Promise<string>((resolve) => {
        const r = indexedDB.open('orbit-offline')
        r.onsuccess = () => {
          const db = r.result
          if (!db.objectStoreNames.contains('kv')) return resolve('')
          const g = db.transaction('kv').objectStore('kv').get('query-cache')
          g.onsuccess = () => resolve(g.result ? JSON.stringify(g.result) : '')
          g.onerror = () => resolve('')
        }
        r.onerror = () => resolve('')
      }),
  )
}

async function goOffline(context: BrowserContext, page: Page, offline: boolean) {
  await context.setOffline(offline)
  await expect.poll(() => page.evaluate(() => navigator.onLine)).toBe(!offline)
}

test('groceries offline: read the list, complete and capture, then sync when back online', async ({ page, context }) => {
  const who = isPhone(page) ? 'phone' : 'desktop'
  const slug = `groceries-${who}`
  const tag = `shop${who}`
  await signIn(page)

  // Seed a view and three items through the API.
  const view = await call(page, 'POST', '/views', { name: `Groceries ${who}`, slug, icon: 'shopping-cart', filter: `"${tag}" in tags`, layout: 'list', sort: 'created_at:asc' })
  expect(view.status).toBe(201)
  const ids: Record<string, string> = {}
  for (const title of ['Oat milk', 'Eggs', 'Sourdough']) {
    const r = await call<{ id: string }>(page, 'POST', '/items', { title: `${title} ${who}`, tags: [tag] })
    expect(r.status).toBe(201)
    ids[title] = r.body.id
  }

  await controlled(page)
  await page.goto(`/views/${slug}`)
  const list = page.getByRole('region', { name: 'Items' })
  await expect(list.getByRole('link', { name: `Oat milk ${who}` })).toBeVisible()
  // The list is saved for offline reading a moment after it loads.
  await expect.poll(() => persisted(page), { timeout: 10_000 }).toContain(`Sourdough ${who}`)

  // No signal: reload and the list is still there.
  await goOffline(context, page, true)
  await page.reload()
  await expect(list.getByRole('link', { name: `Oat milk ${who}` })).toBeVisible()
  await expect(list.getByRole('link', { name: `Sourdough ${who}` })).toBeVisible()

  // Tick one off: it stays ticked while it waits.
  const toggle = list.getByRole('checkbox', { name: `Eggs ${who}` })
  await toggle.click()
  await expect(toggle).toHaveAttribute('aria-checked', 'true')

  // Capture one from the composer: saved offline.
  if (isPhone(page)) await page.getByRole('button', { name: 'Capture anything…' }).click()
  else await page.keyboard.press('c')
  const composer = page.getByRole('dialog', { name: 'New item' })
  await expect(composer.locator('.cm-content')).toBeFocused()
  await page.keyboard.type(`Butter ${who} #${tag}`)
  await pressMod(page, 'Enter')
  await expect(page.getByText('Saved offline. It will sync when you are back online.')).toBeVisible()
  await expect(composer).toBeHidden()
  await expect(page.getByText('Saved offline. It will sync when you are back online.')).toBeHidden({ timeout: 10_000 }) // clean screenshots
  // It shows in the list right away, marked as waiting to sync.
  const standIn = list.locator('[data-item-id^="itm_offline_"]').filter({ hasText: `Butter ${who}` })
  await expect(standIn).toContainText('Waiting to sync')

  // The waiting indicator: sidebar footer on desktop, the More tab and screen on phones.
  if (isPhone(page)) {
    await expect(page.getByRole('navigation', { name: 'Primary' }).getByRole('link', { name: /More.*changes waiting to sync/ })).toBeVisible()
    await page.getByRole('navigation', { name: 'Primary' }).getByRole('link', { name: /More/ }).click()
    await expect(page.getByRole('status').filter({ hasText: '2 changes waiting to sync' })).toBeVisible()
    await shot(page, 'offline-more-waiting')
    await expectNoPageScroll(page)
  } else {
    await expect(page.getByRole('status').filter({ hasText: '2 changes waiting to sync' })).toBeVisible()
    await shot(page, 'offline-list-waiting')
  }

  // Back online: the queue drains on its own. The queued create carries an Idempotency-Key.
  const createKeys: (string | undefined)[] = []
  page.on('request', (r) => {
    if (r.method() === 'POST' && new URL(r.url()).pathname === '/api/v1/items') createKeys.push(r.headers()['idempotency-key'])
  })
  await goOffline(context, page, false)
  await expect(page.getByText('2 offline changes synced.')).toBeVisible({ timeout: 15_000 })
  await expect(page.getByRole('status').filter({ hasText: 'waiting to sync' })).toHaveCount(0)
  // The server's item replaces the stand-in (phones went to the More screen, so back to the list).
  if (isPhone(page)) await page.goBack()
  await expect(list.getByRole('link', { name: `Butter ${who}` })).toBeVisible({ timeout: 10_000 })
  await expect(list.locator('[data-item-id^="itm_offline_"]')).toHaveCount(0)

  // The server has both changes.
  const eggs = await call<{ status: string }>(page, 'GET', `/items/${ids.Eggs}`)
  expect(eggs.body.status).toBe('done')
  const found = await call<{ items: { title: string; source_meta: Record<string, unknown> }[] }>(page, 'GET', `/items?filter=${encodeURIComponent(`"${tag}" in tags`)}&limit=50`)
  const butter = found.body.items.filter((i) => i.title === `Butter ${who}`)
  expect(butter).toHaveLength(1)
  expect(butter[0]!.source_meta.client_key).toBeUndefined()
  expect(createKeys.length).toBeGreaterThan(0)
  expect(createKeys.every((k) => typeof k === 'string' && k.length >= 16)).toBe(true)
})

test('palette quick capture queues offline and syncs', async ({ page, context }) => {
  test.skip(isPhone(page), 'the palette shortcut is a desktop keyboard flow')
  await signIn(page)
  await controlled(page)
  await page.goto('/anytime')
  await expect(page.getByRole('heading', { level: 1, name: 'Anytime' })).toBeVisible()
  await goOffline(context, page, true)
  await pressMod(page, 'k')
  await page.keyboard.type('Buy jam offline')
  await expect(page.getByRole('option', { name: /Capture: Buy jam offline/ })).toBeVisible()
  await pressMod(page, 'Enter')
  await expect(page.getByText('Saved offline. It will sync when you are back online.')).toBeVisible()
  const list = page.getByRole('region', { name: 'Items' })
  await expect(list.locator('[data-item-id^="itm_offline_"]').filter({ hasText: 'Buy jam offline' })).toContainText('Waiting to sync')
  await goOffline(context, page, false)
  await expect(page.getByText('Offline change synced.')).toBeVisible({ timeout: 15_000 })
  await expect(list.getByRole('link', { name: 'Buy jam offline' })).toBeVisible({ timeout: 10_000 })
  const found = await call<{ items: { title: string }[] }>(page, 'GET', `/items?q=${encodeURIComponent('jam offline')}`)
  expect(found.body.items.map((i) => i.title)).toEqual(['Buy jam offline'])
})

/** fakePush stands in for the browser push service: headless Chromium cannot subscribe for real. */
async function fakePush(context: BrowserContext) {
  // A test push would go to the (fake) push service over the network; answer it here.
  await context.route('**/api/v1/push/test', (r) =>
    r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ sent: 1, results: [{ id: 'ntf_01E2E', status: 'sent' }] }) }),
  )
  await context.addInitScript(() => {
    const b64 = (bytes: number[]) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
    const make = (endpoint: string, key: ArrayBuffer) => ({
      endpoint,
      options: { applicationServerKey: key, userVisibleOnly: true },
      expirationTime: null,
      toJSON: () => ({ endpoint, expirationTime: null, keys: { p256dh: b64([4, ...Array.from({ length: 64 }, (_, i) => (i * 7) % 251)]), auth: b64(Array.from({ length: 16 }, (_, i) => i + 1)) } }),
      unsubscribe: async () => {
        localStorage.removeItem('e2e-push')
        return true
      },
      getKey: () => null,
    })
    const saved = () => {
      const s = localStorage.getItem('e2e-push')
      if (!s) return null
      const v = JSON.parse(s) as { endpoint: string; key: number[] }
      return make(v.endpoint, new Uint8Array(v.key).buffer)
    }
    PushManager.prototype.getSubscription = async function () {
      return saved() as unknown as PushSubscription
    }
    PushManager.prototype.subscribe = async function (opts?: PushSubscriptionOptionsInit) {
      const k = opts?.applicationServerKey as Uint8Array
      // The server only accepts known push services (push.allowed_hosts). Nothing is ever sent to it:
      // the test push is answered above, and this spec has no reminders that could fire.
      const endpoint = `https://fcm.googleapis.com/fcm/send/e2e-${Math.random().toString(36).slice(2)}`
      localStorage.setItem('e2e-push', JSON.stringify({ endpoint, key: Array.from(new Uint8Array(k.buffer, k.byteOffset, k.byteLength)) }))
      return saved() as unknown as PushSubscription
    }
  })
}

/** mockTelegram answers the Telegram and integrations calls as a configured server would (demo has no bot). */
async function mockTelegram(context: BrowserContext) {
  const state = { linked: false }
  const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })
  const status = () => ({ configured: true, mode: 'polling', bot_username: 'orbit_demo_bot', linked: state.linked, links: state.linked ? 1 : 0, link_count: state.linked ? 1 : 0, links_url: '/api/v1/telegram/links' })
  await context.route('**/api/v1/telegram/status', (r) => r.fulfill(json(status())))
  await context.route('**/api/v1/telegram/links', (r) => r.fulfill(json({ items: state.linked ? [{ id: 'tgl_01E2E', chat_id: 42, username: 'ann', first_name: 'Ann', created_at: new Date().toISOString() }] : [] })))
  await context.route('**/api/v1/telegram/links/*', (r) => {
    state.linked = false
    return r.fulfill({ status: 204 })
  })
  await context.route('**/api/v1/telegram/link-codes', (r) =>
    r.fulfill(json({ code: 'K7M2Q9XRTA', command: '/link K7M2Q9XRTA', deep_link: 'https://t.me/orbit_demo_bot?start=K7M2Q9XRTA', expires_at: new Date(Date.now() + 10 * 60_000).toISOString() }, 201)),
  )
  await context.route('**/api/v1/integrations/status', async (r) => {
    const real = await r.fetch()
    const body = (await real.json()) as Record<string, unknown>
    return r.fulfill(json({ ...body, telegram: status() }))
  })
  return state
}

test('notifications settings: push on this device, Telegram linking, integrations', async ({ page, context }) => {
  const phone = isPhone(page)
  await fakePush(context)
  // Headless Chromium reports "denied" even with the permission granted, so the page is told it was allowed.
  if (!phone) {
    await context.grantPermissions(['notifications'])
    await context.addInitScript(() => Object.defineProperty(Notification, 'permission', { get: () => 'granted' }))
  }
  await signIn(page)
  await controlled(page)

  // Telegram as this demo server has it: not configured.
  await page.goto('/settings/notifications')
  await expect(page.getByRole('heading', { level: 1, name: 'Notifications' })).toBeVisible()
  await expect(page.getByText('Not set up on this server', { exact: true })).toBeVisible()
  await expect(page.getByRole('list', { name: 'Integrations' })).toContainText('Not configured')
  const device = page.getByRole('group', { name: 'This device' })

  if (phone) {
    // iPhone Safari tab: the Add to Home Screen guide.
    await expect(device).toHaveAttribute('data-push-state', 'needs-install')
    await expect(device.getByRole('list', { name: 'Add to Home Screen' })).toBeVisible()
    await shot(page, 'notifications-push-needs-install')
    await shot(page, 'notifications-full', true)
  } else {
    await expect(device).toHaveAttribute('data-push-state', 'ready')
    await shot(page, 'notifications-push-ready')
    await device.getByRole('button', { name: 'Enable on this device' }).click()
    await expect(page.getByText('Notifications are on for this device.')).toBeVisible()
    await expect(device).toHaveAttribute('data-push-state', 'subscribed')
    const devices = page.getByRole('list', { name: 'Push devices' })
    await expect(devices.getByText('This device')).toBeVisible()
    await page.getByRole('button', { name: 'Send test notification' }).click()
    await expect(page.getByText('Test notification sent.')).toBeVisible()
    await shot(page, 'notifications-push-subscribed')
    await shot(page, 'notifications-full', true)
  }
  await expectNoPageScroll(page)
  await expectAccessible(page)

  // Channels switch on and off through the preferences.
  const webPush = page.getByRole('switch', { name: 'Web push' })
  await expect(webPush).toBeChecked()
  await webPush.click()
  await expect(page.getByText('Notification channels saved.')).toBeVisible()
  expect((await call<{ web_push: boolean }>(page, 'GET', '/notifications/preferences')).body.web_push).toBe(false)
  await webPush.click()
  await expect(webPush).toBeChecked()
  // Pulse is a channel too (the demo server runs without Pulse, so its row says so).
  await expect(page.getByRole('list', { name: 'Notification channels' }).getByText('Pulse', { exact: true })).toBeVisible()

  // A configured bot: link with a one-time code, wait until linked, unlink.
  const tg = await mockTelegram(context)
  await page.reload()
  const link = page.getByRole('button', { name: 'Link Telegram' })
  await link.click()
  const panel = page.getByRole('group', { name: 'Telegram link code' })
  await expect(panel.getByLabel('Link command')).toHaveText('/start K7M2Q9XRTA')
  await expect(panel.getByRole('link', { name: 'Open Telegram' })).toHaveAttribute('href', 'https://t.me/orbit_demo_bot?start=K7M2Q9XRTA')
  await expect(panel).toContainText(/expires in \d+:\d\d/)
  await panel.evaluate((el) => el.scrollIntoView({ block: 'center' }))
  await shot(page, 'notifications-telegram-code')
  await expectAccessible(page)
  await expectNoPageScroll(page)

  tg.linked = true // the user pressed Start in Telegram
  await expect(page.getByText('Telegram is linked. Reminders will arrive there.')).toBeVisible({ timeout: 10_000 })
  await expect(panel).toBeHidden()
  const chats = page.getByRole('list', { name: 'Linked Telegram chats' })
  await expect(chats).toContainText('Ann')
  await chats.evaluate((el) => el.scrollIntoView({ block: 'center' }))
  await shot(page, 'notifications-telegram-linked')
  await chats.getByRole('button', { name: 'Unlink Ann' }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Unlink chat' }).click()
  await expect(chats).toHaveCount(0)

  if (!phone) {
    // Turning push off on this device removes it from the server too.
    await device.getByRole('button', { name: 'Turn off on this device' }).click()
    await expect(device).toHaveAttribute('data-push-state', 'ready')
  }
})

for (const [permission, state, text] of [
  ['default', 'default', 'Not set up on this device'],
  ['denied', 'denied', 'Notifications are blocked for Orbit'],
] as const) {
  test(`notifications settings: permission ${permission}`, async ({ page, context }) => {
    test.skip(isPhone(page), 'iPhone in Safari shows the install guide instead')
    // Playwright cannot put a page in these permission states, so the page is told it is in them.
    await context.addInitScript((p) => Object.defineProperty(Notification, 'permission', { get: () => p }), permission)
    await signIn(page)
    await controlled(page)
    await page.goto('/settings/notifications')
    const device = page.getByRole('group', { name: 'This device' })
    await expect(device).toHaveAttribute('data-push-state', state)
    await expect(device).toContainText(text)
    await shot(page, `notifications-push-${state}`)
  })
}

test('a notification link opens the item on Today', async ({ page }) => {
  await signIn(page)
  const r = await call<{ id: string }>(page, 'POST', '/items', { title: 'Pay rent' })
  await page.goto(`/?item=${r.body.id}`)
  await expect(page).toHaveURL(new RegExp(`/today\\?item=${r.body.id}$`))
})
